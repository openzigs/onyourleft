// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4375: a rider who leaves the realistic world's loading screen after its
 * files were asked for stops the download, when no other ride waits on it.
 *
 * Through the renderer the app ships (`threeGameRenderer.loadRealisticWorld`)
 * and so through the product's own loaders: three's `GLTFLoader`,
 * `KTX2Loader`, `HDRLoader` and the glyphs' `FileLoader`, each of which asks
 * with `fetch`. The one double is `fetch`, which answers nothing until it is
 * aborted and then rejects as the platform's does. What this file holds is
 * that every request the load made is signalled by the abort — which is what
 * stops the bytes — and that the load then settles as not loaded with
 * nothing swapped in. The module-state rules (the count of rides waiting, a
 * fresh load after an aborted one) are `realistic-second-ride.test.tsx`'s.
 *
 * ⚠️ **A FRESH `three-renderer` a case** (`vi.resetModules`): the world and
 * the load in flight are module state.
 *
 * ⚠️ **The renderer is imported once here, at the file's own import, and not
 * first inside a case** — #4761. A case's fresh copy is a dynamic import, and
 * the first one of a run has the renderer and everything it imports
 * transformed: about 4.4 s on a development machine, which is what the first
 * case waited for, 4.9 s of its 5 s with the load itself a few milliseconds
 * (the second case, 65 ms, is the measure of that). So the first case went
 * over its stop on a loaded machine, and whenever the load's steps each took
 * a task of their own. Imported here, that work is the file's and no case's:
 * a fresh copy is then evaluated again and nothing is transformed twice.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import './three-renderer';
import type * as Renderer from './three-renderer';

/** A fresh copy of the renderer module, holding no realistic world. */
async function freshRenderer(): Promise<typeof Renderer> {
  vi.resetModules();
  return import('./three-renderer');
}

/** Every request `fetch` was handed, by URL, with the signal it carries. */
let requests: { readonly url: string; readonly signal: AbortSignal }[] = [];

/** A `fetch` that answers nothing until the request is aborted, and then rejects as the platform's does. */
function heldFetch(input: RequestInfo | URL): Promise<Response> {
  const request = input instanceof Request ? input : new Request(input);
  requests.push({ url: request.url, signal: request.signal });
  return new Promise<Response>((_resolve, reject) => {
    request.signal.addEventListener('abort', () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    });
  });
}

/**
 * The platform's `Request`, over the page's origin: three's `FileLoader` asks
 * for the realistic files by path, as a page does, which Node's `Request`
 * refuses with no document to resolve it against.
 */
class PageRequest extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' ? new URL(input, 'https://app.example/') : input, init);
  }
}

/** Stands the held `fetch` and the page's `Request` in for the platform's. */
function stubNetwork(): void {
  vi.stubGlobal('Request', PageRequest);
  vi.stubGlobal('fetch', heldFetch);
}

/** Lets every task and promise queued so far run. */
async function drain(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

afterEach(() => {
  requests = [];
  vi.unstubAllGlobals();
});

describe('leaving the loading screen aborts the realistic world’s download — #4375', () => {
  it('signals every request the load has in flight once its only ride leaves', async () => {
    stubNetwork();
    const renderer = await freshRenderer();
    const leave = new AbortController();
    const outcome = renderer.threeGameRenderer.loadRealisticWorld(leave.signal);
    await drain();
    // The sky, the glyphs, the textures and the models: all asked for.
    expect(requests.length).toBeGreaterThan(20);
    expect(requests.some((each) => each.url.endsWith('.hdr'))).toBe(true);
    expect(requests.some((each) => each.url.endsWith('.ktx2'))).toBe(true);
    expect(requests.some((each) => each.url.endsWith('.glb'))).toBe(true);
    expect(requests.some((each) => each.url.endsWith('.pbf'))).toBe(true);
    expect(requests.filter((each) => each.signal.aborted)).toEqual([]);

    leave.abort();

    expect(requests.filter((each) => !each.signal.aborted).map((each) => each.url)).toEqual([]);
    await expect(outcome).resolves.toMatchObject({ loaded: false, offline: false });
    expect(renderer.realisticWorldLoaded()).toBe(false);
  });

  it('aborts nothing while another ride still waits on the load', async () => {
    stubNetwork();
    const renderer = await freshRenderer();
    const first = new AbortController();
    const second = new AbortController();
    void renderer.threeGameRenderer.loadRealisticWorld(first.signal);
    const kept = renderer.threeGameRenderer.loadRealisticWorld(second.signal);
    await drain();
    const asked = requests.length;
    expect(asked).toBeGreaterThan(20);

    first.abort();
    expect(requests.filter((each) => each.signal.aborted)).toEqual([]);

    second.abort();
    expect(requests.filter((each) => !each.signal.aborted)).toEqual([]);
    await expect(kept).resolves.toMatchObject({ loaded: false });
  });
});
