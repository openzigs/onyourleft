// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A text kept for a rider with no network — #4777. Read back through
 * `keptText`, as Credits reads it; that a real browser does the same after it
 * was closed and opened again is `offline.browser.spec.ts`' to say.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { KEPT_TEXTS_CACHE, keepText, keptText } from './kept-text';
import { FakeWorkerScope } from './testing';
import { cacheNameFor, staleCaches } from './worker-core';

/** This page's Cache Storage, whether its origin has a worker, and whether that worker controls it yet. */
function device({
  registered,
  controlled = registered,
}: {
  readonly registered: boolean;
  readonly controlled?: boolean;
}): FakeWorkerScope {
  const scope = new FakeWorkerScope({ scope: 'http://localhost/', network: new Map() });
  vi.stubGlobal('caches', scope.caches);
  vi.stubGlobal('navigator', {
    serviceWorker: {
      controller: controlled ? {} : null,
      getRegistration: () => Promise.resolve(registered ? {} : undefined),
    },
  });
  return scope;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a text kept once it was read (#4777)', () => {
  it('is read back as it was, by its own name only', async () => {
    device({ registered: true });
    await keepText('a.txt', 'Licence “A”\n');
    expect(await keptText('a.txt')).toBe('Licence “A”\n');
    expect(await keptText('b.txt')).toBeUndefined();
  });

  it('is written over by the next one of that name, so the cache does not grow', async () => {
    const scope = device({ registered: true });
    await keepText('a.txt', 'version 1');
    await keepText('a.txt', 'version 2');
    expect(await keptText('a.txt')).toBe('version 2');
    expect(scope.caches_.get(KEPT_TEXTS_CACHE)?.entries.size).toBe(1);
  });

  it('is kept on a first visit, whose worker is registered and does not control the page yet — #4791', async () => {
    device({ registered: true, controlled: false });
    await keepText('a.txt', 'read by a side camera');
    expect(await keptText('a.txt')).toBe('read by a side camera');
  });

  it('is not kept where no worker is registered: the native apps, and a browser with none', async () => {
    const scope = device({ registered: false });
    await keepText('a.txt', 'text');
    expect(scope.caches_.size).toBe(0);
    vi.stubGlobal('navigator', {});
    await keepText('a.txt', 'text');
    expect(scope.caches_.size).toBe(0);
  });

  it('fails without a word where there is no room, and answers nothing where there is no cache', async () => {
    device({ registered: true });
    vi.stubGlobal('caches', {
      open: () => Promise.reject(new DOMException('full', 'QuotaExceededError')),
    });
    await expect(keepText('a.txt', 'text')).resolves.toBeUndefined();
    await expect(keptText('a.txt')).resolves.toBeUndefined();
    vi.stubGlobal('caches', undefined);
    await expect(keptText('a.txt')).resolves.toBeUndefined();
  });

  it('is in a cache the worker’s tidy-up leaves alone when the app is updated', () => {
    const current = cacheNameFor('new');
    expect(staleCaches([cacheNameFor('old'), KEPT_TEXTS_CACHE, current], current)).toEqual([
      cacheNameFor('old'),
    ]);
  });
});
