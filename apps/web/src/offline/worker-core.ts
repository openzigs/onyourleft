// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Everything the service worker does, over an injected scope (#406, #407).
 *
 * @unwired Imported by `sw.ts` and by nothing else, and `sw.ts` is a **second
 * entry point** — Rollup builds it in its own pass into `dist/sw.js`, and the
 * browser reaches it through a URL rather than an import. `check:wiring` walks
 * the graph from `index.html`, so every module on the worker's side of that
 * seam is structurally unreachable from it. That is a fact about service
 * workers rather than a defect about this one, and it is why
 * `apps/web/src/offline/` is watched at all: the module this gate CAN see is
 * `register.ts`, which `main.tsx` imports, and deleting that call is a red
 * build. What proves this file ships is `offline.browser.spec.ts`, which loads
 * the product with the network off.
 *
 * ## Why the logic is here and the worker is five lines
 *
 * A service worker's globals do not exist in any test environment this
 * repository has. jsdom implements no `ServiceWorkerGlobalScope`, no Cache
 * Storage and no `FetchEvent`, and the browser gate can only observe a worker
 * from the outside — it can tell you a page loaded offline, never *which
 * branch* served it. So every decision lives in this module behind a narrow
 * interface, `sw.ts` binds it to the real `self`, and the tests drive it
 * against a fake scope where the install handler, the activate handler and the
 * fetch handler can each be inspected on their own.
 *
 * ⚠️ **The types below are declared here rather than pulled in from
 * `lib.webworker`.** Adding `/// <reference lib="webworker" />` to a program
 * compiled with `lib: ["DOM"]` collides on a long list of identifiers the two
 * libraries both declare. Naming the four shapes actually used costs about
 * twenty lines and keeps `apps/web`'s one tsconfig intact.
 *
 * ## The one cache strategy, and why there is only one
 *
 * ADR 0024 §"What would make this ADR wrong" names the honest signal that a
 * hand-written worker has outgrown itself: *"`sw.ts` growing a second cache
 * strategy"*. There is one. Everything in the precache is served from the cache
 * and falls back to the network; a navigation is served the precached shell;
 * **everything else is not touched at all** — no `respondWith`, so the request
 * is the page's rather than the worker's, and the worker contacts no origin but
 * its own. That last property is #406's fourth criterion and it is a
 * consequence of the structure rather than a rule layered on top of it.
 */

import { SKIP_WAITING_MESSAGE } from './protocol';

/** The half of `ExtendableEvent` this worker uses. */
export interface ExtendableEventLike {
  waitUntil(promise: Promise<unknown>): void;
}

/** The half of `FetchEvent` this worker uses. */
export interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  respondWith(response: Response | Promise<Response>): void;
}

/** The half of `ExtendableMessageEvent` this worker uses. */
export interface MessageEventLike {
  readonly data: unknown;
}

/** The half of `ServiceWorkerGlobalScope` this worker uses. */
export interface WorkerScope {
  readonly registration: { readonly scope: string };
  readonly caches: CacheStorage;
  readonly clients: { claim: () => Promise<void> };
  skipWaiting: () => Promise<void> | void;
  fetch: (request: Request) => Promise<Response>;
  addEventListener(
    type: 'install' | 'activate',
    listener: (event: ExtendableEventLike) => void,
  ): void;
  addEventListener(type: 'fetch', listener: (event: FetchEventLike) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEventLike) => void): void;
}

/**
 * The prefix every cache this worker owns begins with.
 *
 * It is what makes `activate`'s tidy-up safe: a cache belonging to something
 * else on the same origin must survive, and a cache from a previous version of
 * this worker must not. Without a prefix the only honest options are deleting
 * everything or deleting nothing.
 */
export const CACHE_PREFIX = 'oyl-precache-';

export function cacheNameFor(version: string): string {
  return `${CACHE_PREFIX}${version}`;
}

/**
 * Which caches `activate` deletes.
 *
 * ADR 0024 D-3 rule 4: *"a cache nobody deletes is a disk leak that outlives
 * the bug that created it"* — and this one shares an origin with the rider's
 * rides, so the leak competes with the thing the app exists to keep.
 */
export function staleCaches(present: readonly string[], current: string): readonly string[] {
  return present.filter((name) => name.startsWith(CACHE_PREFIX) && name !== current);
}

/** What the fetch handler decided to do about one request. */
export type FetchDecision =
  /** Serve the precached app shell; fall back to the network. */
  | { readonly kind: 'shell' }
  /** Serve this exact URL from the cache; fall back to the network. */
  | { readonly kind: 'cached'; readonly url: string }
  /** Do not call `respondWith` at all. The page fetches it, not the worker. */
  | { readonly kind: 'untouched' };

export interface FetchInput {
  readonly method: string;
  /** `request.mode` — `'navigate'` for a document load. */
  readonly mode: string;
  readonly url: string;
  /** `registration.scope`, which is the origin and base path this worker owns. */
  readonly scope: string;
  /** The precache, as absolute URLs. */
  readonly precached: ReadonlySet<string>;
}

/**
 * What to do about one request.
 *
 * The order of these four branches is the whole policy, and each is a refusal
 * before it is a rule:
 *
 * 1. **Not a `GET`** — nothing this worker does is safe for a method that
 *    changes something. There is no such request in this client today, and
 *    that is exactly why the branch has to be here: the first one added must
 *    not silently be answered from a cache.
 * 2. **Not this origin** — the basemap (ADR 0010 D-1) and anything else remote
 *    is left entirely alone. Not "fetched and passed through": untouched, so
 *    the request is issued by the page. This is what makes "the worker
 *    contacts no origin but its own" a structural fact.
 * 3. **A navigation** — served the precached shell, because a hash-routed
 *    single-page app's every route is the same document, and a rider opening a
 *    bookmark with the network off is the case this whole epic is for.
 *    ⚠️ **Unless the navigation is to a precached file**, which is served
 *    that file (#597). The credits screen links the Apache-2.0 text this app
 *    ships, and opening a link is a navigation: answering every one with the
 *    shell put the app's home screen where the licence should have been, with
 *    the network on or off, as soon as this worker controlled the page. The
 *    shell is itself precached, so a navigation to `index.html` is unchanged.
 * 4. **In the precache** — served from the cache.
 *
 * Anything else is untouched, which is what leaves #408's control able to fail.
 */
export function decideFetch(input: FetchInput): FetchDecision {
  if (input.method !== 'GET') {
    return { kind: 'untouched' };
  }
  let url: URL;
  let scope: URL;
  try {
    url = new URL(input.url);
    scope = new URL(input.scope);
  } catch {
    return { kind: 'untouched' };
  }
  if (url.origin !== scope.origin) {
    return { kind: 'untouched' };
  }
  // The query string is dropped, because a precached asset is addressed by
  // path: Vite's own `?url` imports resolve to a hashed filename with no query
  // on it, and a cache-busting parameter a caller appends must not turn a
  // precached asset into a network fetch that fails offline.
  const withoutSearch = `${url.origin}${url.pathname}`;
  if (input.precached.has(withoutSearch)) {
    return { kind: 'cached', url: withoutSearch };
  }
  if (input.mode === 'navigate') {
    return { kind: 'shell' };
  }
  return { kind: 'untouched' };
}

/** The app shell's URL, which a navigation is served from. */
export function shellUrl(scope: string): string {
  return new URL('index.html', scope).toString();
}

/** Every precache entry, resolved against the scope the worker was registered at. */
export function precacheUrls(entries: readonly string[], scope: string): readonly string[] {
  return entries.map((entry) => new URL(entry, scope).toString());
}

/**
 * Whether a lost precache entry may be put back from the network (#2254).
 *
 * Only a file under `assets/`, where the build names every chunk and asset
 * `[name]-[hash]` (`tools/routing/runtime-assets.ts`): its URL names its bytes,
 * so the server's copy is the one this version installed, or a 404. Anything
 * else, `index.html` above all, keeps its name from build to build, so the
 * server's copy may be a newer build's. Put into this version's cache, it would
 * load chunks this version never precached.
 *
 * Every script is under `assets/`, and a script's entry is the one Chromium
 * drops: it is the only kind Chromium writes code cache into.
 */
function refetchable(url: string, scope: string): boolean {
  return url.startsWith(new URL('assets/', scope).toString());
}

/**
 * A precache hit as a new `Response`, so the browser writes nothing back into
 * its entry (#4150).
 *
 * Chromium marks the `Response` that `cache.match` returns as read from Cache
 * Storage. Hand that object to `respondWith` for a script and Chromium writes
 * V8's code cache for it back into the entry, as side data, and deletes the
 * whole entry if the write does not finish (#2254: the browser closing
 * mid-write is enough). A copy carries no such mark, so there is no write to
 * cut short and nothing to lose, on any number of offline starts in a row.
 *
 * The cost is that V8 keeps no code cache on disk for a script this worker
 * serves: each start compiles each chunk it runs. Measured in the pinned
 * Chromium, and owed on a device, in #4150's pull request. Inside the Android
 * and iOS shells no worker is registered at all (ADR 0024 D-4), so this costs
 * the native apps nothing.
 *
 * `blob()` rather than `body`: the cached body is already a blob, and handing
 * one blob on lets the browser read it without streaming it through this
 * worker. Status and headers are kept: a script's `content-type` decides
 * whether the browser runs it.
 */
async function copyOf(hit: Response): Promise<Response> {
  return new Response(await hit.blob(), {
    status: hit.status,
    statusText: hit.statusText,
    headers: hit.headers,
  });
}

/**
 * The hashed files the cached document asks for and this precache has not —
 * #5059.
 *
 * `index.html` keeps its name from build to build, so a site replaced between
 * the browser reading this worker's script and filling its cache hands an old
 * worker the new document. Nothing fails then: every request is answered. The
 * precache holds a page whose scripts it never fetched, and the app opens
 * online and not offline. The document names its own scripts, so it is asked;
 * a worker that finds another build's refuses to install, and the browser tries
 * again with the new worker on the next visit.
 */
async function shellStrays(
  cache: Cache,
  shell: string,
  precached: ReadonlySet<string>,
  scope: string,
): Promise<readonly string[]> {
  const html = (await (await cache.match(shell))?.text()) ?? '';
  return [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)]
    .map((match) => new URL(match[1] ?? '', shell).toString())
    .filter((url) => refetchable(url, scope) && !precached.has(url));
}

export interface WorkerOptions {
  /** The precache, relative to the scope. Injected by the build (#406). */
  readonly precache: readonly string[];
  /** The build's digest, which names the cache. */
  readonly version: string;
}

/**
 * Wire this worker's four handlers onto a scope.
 *
 * ⚠️ **`skipWaiting()` is called from the `message` handler and NOWHERE else**,
 * which is ADR 0024 D-3 rule 1 and #407's first criterion. A page running
 * bundle v1 that later `lazy()`-imports a chunk from v2's precache is served an
 * asset its own bundle does not expect, or a 404 — create-react-app#3613 — and
 * this client is twenty-six models and four lazy chunks deep, so that is the likely
 * case rather than the exotic one. `worker-core.test.ts` asserts the install
 * handler leaves the worker waiting, and moving the call turns it red.
 */
export function attachWorker(scope: WorkerScope, options: WorkerOptions): void {
  const cacheName = cacheNameFor(options.version);
  const urls = precacheUrls(options.precache, scope.registration.scope);
  const precached = new Set(urls);
  const shell = shellUrl(scope.registration.scope);
  const refetchableUrls = urls.filter((url) => refetchable(url, scope.registration.scope));

  /**
   * #2254: put back what the browser dropped from this precache, once per start.
   *
   * The precache is filled once, at install, and nothing here deletes an entry.
   * Chromium does. It writes V8's code cache for a script served from Cache
   * Storage back into that script's entry, and when the write does not finish
   * (the browser closed mid-write, a storage error) it deletes the whole entry
   * (`content/browser/cache_storage/cache_storage_cache.cc`,
   * `ScopedWritableEntry`). So a rider's precache can be one script short with
   * no error anywhere, and an offline start then cannot load that script.
   *
   * The first request this worker answers after it starts checks the cache
   * and refetches what is missing, in one `addAll`: all of it is written or
   * none of it. Offline that rejects, nothing changes, and the next start tries
   * again. Same origin, the app's own files: the requests install makes.
   *
   * Since #4150 the worker answers with a copy (`copyOf`), so a script it serves
   * no longer gets a write to lose. This stays as the backstop for an entry
   * lost before that, and for any other write Chromium cuts short.
   */
  let repairing: Promise<void> | undefined;
  const repair = (): Promise<void> => {
    repairing ??= (async () => {
      const cache = await scope.caches.open(cacheName);
      const held = new Set((await cache.keys()).map((request) => request.url));
      const lost = refetchableUrls.filter((url) => !held.has(url));
      if (lost.length > 0) {
        await cache.addAll(lost);
      }
    })().catch(() => undefined);
    return repairing;
  };

  scope.addEventListener('install', (event) => {
    event.waitUntil(
      (async () => {
        const cache = await scope.caches.open(cacheName);
        // `addAll` rather than a loop of `put`: it is atomic in the sense that
        // matters here — one failed asset rejects the whole thing, so the
        // worker never reaches `installed` holding a cache that is missing the
        // renderer. A half-populated precache is the "wrong storage" cause of
        // docs/agents/quality-gate.md §5's defect shape, and it would report success.
        await cache.addAll([...urls]);
        // #5059: a site is replaced between this script's request and those.
        const strays = await shellStrays(cache, shell, precached, scope.registration.scope);
        if (strays.length > 0) {
          await scope.caches.delete(cacheName);
          throw new Error(
            `the site changed while this version was installing: ${strays.join(', ')}`,
          );
        }
      })(),
    );
    // ⚠️ And no `skipWaiting()`. See this function's own comment.
  });

  scope.addEventListener('activate', (event) => {
    event.waitUntil(
      (async () => {
        const present = await scope.caches.keys();
        await Promise.all(staleCaches(present, cacheName).map((name) => scope.caches.delete(name)));
        // Claim so that the very first load of the app — which happens in a
        // page the worker did not control — is controlled from its second
        // request onwards rather than only after a reload. On an update, the
        // page that asked for it reloads on `controllerchange`; ⚠️ a SECOND
        // tab that did not ask is controlled by this worker too (the spec's
        // Activate does that, claim or no claim) and keeps its old bundle
        // after the line above deleted that bundle's cache.
        //
        // ⚠️ **That second tab is told, since #483.** The line above is still
        // right — ADR 0024 D-3 rule 4 — and the repair is not here: nothing
        // this worker can do makes the old bundle work, and keeping the
        // previous precache until its last client goes needs a signal Cache
        // Storage does not offer. `update.ts` gives the left-behind tab a
        // state of its own instead, and the rider reloads it.
        // [ADR 0027](../../../../docs/adr/0027-a-tab-left-behind-by-another-tabs-update.md).
        await scope.clients.claim();
      })(),
    );
  });

  scope.addEventListener('message', (event) => {
    if (
      typeof event.data === 'object' &&
      event.data !== null &&
      (event.data as { type?: unknown }).type === SKIP_WAITING_MESSAGE
    ) {
      void scope.skipWaiting();
    }
  });

  scope.addEventListener('fetch', (event) => {
    const decision = decideFetch({
      method: event.request.method,
      mode: event.request.mode,
      url: event.request.url,
      scope: scope.registration.scope,
      precached,
    });
    if (decision.kind === 'untouched') {
      return;
    }
    const wanted = decision.kind === 'shell' ? shell : decision.url;
    event.waitUntil(repair());
    event.respondWith(
      (async () => {
        const cache = await scope.caches.open(cacheName);
        const hit = await cache.match(wanted);
        if (hit !== undefined) {
          return copyOf(hit);
        }
        // The cache was cleared under us, or this is the very first load and
        // `install` has not finished. Falling back to the network is the
        // honest answer; offline it rejects, which is what a rider whose cache
        // was evicted should see rather than a blank page served from nothing.
        return scope.fetch(event.request);
      })(),
    );
  });
}
