// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The offline claim, proved in the pinned Chromium, with a control (#408).
 *
 * ## Why this belongs here and nowhere else
 *
 * docs/agents/browser-gate.md §4f: `apps/web/browser/` is the only place in this repository where
 * a real browser runs, and jsdom cannot test this **at all** — no service
 * worker, no Cache Storage, and no network stack to switch off.
 * `BrowserContext.setOffline(true)` is the tool, and before this file
 * `grep setOffline` over this directory returned nothing.
 *
 * ## ⚠️ It runs against `apps/web/dist`, not against the harness
 *
 * Every other spec here drives a page built by `vite.browser.config.ts`. An
 * offline claim about the **product** has to be measured against the product,
 * so `playwright.config.ts` runs a second `webServer` over `dist` and
 * `PRODUCT_ORIGIN` is where it lives. Two servers, one Playwright project, one
 * CI job at a time — a browser shard (`browser-1` since #1362), which the
 * required check waits for (docs/agents/ci.md §4c).
 *
 * ## ⚠️ It launches its own persistent context, and that is load-bearing
 *
 * A service-worker registration and a Cache Storage entry live in a **profile
 * directory**. `browser.newContext()` gives every context an empty one, so a
 * "fresh context" created that way has no worker and could never load offline —
 * the assertion would be about a browser that was never going to work.
 * `chromium.launchPersistentContext` over a directory this file owns is what
 * makes "close the tab, come back tomorrow with no network" expressible, and
 * closing and relaunching over the same directory is a genuinely fresh
 * browsing context: new process, new page, nothing in memory.
 *
 * ## ⚠️ The control, and why a green run without one would mean nothing
 *
 * `hud.browser.spec.ts` renders every panel twice and requires the second copy
 * to overflow, because a container that was too wide, a stylesheet that failed
 * to load and a panel that rendered nothing would all report "no overflow". The
 * same trap is sharper here. A green *"it loads offline"* is indistinguishable
 * from `setOffline(true)` silently not taking effect, from the page being
 * served by Chromium's own HTTP cache, from an empty page that "loaded" because
 * the navigation resolved to nothing, and from the harness serving a different
 * build.
 *
 * So two controls, and they fail for different reasons:
 *
 * 1. **A resource deliberately outside the precache must FAIL in the same
 *    offline run.** If it succeeds the browser is not really offline and every
 *    other assertion in this file is worthless. ⚠️ It is a `fetch()` and not a
 *    navigation, deliberately: the worker serves the precached shell for every
 *    navigation, so navigating to a non-precached path succeeds offline and
 *    proves nothing.
 * 2. **Every offline response must report `fromServiceWorker`.** A page served
 *    from Chromium's disk cache passes a naive offline test and says nothing
 *    about the worker.
 *
 * ## What this gate does NOT prove — the `pmtiles-fixture.ts` habit
 *
 * - **Nothing about a real phone.** A headless Chromium on the loopback
 *   interface is not a handlebar in a basement.
 * - **Nothing about the Android APK**, which is #410 and needs a device.
 * - **Nothing about the basemap**, which ADR 0024 D-2 deliberately does not
 *   precache and which is unpublished anyway (#53).
 * - **Nothing about install prompting.** `beforeinstallprompt` is behind an
 *   engagement heuristic no automated run satisfies, so "the manifest is
 *   correct" is as far as this goes.
 * - **Nothing about a whole offline RIDE.** The trainer game needs a saved
 *   route in IndexedDB before it loads its renderer at all, so what is asserted
 *   is that the renderer chunk and all twenty-eight scenery assets are served by the
 *   worker with the network off, and that the module still imports. Driving a
 *   ride is validation 0002's job and it needs a trainer.
 */

import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
  type Response as ServedResponse,
} from '@playwright/test';

import { BUILT_IN_WORKOUTS } from '@onyourleft/domain';

import { HARNESS_ORIGIN, LAUNCH_ARGS, PRODUCT_ORIGIN } from '../playwright.config';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));

/**
 * A same-origin path the build never emits.
 *
 * ⚠️ Online the product server answers it with `index.html` — Vite's preview
 * serves a single-page app — so it is a `200` when there is a network and a
 * rejected `fetch` when there is not, which is exactly the control's contract.
 * If it is ever emitted into `dist` this control silently stops controlling
 * anything, so `the control is outside the precache` asserts its absence.
 */
const CONTROL_PATH = '/not-precached-control.txt';

/** Every file in the product build, relative to `dist`, with `/` separators. */
function distFiles(directory = DIST, prefix = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) {
      // `test-results` is Playwright's own output directory and is not part of
      // the build. It is under `browser/dist`, not here, but a failed run has
      // been known to leave artefacts about.
      if (entry === 'test-results') {
        continue;
      }
      found.push(...distFiles(full, `${prefix}${entry}/`));
      continue;
    }
    found.push(`${prefix}${entry}`);
  }
  return found;
}

/**
 * Everything the build emitted that the worker is expected to hold.
 *
 * The **directory**, not a list written in this file. That is what makes the
 * comparison below #406's derivation criterion at the build level: adding a
 * twelfth model, a new lazy route or a second stylesheet keeps it green with no
 * edit anywhere, and failing to cache one turns it red naming the file.
 *
 * Captured once, at module load, because one test below writes a second worker
 * script into `dist` and removes it again.
 */
const EXPECTED_PRECACHE = distFiles()
  // `sw-next-*` is a case's second worker, in `dist` only while that case runs.
  // Capturing at module load keeps THIS copy of the file from reading its own,
  // and the prefix keeps it from reading another copy's: `--repeat-each` over
  // several workers — how #467 was measured — runs this file in parallel with
  // itself, and a stray `sw-next-*` then asked for a precache of 29 files.
  .filter((file) => file !== 'sw.js' && !file.startsWith('sw-next-') && !file.endsWith('.map'))
  // ⚠️ ADR 0026 D-7: the realistic world is in `dist` — it ships in the APK —
  // and is deliberately NOT precached. Written here as the directory, which is
  // the rule, rather than read out of `precache.ts`, so this spec states the
  // decision independently of the code that implements it.
  .filter((file) => !file.startsWith('realistic/'))
  // ⚠️ #530: the side camera's pose model, its runtime and its worker are in
  // `dist` too, and are deliberately NOT precached — spike 0010 §7's warning
  // that they would multiply a first visit by about seven for every rider.
  // The directory again, for the same reason as the line above.
  .filter((file) => !file.startsWith('pose/'))
  // ⚠️ #2734: the in-browser routing engine's worker and WebAssembly are in
  // `dist` and deliberately NOT precached: ten megabytes a rider who never
  // draws a route has no use for, fetched on the first routed leg instead.
  .filter((file) => !file.startsWith('routing/'))
  // ⚠️ #4641: a built-in route's stored light is in `dist` and deliberately
  // NOT precached: a ride of that route reads it a stretch at a time.
  .filter((file) => !file.startsWith('light/'))
  .sort();

/** The realistic world's files in `dist`: there, and not to be cached. ADR 0026 D-7. */
const REALISTIC_IN_DIST = distFiles().filter((file) => file.startsWith('realistic/'));

const POSE_IN_DIST = distFiles().filter((file) => file.startsWith('pose/'));

const ROUTING_IN_DIST = distFiles().filter((file) => file.startsWith('routing/'));

const LIGHT_IN_DIST = distFiles().filter((file) => file.startsWith('light/'));

/**
 * What the worker actually cached, read out of the browser.
 *
 * ⚠️ **Read from Cache Storage rather than parsed out of `dist/sw.js`.** The
 * first version of this file regexed the injected array out of the built
 * worker and could not find it: the minifier rewrites every string literal as a
 * template literal, so `["a","b"]` ships as `` [`a`,`b`] ``. Reading the cache
 * is not merely a workaround for that — it is the stronger claim. A list the
 * build injected is an intention; a cache the browser filled is what a rider
 * has.
 */
async function cachedPaths(page: Page): Promise<string[]> {
  const urls = await page.evaluate(async () => {
    const names = await caches.keys();
    const ours = names.filter((name) => name.startsWith('oyl-precache-'));
    const found: string[] = [];
    for (const name of ours) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        found.push(request.url);
      }
    }
    return found;
  });
  return urls.map((url) => new URL(url).pathname.replace(/^\//, '')).sort();
}

/**
 * Wait until the worker is active and its cache holds everything it precaches.
 *
 * ⚠️ **`expect.poll` and not `page.waitForFunction`, and this is a measurement
 * rather than a preference.** The first version of this helper passed an
 * **async** predicate to `waitForFunction`, which returns a `Promise` — and a
 * `Promise` object is truthy, so the wait resolved on its first poll every
 * time, whatever the cache held. It was a wait that could not fail: the run
 * went straight past it and the assertion that followed read an empty cache.
 * `expect.poll` awaits what its callback returns, so the condition is the
 * condition.
 */
async function waitForPrecache(page: Page, expected: number): Promise<void> {
  await expect
    .poll(async () => (await cachedPaths(page)).length, {
      timeout: 30_000,
      message: 'the worker never finished filling its precache',
    })
    .toBeGreaterThanOrEqual(expected);
  await expect
    .poll(
      async () =>
        page.evaluate(
          async () => (await navigator.serviceWorker.getRegistration())?.active !== undefined,
        ),
      { timeout: 30_000, message: 'no service worker became active' },
    )
    .toBe(true);
}

/** Wait until the first worker, `/sw.js`, is active and controls the page. */
async function waitForController(page: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          const controller = navigator.serviceWorker.controller;
          return registration?.active?.state === 'activated' && controller !== null
            ? new URL(controller.scriptURL).pathname
            : '';
        }),
      { timeout: 30_000, message: 'the first worker never controlled the page' },
    )
    .toBe('/sw.js');
}

interface Session {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly close: () => Promise<void>;
}

/** A browser over a profile directory, so storage survives the context closing. */
async function session(profile: string): Promise<Session> {
  const context = await chromium.launchPersistentContext(profile, {
    args: LAUNCH_ARGS,
  });
  const page = context.pages()[0] ?? (await context.newPage());
  return {
    context,
    page,
    close: async () => {
      await context.close();
    },
  };
}

let profile = '';

/**
 * What the worker held after one online visit, captured once.
 *
 * ⚠️ **One online session for the whole file, and it is not only about speed.**
 * Every offline assertion below depends on the profile being in exactly the
 * state a rider's browser is in after a first visit; priming it once, in one
 * place, means a test cannot accidentally assert against a profile some earlier
 * test left in a different state.
 */
let precached: string[] = [];

test.beforeAll(async () => {
  profile = mkdtempSync(join(tmpdir(), 'oyl-offline-'));
  const first = await session(profile);
  await first.page.goto(`${PRODUCT_ORIGIN}/`);
  await waitForPrecache(first.page, EXPECTED_PRECACHE.length);
  precached = await cachedPaths(first.page);
  await first.close();
});

test.afterAll(() => {
  rmSync(profile, { recursive: true, force: true });
});

test.describe('what the worker actually cached', () => {
  test('is every file in dist, derived and not written down', () => {
    // ⚠️ **#406's derivation criterion, at the build level and in its strongest
    // form**: the expectation is the directory, and the observation is the
    // cache a real browser filled. Nothing in `precache.ts`, `sw.ts` or
    // `worker-core.ts` names an asset, so adding one is cached with no edit
    // here and failing to cache one is red naming the file.
    expect(precached).toEqual(EXPECTED_PRECACHE);
  });

  test('names every file under assets/ by its content, which lets the worker refetch one — #2254', () => {
    // `worker-core.ts` §`refetchable` puts a lost `assets/` entry back from the
    // network because its name is `[name]-[hash]`: the server's copy is this
    // version's. A file there without a hash would let a newer build's bytes in.
    const unnamed = EXPECTED_PRECACHE.filter(
      (file) => file.startsWith('assets/') && !/-[\w-]{8}\.[a-z0-9]+$/i.test(file),
    );
    expect(unnamed).toEqual([]);
    expect(EXPECTED_PRECACHE.some((file) => file.startsWith('assets/'))).toBe(true);
  });

  test('holds the renderer, the map, the charts and all twenty-eight scenery assets', () => {
    // Named categories rather than filenames, because filenames carry a content
    // hash. #406's own table of what a shell-only precache would have missed.
    const has = (fragment: string): boolean => precached.some((entry) => entry.includes(fragment));
    for (const chunk of ['three-renderer', 'maplibre', 'FitnessChart', 'TraceChart']) {
      expect(has(chunk), `${chunk} is not precached`).toBe(true);
    }
    // Twenty-six models since #3287 — the eleven a mesh is drawn from and the
    // fifteen folded in beside them (`scenery-models.ts`
    // §`STYLISED_FOLD_MODELS`) — and the two City Kits' atlases: a ride with
    // no network draws the same houses a ride with one does.
    expect(precached.filter((entry) => entry.endsWith('.glb'))).toHaveLength(11 + 15);
    expect(precached.filter((entry) => entry.includes('colormap'))).toHaveLength(2);
    expect(precached).toContain('index.html');
    expect(precached).toContain('manifest.webmanifest');
  });

  test('does not hold the worker itself, which could only ever cache a stale worker', () => {
    expect(precached).not.toContain('sw.js');
  });

  test('holds none of the realistic world, which IS in the build — ADR 0026 D-7', () => {
    // Both halves, so neither can pass by the other being empty: the set is
    // really in `dist` (it ships in the APK), and not one file of it reached
    // the cache a real browser filled. The stylised half is the two cases
    // above: every other file in `dist`, and all twenty-six models by count.
    expect(REALISTIC_IN_DIST.length).toBeGreaterThan(10);
    expect(precached.filter((entry) => entry.startsWith('realistic/'))).toEqual([]);
    for (const file of REALISTIC_IN_DIST) expect(precached).not.toContain(file);
  });

  test('holds none of the side camera’s pose model, which IS in the build — #530', () => {
    // Both halves, as above: the model, its runtime and its worker are really
    // in `dist`, and none of them reached the cache a real browser filled.
    expect(POSE_IN_DIST.some((file) => file.endsWith('.task'))).toBe(true);
    expect(POSE_IN_DIST.some((file) => file.endsWith('.wasm'))).toBe(true);
    expect(POSE_IN_DIST.some((file) => file.startsWith('pose/pose-worker-'))).toBe(true);
    // #4777: and the runtime's own licence texts are there with it, as the
    // file and as the chunk Credits reads them through. The only notices
    // chunk under `assets/`, where everything is precached, is the document's.
    expect(POSE_IN_DIST).toContain('pose/third-party.txt');
    expect(POSE_IN_DIST.filter((file) => /^pose\/third-party-[^/]+\.js$/.test(file))).toHaveLength(
      1,
    );
    expect(
      EXPECTED_PRECACHE.filter((file) => /^assets\/third-party-[^/]+\.js$/.test(file)),
    ).toHaveLength(1);
    expect(precached.filter((entry) => entry.startsWith('pose/'))).toEqual([]);
  });

  test('holds none of the in-browser routing engine, which IS in the build — #2734', () => {
    // Both halves, as above: the engine's worker and WebAssembly are really in
    // `dist`, and neither reached the cache a real browser filled.
    expect(ROUTING_IN_DIST.some((file) => file.endsWith('.wasm'))).toBe(true);
    expect(ROUTING_IN_DIST.some((file) => file.endsWith('.js'))).toBe(true);
    expect(precached.filter((entry) => entry.startsWith('routing/'))).toEqual([]);
  });

  test('holds none of a built-in route’s stored light, which IS in the build — #4641', () => {
    // Both halves, as above: the blocks and the licence that goes with them are
    // really in `dist`, and none of them reached the cache a real browser filled.
    expect(LIGHT_IN_DIST.some((file) => file.endsWith('.light'))).toBe(true);
    expect(LIGHT_IN_DIST.some((file) => file.endsWith('/LICENCE.txt'))).toBe(true);
    expect(precached.filter((entry) => entry.startsWith('light/'))).toEqual([]);
  });

  test('leaves the control outside the cache, and outside dist entirely', () => {
    // A control that stopped being outside the precache would stop failing
    // offline, and every other assertion here would be unguarded.
    const name = CONTROL_PATH.replace(/^\//, '');
    expect(distFiles()).not.toContain(name);
    expect(precached).not.toContain(name);
  });

  test('publishes what a first visit downloads because of it', () => {
    // ADR 0024 §Consequences: "a first visit downloads more … a real number on
    // a phone plan and is not yet measured". Printed rather than bounded, the
    // way validation 0002 Part H publishes the model cost — a threshold here
    // would be a number nobody chose.
    let bytes = 0;
    for (const entry of precached) {
      bytes += statSync(join(DIST, ...entry.split('/'))).size;
    }
    // The measurement is the point; `console.log` is how the other specs here
    // publish a figure too.
    console.log(
      `offline: the precache is ${String(precached.length)} files, ` +
        `${(bytes / 1024 / 1024).toFixed(2)} MiB uncompressed`,
    );
    expect(bytes).toBeGreaterThan(0);
  });
});

test.describe('the game’s renderer, in the built output — #4783', () => {
  test('carries what the app asks it for, and none of what only this gate does', () => {
    const chunks = distFiles().filter((file) => /^assets\/three-renderer-[^/]+\.js$/.test(file));
    expect(chunks).toHaveLength(1);
    const chunk = readFileSync(join(DIST, chunks[0] ?? ''), 'utf8');
    // Non-vacuity: the renderer is in it, whole enough to draw the realistic sky.
    expect(chunk).toContain('oyl-sky-backdrop');
    // The names it exports, which is what a bundler could not leave out. The
    // renderer's module has 395 more, for tests and this gate; `main.tsx`
    // names three of these and `views/settings/RiderPreview.tsx` the other
    // (#5170); a chunk handed over whole would list them all.
    const exported = [
      ...(/export\{([^}]*)\};?\s*(?:\/\/[^\n]*\s*)?$/.exec(chunk)?.[1] ?? '').matchAll(
        / as (\w+)/g,
      ),
    ];
    expect(exported.map(([, name]) => name).sort()).toEqual([
      'createRiderPreview',
      'loadGameWordmark',
      'loadSceneryModels',
      'threeGameRenderer',
    ]);
  });
});

test.describe('the web app manifest, in the built output', () => {
  test('is served, is linked from the shipped index.html, and names only files that exist', async ({
    page,
  }) => {
    // ⚠️ #405's criteria, asserted against `dist` rather than against the
    // source template — "a manifest that exists in `public/` and is not copied
    // is the wrong-storage cause of §5's defect shape in a new place".
    const document = await page.goto(`${PRODUCT_ORIGIN}/`);
    expect(document?.status()).toBe(200);
    expect(await document?.text()).toContain('rel="manifest"');

    const response = await page.goto(`${PRODUCT_ORIGIN}/manifest.webmanifest`);
    expect(response?.status()).toBe(200);
    const manifest = JSON.parse((await response?.text()) ?? '{}') as {
      start_url: string;
      icons: { src: string; sizes: string; purpose: string }[];
    };
    for (const icon of manifest.icons) {
      const served = await page.request.get(new URL(icon.src, `${PRODUCT_ORIGIN}/`).toString());
      expect(served.status(), `${icon.src} is named by the manifest and is not in dist`).toBe(200);
      expect(served.headers()['content-type']).toContain('image/png');
    }

    const start = await page.request.get(
      new URL(manifest.start_url, `${PRODUCT_ORIGIN}/`).toString(),
    );
    expect(start.status()).toBe(200);
    expect(await start.text()).toContain('id="root"');
  });
});

test.describe('the third-party notices, in the built output — #664', () => {
  /**
   * The document `scripts/check-third-party-notices.mjs` writes into
   * `public/licences/`, asserted in `dist` as the product server serves it —
   * the same "a file in `public/` that is not copied is the wrong-storage
   * defect" argument #405's manifest case makes.
   *
   * ⚠️ **The control sends the same `Accept` header as the request it
   * controls, and the header is load-bearing.** This server previews a
   * single-page app (`playwright.config.ts` §`PRODUCT_PORT`), so a request that
   * accepts HTML for a path that does not exist is answered `200` with
   * `index.html`: a check that the notices URL answers `200` would pass over a
   * build with no notices in it at all. Asked as `text/plain` — which is what
   * the document is — a missing path is a `404`, measured, so the pair tells
   * a served document from the fallback. The third request pins the fallback
   * itself, so a server that stopped rewriting would be noticed here rather
   * than read as this control getting stronger.
   */
  const AS_TEXT = { headers: { Accept: 'text/plain' } };

  test('answers 200 with the notices, and a path beside it that does not exist answers 404', async ({
    page,
  }) => {
    const served = await page.request.get(`${PRODUCT_ORIGIN}/licences/third-party.txt`, AS_TEXT);
    expect(served.status()).toBe(200);
    expect(served.headers()['content-type']).toMatch(/^text\/plain/);
    const body = await served.text();
    expect(body.startsWith('THIRD-PARTY SOFTWARE IN ON YOUR LEFT')).toBe(true);
    // Named packages from both halves, with their licence text rather than a
    // list of names: React's MIT notice and the Android runtime's Apache one.
    expect(body).toContain('Name: react\n');
    expect(body).toContain('Permission is hereby granted, free of charge');
    expect(body).toContain('Name: org.jetbrains.kotlin:kotlin-stdlib\n');

    const missing = await page.request.get(
      `${PRODUCT_ORIGIN}/licences/no-such-notices.txt`,
      AS_TEXT,
    );
    expect(missing.status(), 'the control was answered by something').toBe(404);

    const fallback = await page.request.get(`${PRODUCT_ORIGIN}/licences/no-such-notices.txt`, {
      headers: { Accept: 'text/html' },
    });
    expect(fallback.status()).toBe(200);
    expect(await fallback.text()).toContain('id="root"');
  });

  test('shows the pose library’s licence texts on the credits screen, read from pose/ — #4777', async ({
    page,
  }) => {
    // The texts are a chunk of their own under `pose/`, which the precache
    // leaves out ("what the worker actually cached", above), so this is asked
    // with the network on, which is how a browser reads them: nothing is
    // fetched until a rider opens them, and what the screen then shows is the
    // document the server has beside the runtime, byte for byte.
    const chunks: string[] = [];
    page.on('response', (response) => {
      if (/\/pose\/third-party-[^/]+\.js$/.test(new URL(response.url()).pathname)) {
        chunks.push(response.url());
      }
    });
    await page.goto(`${PRODUCT_ORIGIN}/#/about/credits`);
    await expect(page.locator('h1')).toHaveText('Credits');
    const disclosure = page.locator('[data-terms="software"] details', {
      has: page.locator('summary', { hasText: 'Read the pose library’s licence texts' }),
    });
    await expect(disclosure).not.toHaveAttribute('open');
    expect(chunks).toEqual([]);
    await disclosure.locator('summary').click();
    const shown = page.locator('[data-terms="software"] [data-pose-notices-document]');
    await expect(shown).toBeVisible();

    const served = await page.request.get(`${PRODUCT_ORIGIN}/pose/third-party.txt`, AS_TEXT);
    expect(served.status()).toBe(200);
    const document = await served.text();
    expect(document).toContain('Name: @mediapipe/tasks-vision\n');
    expect(await shown.textContent()).toBe(document);
    expect(chunks).toHaveLength(1);
    expect(page.url()).toBe(`${PRODUCT_ORIGIN}/#/about/credits`);
  });
});

/**
 * The pose library's licence texts with the network off — #4777.
 *
 * They are under `pose/`, which the precache leaves out, so what makes them
 * readable in a basement is that the side camera's first picture keeps them
 * (`late-ports.ts`, `offline/kept-text.ts`). Asked of the product as a rider
 * uses it: two pages of `dist` paired through the codes each draws, the
 * phone's pictures looked at by the real model, the browser closed, and
 * Credits opened in a new one that never had a network.
 *
 * The first case is the control for the second: the same screen, on a device
 * that has not used the camera, cannot show them.
 */
test.describe('the pose library’s licence texts, offline — #4777', () => {
  const TEXTS = readFileSync(join(DIST, 'pose/third-party.txt'), 'utf8');

  /** Open Credits with the network off, and the disclosure of the texts on it. */
  async function openTextsOffline(opened: Session): Promise<Locator> {
    await opened.context.setOffline(true);
    await opened.page.goto(`${PRODUCT_ORIGIN}/#/about/credits`);
    await expect(opened.page.locator('h1')).toHaveText('Credits');
    const software = opened.page.locator('[data-terms="software"]');
    await software.getByText('Read the pose library’s licence texts', { exact: true }).click();
    return software;
  }

  /**
   * Give every page a camera whose picture is whatever `__oylShow` last drew,
   * so that one page's camera can be pointed at the other page's code. The
   * flags' synthetic camera shows a pattern, and cannot be pointed at anything.
   */
  function cameraOnACanvas(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 720;
    let modules = { size: 1, path: '' };
    const draw = (): void => {
      const context = canvas.getContext('2d');
      if (context === null) return;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      const scale = Math.floor(canvas.width / modules.size);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.fillStyle = '#000000';
      context.fill(new Path2D(modules.path));
    };
    // Again and again: a canvas nobody draws on sends its stream no frames.
    setInterval(draw, 100);
    Object.assign(window, {
      __oylShow: (shown: { size: number; path: string }) => {
        modules = shown;
      },
    });
    navigator.mediaDevices.getUserMedia = () => {
      draw();
      return Promise.resolve(canvas.captureStream(10));
    };
  }

  /** Point `to`'s camera at the code `from` is showing. */
  async function pointAtCode(from: Page, to: Page): Promise<void> {
    const code = from.locator('svg[data-oyl-pairing-code]');
    await expect(code).toBeVisible();
    const shown = await code.evaluate((svg) => ({
      size: Number(svg.getAttribute('viewBox')?.split(' ')[2]),
      path: svg.querySelector('.oyl-pairing-code__ink')?.getAttribute('d') ?? '',
    }));
    await to.evaluate((modules) => {
      (window as unknown as { __oylShow: (shown: typeof modules) => void }).__oylShow(modules);
    }, shown);
  }

  test('cannot be read on a device that has not used the side camera, and the screen says so', async () => {
    const opened = await session(profile);
    try {
      const software = await openTextsOffline(opened);
      await expect(software).toContainText(
        'The pose library’s licence texts could not be read just now.',
      );
      await expect(software.locator('[data-pose-notices-document]')).toHaveCount(0);
    } finally {
      await opened.close();
    }
  });

  test('are read in full once the side camera has been used, with Credits never opened before', async () => {
    const own = mkdtempSync(join(tmpdir(), 'oyl-offline-pose-'));
    const used = await session(own);
    try {
      await used.context.addInitScript(cameraOnACanvas);
      const tablet = used.page;
      await tablet.goto(`${PRODUCT_ORIGIN}/#/camera`);
      await waitForPrecache(tablet, EXPECTED_PRECACHE.length);
      await waitForController(tablet);
      await tablet.getByLabel(/I have read what happens to anyone else in the room/).check();
      await tablet.getByRole('button', { name: 'Allow the camera on this device' }).click();
      await tablet.getByRole('button', { name: 'Pair a phone' }).click();

      const phone = await used.context.newPage();
      await phone.goto(`${PRODUCT_ORIGIN}/#/camera/side`);
      await phone.getByLabel(/I have read what happens to anyone else in the room/).check();
      await phone.getByRole('button', { name: 'Turn the camera on to set it up' }).click();
      await pointAtCode(tablet, phone);
      await pointAtCode(phone, tablet);
      await tablet.getByRole('button', { name: 'Read the phone’s code' }).click();

      await tablet.getByRole('button', { name: 'Start filming' }).click();
      // The first picture is here and the model was started for it. Not waited
      // for further: a slow runner spends its seconds loading the model, and
      // the texts do not depend on it (`pose.browser.spec.ts` has the model).
      await expect(tablet.locator('[data-oyl-side-pictures]')).toHaveAttribute(
        'data-oyl-side-pictures',
        /^(loading|ready)$/,
      );
      await expect
        .poll(() => tablet.evaluate(async () => (await caches.match('pose/third-party.txt'))?.ok))
        .toBe(true);
    } finally {
      await used.close();
    }

    const later = await session(own);
    try {
      const software = await openTextsOffline(later);
      const shown = software.locator('[data-pose-notices-document]');
      await expect(shown).toBeVisible();
      expect(await shown.textContent()).toBe(TEXTS);
    } finally {
      await later.close();
      rmSync(own, { recursive: true, force: true });
    }
  });
});

test.describe('the harness origin', () => {
  test('has no service worker at all — a cache there would poison every other spec', async ({
    page,
  }) => {
    // ⚠️ `map.browser.spec.ts`'s `pmtiles://` protocol test, its `styleOrigins`
    // host check and its `appType: 'mpa'` 404 test would all start being
    // answered from a cache. Asserted so that a future plugin added to
    // `vite.browser.config.ts` is a red build rather than a silently poisoned
    // gate.
    await page.goto(`${HARNESS_ORIGIN}/`);
    const registrations = await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistrations()).length,
    );
    expect(registrations).toBe(0);
    const worker = await page.request.get(`${HARNESS_ORIGIN}/sw.js`);
    expect(worker.status()).toBe(404);
  });
});

test.describe('a cold start with the network off', () => {
  test('renders the app, and the control proves the network really was off', async () => {
    // The profile is already primed by `beforeAll`: one online visit, worker
    // installed, cache full. This is the rider closing the tab and coming back
    // to a basement.
    const second = await session(profile);
    await second.context.setOffline(true);

    const fromWorker: boolean[] = [];
    second.page.on('response', (response) => {
      if (response.url().startsWith(PRODUCT_ORIGIN)) {
        fromWorker.push(response.fromServiceWorker());
      }
    });

    try {
      const cold = await second.page.goto(`${PRODUCT_ORIGIN}/`);
      expect(cold?.status(), 'the offline cold start did not resolve').toBe(200);

      // The app, not an empty document that "loaded". `#root` is in the HTML
      // whatever happens, so this asserts React actually mounted into it.
      await expect(second.page.locator('h1')).toHaveText(/.+/);
      await expect(second.page.locator('header.oyl-header')).toBeVisible();
      await expect(second.page.locator('nav[aria-label="Primary"] a').first()).toBeVisible();

      // --- Control 1: the network really is off.
      const control = await second.page.evaluate(async (path: string) => {
        try {
          const response = await fetch(path);
          return `succeeded with ${String(response.status)}`;
        } catch (cause) {
          return `failed: ${cause instanceof Error ? cause.message : 'unknown'}`;
        }
      }, CONTROL_PATH);
      expect(
        control,
        'a resource outside the precache SUCCEEDED offline, so the browser was not offline and ' +
          'every other assertion in this file is worthless',
      ).toMatch(/^failed:/);

      // --- Control 2: the worker served it, not Chromium's HTTP cache.
      expect(fromWorker.length).toBeGreaterThan(0);
      expect(
        fromWorker.every(Boolean),
        'an offline response did not come from the service worker, so this may be a disk-cached page',
      ).toBe(true);
    } finally {
      await second.close();
    }
  });

  test('lists every built-in workout on Workouts, with no instance and nothing saved — #2304', async () => {
    // The built-in library is a constant in the bundle (`workouts/built-in.ts`),
    // so a rider who has never saved a workout and has no instance still finds
    // every one of them in a basement. The profile is the primed one: no
    // instance was ever set up in it and nothing was saved.
    const second = await session(profile);
    await second.context.setOffline(true);
    try {
      await second.page.goto(`${PRODUCT_ORIGIN}/#/workouts`);
      await expect(second.page.locator('h1')).toHaveText('Workouts');
      // Nothing of the rider's own: their list is the empty state.
      await expect(second.page.locator('main [data-oyl-list="saved"]')).toContainText(
        'No workouts saved on this device yet',
      );
      await second.page
        .getByRole('navigation', { name: 'Which workouts' })
        .getByRole('link', { name: 'Built-in workouts' })
        .click();
      const cards = second.page.locator('main [data-oyl-built-in]');
      await expect(cards).toHaveCount(BUILT_IN_WORKOUTS.length);
      expect(await cards.locator('a').allTextContents()).toEqual(
        BUILT_IN_WORKOUTS.map((template) => template.name),
      );
      // The control: the network really is off in this session.
      const control = await second.page.evaluate(async (path: string) => {
        try {
          await fetch(path);
          return 'succeeded';
        } catch {
          return 'failed';
        }
      }, CONTROL_PATH);
      expect(control, 'the browser was not offline').toBe('failed');
    } finally {
      await second.close();
    }
  });

  test('serves the renderer and every scenery model from the cache', async () => {
    // #406's third criterion and #391 finding 4's actual demand: the rider in a
    // basement opened the app, and the *game* is why they opened it.
    const second = await session(profile);
    await second.context.setOffline(true);
    try {
      await second.page.goto(`${PRODUCT_ORIGIN}/`);

      const wanted = precached.filter(
        (entry) => entry.endsWith('.glb') || entry.includes('three-renderer'),
      );
      expect(wanted.length).toBeGreaterThan(11);

      const served = await second.page.evaluate(async (entries: string[]) => {
        const results: { entry: string; status: number | string }[] = [];
        for (const entry of entries) {
          try {
            const response = await fetch(`/${entry}`);
            results.push({ entry, status: response.status });
          } catch (cause) {
            results.push({ entry, status: cause instanceof Error ? cause.message : 'unknown' });
          }
        }
        return results;
      }, wanted);
      for (const result of served) {
        expect(result.status, `${result.entry} was not available offline`).toBe(200);
      }

      // And the renderer chunk is not merely cached bytes: it still imports.
      const renderer = wanted.find((entry) => entry.includes('three-renderer'));
      const imported = await second.page.evaluate(async (entry: string) => {
        try {
          await import(/* @vite-ignore */ `/${entry}`);
          return 'imported';
        } catch (cause) {
          return `failed: ${cause instanceof Error ? cause.message : 'unknown'}`;
        }
      }, renderer ?? '');
      expect(imported).toBe('imported');

      // The game route renders with no network.
      await second.page.goto(`${PRODUCT_ORIGIN}/#/game`);
      await expect(second.page.locator('h1')).toHaveText('Trainer game');
    } finally {
      await second.close();
    }
  });

  test('shows the Apache-2.0 text the credits screen offers, offline — #597, #1744', async () => {
    // The Apache-2.0 text ships beside the Roboto glyphs and the pose model.
    // #597 found a controlled page showed the home screen where the licence
    // should have been; since #1744 the screen reads the text into itself
    // rather than linking it, because the link opened the `.txt` over the app
    // inside the Android shell and back then left the app. So the question is
    // asked of the screen, as the #664 case below asks it of the notices: the
    // text arrives in a chunk the worker serves, and the page never navigates.
    const second = await session(profile);
    await second.context.setOffline(true);
    const scripts: { readonly url: string; readonly fromWorker: boolean }[] = [];
    second.page.on('response', (response) => {
      if (response.url().startsWith(PRODUCT_ORIGIN) && response.url().endsWith('.js')) {
        scripts.push({ url: response.url(), fromWorker: response.fromServiceWorker() });
      }
    });
    try {
      await second.page.goto(`${PRODUCT_ORIGIN}/#/about/credits`);
      await expect(second.page.locator('h1')).toHaveText('Credits');
      const section = second.page.locator('[data-terms="licence-copy"]');
      await expect(section.locator('a[href*="licences/"]')).toHaveCount(0);
      const disclosure = section.locator('details', {
        has: second.page.locator('summary', { hasText: 'Read the Apache-2.0 licence' }),
      });
      await disclosure.locator('summary').click();
      const shown = section.locator('[data-licence-text="Apache-2.0"]');
      await expect(shown).toBeVisible();
      expect(
        (await shown.textContent()) ?? '',
        'the screen showed something other than the licence',
      ).toMatch(/^\s*Apache License\s+Version 2\.0, January 2004/);
      await expect(second.page.locator('h1')).toHaveText('Credits');
      expect(second.page.url()).toBe(`${PRODUCT_ORIGIN}/#/about/credits`);
      expect(
        scripts.some((script) => /Apache-2\.0-[^/]*\.js$/.test(script.url) && script.fromWorker),
        'the Apache-2.0 licence chunk was not served by the worker',
      ).toBe(true);
      expect(
        scripts.filter((script) => !script.fromWorker).map((script) => script.url),
        'a script was not served by the worker',
      ).toEqual([]);
    } finally {
      await second.close();
    }
  });

  test('shows the third-party notices on the credits screen, offline — #664', async () => {
    // The notices are read into the screen rather than linked: a link opened
    // the `.txt` over the app inside the Android WebView, with no way back
    // (`credits/notices-document.ts`). They come from a chunk of their own,
    // which the precache is derived to include (#406), so this is the same
    // question as the #597 case above — can a rider read the licence with the
    // network off — asked of the screen rather than of a URL. The page must
    // not navigate: the screen is still Credits once the notices are shown.
    const second = await session(profile);
    await second.context.setOffline(true);
    const scripts: { readonly url: string; readonly fromWorker: boolean }[] = [];
    second.page.on('response', (response) => {
      if (response.url().startsWith(PRODUCT_ORIGIN) && response.url().endsWith('.js')) {
        scripts.push({ url: response.url(), fromWorker: response.fromServiceWorker() });
      }
    });
    try {
      await second.page.goto(`${PRODUCT_ORIGIN}/#/about/credits`);
      await expect(second.page.locator('h1')).toHaveText('Credits');
      // The package lists are folded under their own toggles since #4016.
      await expect(
        second.page.locator('[data-terms="software"] details[data-package-list] > summary').first(),
      ).toBeVisible();
      const disclosure = second.page.locator('[data-terms="software"] details', {
        has: second.page.locator('summary', { hasText: 'Read the full notices' }),
      });
      await expect(disclosure).not.toHaveAttribute('open');
      await disclosure.locator('summary').click();
      const shown = second.page.locator('[data-terms="software"] [data-notices-document]');
      await expect(shown).toBeVisible();
      expect((await shown.textContent()) ?? '').toMatch(/^THIRD-PARTY SOFTWARE IN ON YOUR LEFT/);
      await expect(shown).toContainText('Cole Bemis');
      await expect(disclosure).toHaveAttribute('open');
      await expect(second.page.locator('h1')).toHaveText('Credits');
      expect(second.page.url()).toBe(`${PRODUCT_ORIGIN}/#/about/credits`);
      expect(scripts.length, 'no script was loaded at all').toBeGreaterThan(0);
      expect(
        scripts.filter((script) => !script.fromWorker).map((script) => script.url),
        'a script was not served by the worker',
      ).toEqual([]);
    } finally {
      await second.close();
    }
  });

  test('renders a route in every lazily loaded group, each chunk from the worker — #674', async () => {
    // Since #674 every navigation group but Home is a chunk of its own that
    // the shell `import()`s on first visit. The precache is derived from the
    // build (#406), so the chunks should be in it with no edit anywhere — and
    // this is what says a rider in a basement can still open each group. The
    // control in the cold-start case above still proves the network is off.
    const second = await session(profile);
    await second.context.setOffline(true);
    const scripts: { readonly url: string; readonly fromWorker: boolean }[] = [];
    second.page.on('response', (response) => {
      if (response.url().startsWith(PRODUCT_ORIGIN) && response.url().endsWith('.js')) {
        scripts.push({ url: response.url(), fromWorker: response.fromServiceWorker() });
      }
    });
    try {
      await second.page.goto(`${PRODUCT_ORIGIN}/`);
      await expect(second.page.locator('h1')).toHaveText('Home');
      for (const [group, path, title] of [
        ['ride', '/ride', 'Ride'],
        ['history', '/activities', 'Activities'],
        ['routes', '/routes', 'Routes'],
        ['more', '/settings', 'Settings'],
      ] as const) {
        await second.page.evaluate((hash: string) => {
          window.location.hash = hash;
        }, `#${path}`);
        await expect(second.page.locator('h1')).toHaveText(title);
        await expect(second.page.locator('main [data-oyl-view-loading]')).toHaveCount(0);
        await expect(second.page.locator('main')).not.toContainText('Could not load this page');
        // More than the shell's own title block (#2065: the heading, its
        // summary and its help in one box): the view itself.
        expect(
          await second.page.locator('main > :not(.oyl-view-head)').count(),
          `${group}: main holds only the shell's heading and summary`,
        ).toBeGreaterThan(0);
        // ⚠️ Fetched at SOME point in the session rather than on this
        // navigation: `main.tsx` preloads every group once Home is idle, so
        // the chunk may already have arrived. Each group chunk is named for
        // its module under `src/shell/lazy/`.
        expect(
          scripts.some(({ url }) => new RegExp(`/assets/${group}-[^/]+\\.js$`).test(url)),
          `${group}: its chunk was never fetched, so it was not a chunk of its own`,
        ).toBe(true);
      }
      expect(scripts.length).toBeGreaterThan(0);
      for (const script of scripts) {
        expect(script.fromWorker, `${script.url} was not served by the worker`).toBe(true);
      }
    } finally {
      await second.close();
    }
  });

  test('says a view whose chunk cannot be fetched could not be loaded, and reloads — #674', async () => {
    // ADR 0027's tab left behind is an old bundle asking for a chunk the new
    // worker's cache no longer holds. Simulated here with no worker at all —
    // `serviceWorkers: 'block'`, so nothing can answer from a cache — and every
    // script request after Home aborted, which is what that tab sees.
    const blocked = mkdtempSync(join(tmpdir(), 'oyl-offline-blocked-'));
    const context = await chromium.launchPersistentContext(blocked, {
      args: LAUNCH_ARGS,
      serviceWorkers: 'block',
    });
    const page = context.pages()[0] ?? (await context.newPage());
    // Every script the entry does not load itself: read out of the built
    // `index.html`, so Home still renders and every lazy chunk is refused —
    // including the preload `main.tsx` starts once Home is idle, which must
    // fail in silence and leave the visit to say so.
    const entryScripts = new Set(
      [...readFileSync(join(DIST, 'index.html'), 'utf8').matchAll(/\/(assets\/[^"]+\.js)"/g)].map(
        (match) => `/${match[1] ?? ''}`,
      ),
    );
    let aborted = 0;
    const chunk = (url: URL): boolean =>
      url.pathname.startsWith('/assets/') &&
      url.pathname.endsWith('.js') &&
      !entryScripts.has(url.pathname);
    await page.route(chunk, async (route) => {
      aborted += 1;
      await route.abort('internetdisconnected');
    });
    try {
      expect(entryScripts.size, 'index.html names no script').toBeGreaterThan(0);
      await page.goto(`${PRODUCT_ORIGIN}/`);
      await expect(page.locator('h1')).toHaveText('Home');
      await page.evaluate(() => {
        window.location.hash = '#/settings';
      });
      await expect(page.locator('h1')).toHaveText('Settings');
      await expect(page.locator('main')).toContainText('Could not load this page');
      const reload = page.locator('main button', { hasText: 'Reload the app' });
      await expect(reload).toBeVisible();
      expect(aborted, 'no chunk was requested, so nothing was simulated').toBeGreaterThan(0);

      // The repair: once the chunk can be fetched again, Reload brings the page.
      await page.unroute(chunk);
      await reload.click();
      await expect(page.locator('h1')).toHaveText('Settings');
      await expect(page.locator('main')).not.toContainText('Could not load this page');
      await expect(page.locator('main [data-oyl-view-loading]')).toHaveCount(0);
      // The view itself, not only the shell's title block. It was "more than
      // one element under main" — a page of sections and its notes — until
      // #3642 made Settings a list of groups beside the chosen one, whose notes
      // sit inside its list pane at two panes; so the view's own rows are
      // what is read, all eight of them.
      expect(await page.locator('main > :not(.oyl-view-head)').count()).toBeGreaterThan(0);
      await expect(page.locator('main [data-oyl-pane="list"] a[data-oyl-select]')).toHaveCount(8);
    } finally {
      await context.close();
      rmSync(blocked, { recursive: true, force: true });
    }
  });

  test('asks the browser for persistent storage, exactly once — #409', async () => {
    // ⚠️ **This asserts the CALL, not `persisted()`, and that is a measurement
    // rather than a preference.** #409 asks for the round trip to be read back
    // from a fresh context, on the grounds that asserting `persist()`'s own
    // return value in the calling context is the "wrong harness" cause of
    // docs/agents/quality-gate.md §5's defect shape. In this browser that read **cannot
    // discriminate**, measured on 2026-09-20 against a profile directory and
    // `vite preview`:
    //
    //   session 1, `durableStorage` granted over CDP, before anything asked
    //     → `persisted()` === true
    //   session 1, after `persist()`               → true
    //   session 2, same profile, permission NOT granted
    //                                              → false
    //   session 3, same profile, permission granted, nothing ever asked
    //                                              → true
    //
    // `persisted()` is the permission. With the grant it is true whether or not
    // this client asked; without it, false whether or not this client asked —
    // and a CDP grant does not survive the browser process, so there is no
    // profile state to read back. An assertion over it would be green for a
    // reason that has nothing to do with the code under test, which is the
    // vacuous pass this whole file exists to avoid.
    //
    // What IS decidable in a real browser is whether the shipped bundle calls
    // `persist()` at all, and how many times. That is the wiring claim and the
    // once-per-session claim, observed from **outside** the app's own modules by
    // an init script that runs before any of them. `persistent-storage.test.ts`
    // covers the answers; this covers the asking.
    const fresh = await session(profile);
    try {
      await fresh.context.addInitScript(() => {
        const seen: string[] = [];
        (globalThis as unknown as { __oylPersistCalls: string[] }).__oylPersistCalls = seen;
        const storage = navigator.storage;
        const original = storage.persist.bind(storage);
        storage.persist = async (): Promise<boolean> => {
          seen.push('persist');
          return original();
        };
      });
      await fresh.page.goto(`${PRODUCT_ORIGIN}/`);

      await expect
        .poll(
          async () =>
            fresh.page.evaluate(
              () =>
                (globalThis as unknown as { __oylPersistCalls?: string[] }).__oylPersistCalls
                  ?.length ?? 0,
            ),
          { timeout: 15_000, message: 'the shipped bundle never asked for persistent storage' },
        )
        .toBe(1);

      // And it does not ask again. The documented way to be re-evaluated is to
      // ask again on a LATER visit, never in a loop on this one.
      await fresh.page.waitForTimeout(1_000);
      expect(
        await fresh.page.evaluate(
          () =>
            (globalThis as unknown as { __oylPersistCalls?: string[] }).__oylPersistCalls?.length ??
            0,
        ),
      ).toBe(1);

      // ⚠️ And the request was REFUSED here — no permission was granted — so
      // this is also #409's "a denied request is handled and the app is fully
      // usable afterwards", in the shipped build rather than against a stub.
      expect(await fresh.page.evaluate(async () => navigator.storage.persisted())).toBe(false);
      await fresh.page.goto(`${PRODUCT_ORIGIN}/#/settings/selected/server-and-storage`);
      await expect(fresh.page.locator('h1')).toHaveText('Settings');
      await expect(fresh.page.getByRole('heading', { name: 'Storage', exact: true })).toBeVisible();
      await expect(fresh.page.locator('main')).toContainText('may remove them automatically');
      await expect(fresh.page.locator('main')).toContainText('Clearing this browser');
    } finally {
      await fresh.close();
    }
  });
});

/** A precached file that runs no script when a page navigates to it. */
const SCRIPTLESS_PAGE = 'licences/third-party.txt';

/**
 * The precached files a page cannot get with the network off — #2254.
 *
 * Each is fetched from the page, through the worker's fetch handler as a
 * rider's offline load is, and counts as served only if the worker answered it
 * from its precache with a success. A loss is named by its file. This reads
 * nothing out of Cache Storage directly: a cache that lists an entry the
 * worker cannot serve would still be a failure.
 */
async function notServedOffline(opened: Session, files: readonly string[]): Promise<string[]> {
  const byWorker = new Map<string, boolean>();
  const seen = (response: ServedResponse): void => {
    byWorker.set(new URL(response.url()).pathname.replace(/^\//, ''), response.fromServiceWorker());
  };
  opened.page.on('response', seen);
  try {
    const failed = await opened.page.evaluate(
      async (paths: string[]) => {
        const out: string[] = [];
        for (const path of paths) {
          try {
            // `no-store`, measured: with the default mode the worker's network
            // fallback was answered from Chromium's HTTP cache with the network
            // off, and a lost entry read as served. The worker matches its
            // precache whatever the mode, so only a precache hit succeeds here.
            const response = await fetch(`/${path}`, { cache: 'no-store' });
            await response.arrayBuffer();
            if (!response.ok) out.push(path);
          } catch {
            out.push(path);
          }
        }
        return out;
      },
      [...files],
    );
    const notByWorker = files.filter(
      (file) => !failed.includes(file) && byWorker.get(file) !== true,
    );
    return [...failed, ...notByWorker];
  } finally {
    opened.page.off('response', seen);
  }
}

test.describe('a precache entry the browser dropped — #2254', () => {
  test('is put back on the next start online, and every precached file is served offline after a restart', async () => {
    // ⚠️ **Why an entry goes.** Chromium writes V8's code cache for a script it
    // served from Cache Storage back into that script's entry, and deletes the
    // whole entry when that write does not finish
    // (`content/browser/cache_storage/cache_storage_cache.cc`,
    // `ScopedWritableEntry`). A browser closed while a script's code cache is
    // being written loses that script. The old count wait in the second-version
    // case below saw it three times on CI, one entry short, and this file's
    // own sequence reproduced it locally on 2026-12-10, naming the notices
    // chunk the credits case runs just before it closes. It cannot be forced
    // from a page, so this case deletes that chunk's entry itself, as Chromium
    // does, and holds the worker to putting it back.
    //
    // Its own profile, so a deletion cannot reach the shared one.
    const own = mkdtempSync(join(tmpdir(), 'oyl-offline-repair-'));
    try {
      const lost = EXPECTED_PRECACHE.find((file) => /^assets\/third-party-[^/]+\.js$/.test(file));
      if (lost === undefined) throw new Error('the build has no notices chunk to lose');

      const first = await session(own);
      try {
        await first.page.goto(`${PRODUCT_ORIGIN}/`);
        await waitForPrecache(first.page, EXPECTED_PRECACHE.length);
        const deleted = await first.page.evaluate(async (url: string) => {
          let gone = false;
          for (const name of await caches.keys()) {
            if (name.startsWith('oyl-precache-'))
              gone = (await (await caches.open(name)).delete(url)) || gone;
          }
          return gone;
        }, `${PRODUCT_ORIGIN}/${lost}`);
        expect(deleted, 'the entry to lose was not in the precache').toBe(true);
        expect(await cachedPaths(first.page)).not.toContain(lost);
      } finally {
        await first.close();
      }

      // The next start, online, on a page that runs no script: nothing writes
      // code cache into an entry while this session closes, so what the next
      // one reads is what the worker left.
      const second = await session(own);
      try {
        await second.page.goto(`${PRODUCT_ORIGIN}/${SCRIPTLESS_PAGE}`);
        await waitForPrecache(second.page, EXPECTED_PRECACHE.length);
        expect(await cachedPaths(second.page)).toEqual(EXPECTED_PRECACHE);
      } finally {
        await second.close();
      }

      // A restart with the network off, read back through the worker.
      const third = await session(own);
      await third.context.setOffline(true);
      try {
        await third.page.goto(`${PRODUCT_ORIGIN}/${SCRIPTLESS_PAGE}`);
        expect(await notServedOffline(third, EXPECTED_PRECACHE)).toEqual([]);
        // The control: offline really is offline here too.
        const control = await third.page.evaluate(async (path: string) => {
          try {
            await fetch(path);
            return 'succeeded';
          } catch {
            return 'failed';
          }
        }, CONTROL_PATH);
        expect(control, 'a resource outside the precache SUCCEEDED offline').toBe('failed');
      } finally {
        await third.close();
      }
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  });
});

/**
 * What a profile's Cache Storage holds on disk — #4150.
 *
 * Chromium keeps each Cache Storage entry as a `*_0` file and its side data (V8's
 * code cache, the write #2254's loss rides on) as a `*_1` file beside it. A page
 * cannot see side data, so this is read from the profile directory. It throws
 * rather than returning zero when it finds no entries: a Chromium that moved
 * these files must turn this case red, not let it read "no side data".
 */
function onDisk(profileDirectory: string): { readonly entries: number; readonly sideData: number } {
  const root = join(profileDirectory, 'Default', 'Service Worker', 'CacheStorage');
  const files: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory)) {
      const full = join(directory, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(entry);
    }
  };
  walk(root);
  const entries = files.filter((file) => file.endsWith('_0')).length;
  if (entries < EXPECTED_PRECACHE.length) {
    throw new Error(
      `found ${String(entries)} Cache Storage entries under ${root}, not the precache`,
    );
  }
  return { entries, sideData: files.filter((file) => file.endsWith('_1')).length };
}

test.describe('a script the worker served — #4150', () => {
  test('leaves its precache entry unwritten, so offline starts in a row lose nothing', async () => {
    // #2254's cause, stopped rather than repaired: the worker answers with a
    // copy of the cached response, and Chromium writes V8's code cache only
    // into the entry of a response read straight from Cache Storage. With no
    // write, a browser closed mid-run has nothing to cut short. Measured
    // against the direct answer: one offline session took the side-data files
    // from 5 to 57. Its own profile, so the shared one stays as it was.
    const own = mkdtempSync(join(tmpdir(), 'oyl-offline-copy-'));
    try {
      const first = await session(own);
      try {
        await first.page.goto(`${PRODUCT_ORIGIN}/`);
        await waitForPrecache(first.page, EXPECTED_PRECACHE.length);
      } finally {
        await first.close();
      }
      // What install wrote, which is the same `put` as the entry itself.
      const installed = onDisk(own);

      // Offline starts that run every group's scripts, each closed as soon as
      // the last view has drawn: the moment a code-cache write was in flight.
      for (let start = 1; start <= 2; start += 1) {
        const offline = await session(own);
        await offline.context.setOffline(true);
        try {
          await offline.page.goto(`${PRODUCT_ORIGIN}/`);
          await expect(offline.page.locator('h1')).toHaveText('Home');
          for (const [path, title] of [
            ['/ride', 'Ride'],
            ['/activities', 'Activities'],
            ['/routes', 'Routes'],
            ['/settings', 'Settings'],
          ] as const) {
            await offline.page.evaluate((hash: string) => {
              window.location.hash = hash;
            }, `#${path}`);
            await expect(offline.page.locator('h1')).toHaveText(title);
            await expect(offline.page.locator('main [data-oyl-view-loading]')).toHaveCount(0);
          }
        } finally {
          await offline.close();
        }
        expect(onDisk(own), `offline start ${String(start)} wrote into the precache`).toEqual(
          installed,
        );
      }

      // And a start after them reads every precached file back offline.
      const last = await session(own);
      await last.context.setOffline(true);
      try {
        await last.page.goto(`${PRODUCT_ORIGIN}/${SCRIPTLESS_PAGE}`);
        expect(await notServedOffline(last, EXPECTED_PRECACHE)).toEqual([]);
        const control = await last.page.evaluate(async (path: string) => {
          try {
            await fetch(path);
            return 'succeeded';
          } catch {
            return 'failed';
          }
        }, CONTROL_PATH);
        expect(control, 'a resource outside the precache SUCCEEDED offline').toBe('failed');
      } finally {
        await last.close();
      }
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  });
});

/**
 * Write a second version of the worker into `dist`, and say where.
 *
 * ⚠️ A second worker script is written into `dist` for a test and removed
 * again. `dist` is gitignored and rebuilt by `test:browser`, and the
 * alternative — a second whole build — costs seconds for no extra claim. It is
 * a copy of the real worker with its cache version changed, so it is a
 * genuinely different worker precaching the same, present, assets.
 *
 * The name carries a random part as well as the content hash: two cases that
 * each write one — or one case run with `--repeat-each` over several workers,
 * which is how #467 was measured — must not remove a script the other is still
 * installing from.
 */
function writeNextWorker(): { readonly name: string; readonly path: string } {
  const source = readFileSync(join(DIST, 'sw.js'), 'utf8');
  const next = source.replace(/oyl-precache-/g, 'oyl-precache-next-');
  expect(next, 'the worker does not name its cache prefix; this test rewrites nothing').not.toBe(
    source,
  );
  const digest = createHash('sha256').update(next).digest('hex').slice(0, 8);
  const name = `sw-next-${digest}-${randomUUID().slice(0, 8)}.js`;
  const path = join(DIST, name);
  writeFileSync(path, next);
  return { name, path };
}

test.describe('a second version arrives', () => {
  test('waits, does not take over, and steps aside only when asked', async () => {
    const { name: nextName, path: nextPath } = writeNextWorker();

    const opened = await session(profile);
    try {
      await opened.page.goto(`${PRODUCT_ORIGIN}/`);
      // ⚠️ **Wait for the worker to control this page, not for the cache count
      // (#2238).** This profile was filled in `beforeAll`, and a reopen fills
      // nothing. A count wait here asked a second time whether that fill
      // survived the browser closing, and three CI runs on 2026-11-05 answered
      // one entry short (87 of 88, 87 of 88, 88 of 89) for all 30 s, where the
      // case passes in 1.3 to 1.7 s. Waiting longer could never have helped.
      // Why the reopened profile is one entry short is follow-up #2254.
      // What this case stands on is the first worker controlling the page.
      // The fill itself is asserted by `what the worker actually cached`.
      await waitForController(opened.page);

      // A marker that does not survive a reload, which is how "the page was not
      // reloaded" is asserted from the page's own point of view rather than
      // from `registration.waiting`.
      await opened.page.evaluate(() => {
        (globalThis as unknown as { __oylAlive?: number }).__oylAlive = Date.now();
      });

      const controllerBefore = await opened.page.evaluate(
        () => navigator.serviceWorker.controller?.scriptURL ?? '',
      );
      expect(controllerBefore).toContain('/sw.js');

      await opened.page.evaluate(async (script: string) => {
        await navigator.serviceWorker.register(`/${script}`);
      }, nextName);

      await expect
        .poll(
          async () =>
            opened.page.evaluate(
              async () => (await navigator.serviceWorker.getRegistration())?.waiting !== null,
            ),
          { timeout: 30_000, message: 'the second worker never reached `waiting`' },
        )
        .toBe(true);

      // ⚠️ **The criterion.** The new worker is installed and waiting; the page
      // is still controlled by the old one and was never reloaded. No
      // `skipWaiting()` ran, so nothing served this page an asset its own
      // bundle does not expect.
      expect(
        await opened.page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? ''),
      ).toBe(controllerBefore);
      expect(
        await opened.page.evaluate(
          () => (globalThis as unknown as { __oylAlive?: number }).__oylAlive !== undefined,
        ),
        'the page reloaded without anybody asking it to',
      ).toBe(true);

      // ⚠️ #418: and the RIDER is offered it. Since #418 the first render no
      // longer waits for the registration, so the update watcher reaches the
      // tree in a second render once `register()` resolves — and a first
      // render that was never followed by that second one would leave every
      // assertion above green while no rider could ever take an update. The
      // offer on screen is the only thing that says the watcher arrived.
      await expect(opened.page.getByRole('button', { name: 'Update now' })).toBeVisible({
        timeout: 30_000,
      });

      // Now the gesture, which in the app is a click on "Update now".
      await opened.page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        registration?.waiting?.postMessage({ type: 'OYL_SKIP_WAITING' });
      });
      await opened.page.waitForFunction(
        (before: string) => (navigator.serviceWorker.controller?.scriptURL ?? '') !== before,
        controllerBefore,
        { timeout: 30_000 },
      );
      expect(
        await opened.page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? ''),
      ).toContain(nextName);

      // ⚠️ **#483, in a real browser and on no extra page load.** This page
      // never pressed "Update now" — the line above posted `SKIP_WAITING`
      // straight to the worker, which is precisely what ANOTHER TAB pressing
      // it looks like from here. The spec's Activate made the new worker this
      // page's controller anyway, and the old worker's cache is gone: the page
      // is an old bundle under a new worker. Before #483 it was told `none`
      // and showed nothing at all.
      //
      // Two things make this more than a rendering assertion. (1) The marker
      // planted before the update is still here, so the page was NOT reloaded
      // out from under the rider — ADR 0027 D-2, in the engine rather than in
      // jsdom. (2) "Update now" must be gone: a page offering both would be
      // one that never noticed, and D-4 says the reload is the way out.
      await expect(opened.page.getByRole('button', { name: 'Reload now' })).toBeVisible({
        timeout: 30_000,
      });
      await expect(opened.page.getByRole('button', { name: 'Update now' })).toHaveCount(0);
      expect(
        await opened.page.evaluate(
          () => (globalThis as unknown as { __oylAlive?: number }).__oylAlive !== undefined,
        ),
        'the page reloaded itself after another tab took the update',
      ).toBe(true);
    } finally {
      await opened.page
        .evaluate(async () => {
          for (const registration of await navigator.serviceWorker.getRegistrations()) {
            await registration.unregister();
          }
        })
        .catch(() => undefined);
      await opened.close();
      rmSync(nextPath, { force: true });
    }
  });

  test('is offered even when it began installing before the app was listening — #467', async () => {
    // ⚠️ **The race behind #467's flake, forced rather than waited for.** The
    // update watcher reaches the page in `main.tsx`'s second render, once the
    // app's own `register()` has resolved — measured locally at 20 to 75 ms
    // before the case above registers its second worker, which is a margin a
    // busy runner can eat. When it does, the second worker's `updatefound` has
    // already fired with nobody listening, the worker is still installing when
    // the watcher is made, and a watcher that read only `registration.waiting`
    // never offered it. Here the app's `register()` is held until the second
    // worker's `updatefound` has fired, which is that ordering every time.
    //
    // Its own profile, because the case above unregisters every worker in the
    // shared one and a first visit is part of what this asserts.
    const own = mkdtempSync(join(tmpdir(), 'oyl-offline-late-'));
    const { name: nextName, path: nextPath } = writeNextWorker();
    const opened = await session(own);
    try {
      await opened.page.goto(`${PRODUCT_ORIGIN}/`);
      await waitForPrecache(opened.page, EXPECTED_PRECACHE.length);

      // ⚠️ **And a first visit is not an update.** Chromium reports the first
      // ever worker as `registration.waiting` at the moment it reaches
      // `installed`, with no active worker yet. Before #467 a watcher that
      // happened to be listening by then offered a new rider "Update now" to
      // the version they were already running — one first visit in five,
      // measured. The case above is the control: it requires the offer to
      // appear when there IS an update, so this absence is not an app that
      // renders no offer at all.
      await expect(opened.page.getByRole('button', { name: 'Update now' })).toHaveCount(0);

      await opened.context.addInitScript(() => {
        const container = navigator.serviceWorker;
        const register = container.register.bind(container);
        container.register = async (
          script: string | URL,
          options?: RegistrationOptions,
        ): Promise<ServiceWorkerRegistration> => {
          const pending = register(script, options);
          if (!String(script).endsWith('/sw.js')) {
            return pending;
          }
          // Published for the ordering assertion below: when the app asked.
          (globalThis as unknown as { __oylAppRegisteredAt?: string }).__oylAppRegisteredAt =
            document.readyState;
          // The app's own registration: hand it over only once an update has
          // been found on it, so the watcher is made after `updatefound`.
          return pending.then(
            (registration) =>
              new Promise((resolve) => {
                registration.addEventListener(
                  'updatefound',
                  () => {
                    resolve(registration);
                  },
                  { once: true },
                );
              }),
          );
        };
      });
      await opened.page.reload();
      // ⚠️ **The ordering this case stands on, asserted rather than assumed** —
      // #472's review. The hold above only forces the race if the app's own
      // `register('/sw.js')` is already in flight, with its `updatefound`
      // listener attached, before the next line registers the second worker.
      // That is true because `main.tsx` registers during module evaluation,
      // before `load`, and `reload()` waits for `load`. ADR 0024's 2026-09-21
      // amendment measured deferring registration to `window.load`; were that
      // adopted, the app's call would land AFTER the second worker's, start an
      // update job of its own back to `sw.js`, and this case would time out
      // with no reason given or pass for a different one. So it fails here,
      // naming the dependency, instead.
      expect(
        await opened.page.evaluate(
          () => (globalThis as unknown as { __oylAppRegisteredAt?: string }).__oylAppRegisteredAt,
        ),
        'the app must call register("/sw.js") before `load` for this case to force #467’s race',
      ).toMatch(/^(loading|interactive)$/);
      await opened.page.evaluate(async (script: string) => {
        await navigator.serviceWorker.register(`/${script}`);
      }, nextName);

      await expect(opened.page.getByRole('button', { name: 'Update now' })).toBeVisible({
        timeout: 30_000,
      });
    } finally {
      await opened.close();
      rmSync(nextPath, { force: true });
      rmSync(own, { recursive: true, force: true });
    }
  });
});
