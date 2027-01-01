// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The copy that opens in a browser, as its host will serve it — #5059, ADR 0123.
 *
 * `vite build --mode web-app` is run here, twice: the second build differs by a
 * statement at the top of every chunk, so every name changes, as it does between
 * two releases. Both are served by `web-app-server.ts`, under the `_headers`
 * the build itself wrote. What that server cannot say is that Cloudflare does
 * what Cloudflare documents; `docs/web-app.md` has the check for after the
 * first publication.
 */

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, expect, test, type Download, type Page } from '@playwright/test';

import { PUBLISHED_BASEMAP_URL } from '../src/map/basemap';
import { MAP_NOTICE_LABEL, MAP_NOTICE_TEXT } from '../src/map/MapHostNotice';
import { APP_STORE_URL, GOOGLE_PLAY_URL } from '../src/support/store-links';
import { SEND_RIDE_LABEL, UPLOAD_PAGE_URL, WHOLE_RIDE_TEXT } from '../src/send-ride/send-ride';
import { hrefFor, routeById } from '../src/shell/routes';
import { REALISTIC_WORLD_STORAGE_KEY } from '../src/game/world-preference';
import { RIDER_PREVIEW_WORDS } from '../src/views/settings/RiderPreview';
import { carryOver } from '../tools/web-app/carry-over';
import { filesUnder, namedByContents } from '../tools/web-app/web-app-build';

import { webAppServer, type WebAppServer } from './web-app-server';

const WEB = fileURLToPath(new URL('..', import.meta.url));
const OUTPUT = join(WEB, 'web-app', 'dist');
const TILES = new URL(PUBLISHED_BASEMAP_URL).origin;
const INSTANCE = routeById('instance');
/** A made-up ride, from the importer's own fixtures. */
const RIDE_FILE = join(
  WEB,
  '..',
  '..',
  'packages',
  'fit',
  'fixtures',
  'corpus',
  'nominal-ride.gpx',
);

let scratch: string;
let first: string;
let next: string;
let server: WebAppServer;

/** Build the browser copy into `scratch`, with `banner` at the top of every chunk (code: the minifier drops a comment). */
function build(name: string, banner: string): string {
  const options = {
    mode: 'web-app',
    logLevel: 'error',
    build: { rolldownOptions: { output: { banner } } },
  };
  const run = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `await (await import('vite')).build(${JSON.stringify(options)})`],
    { cwd: WEB, encoding: 'utf8' },
  );
  expect(run.status, run.stderr).toBe(0);
  const to = join(scratch, name);
  // A copy where the scratch directory is another filesystem.
  try {
    renameSync(OUTPUT, to);
  } catch {
    cpSync(OUTPUT, to, { recursive: true });
  }
  return to;
}

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'oyl-web-app-'));
  first = build('first', 'globalThis.oylRelease=1;');
  next = build('next', 'globalThis.oylRelease=2;');
  server = await webAppServer(first);
});

test.afterAll(async () => {
  await server.close();
  rmSync(scratch, { recursive: true, force: true });
});

test.beforeEach(({ page }) => {
  server.serve(first);
  // No tile is fetched from the internet by a gate; whether one was ASKED for is read.
  return page.route(`${TILES}/**`, (route) => route.abort());
});

/** Record every policy violation a page sees, from before its first script. */
async function watchPolicy(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { violations: string[] }).violations = seen;
    document.addEventListener('securitypolicyviolation', (event) => {
      seen.push(`${event.effectiveDirective} ${event.blockedURI} ${event.sourceFile}`);
    });
  });
  // A worker's violation is reported to the worker; its console line reaches the page's.
  const said: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) said.push(message.text());
  });
  return async () => [
    ...(await page.evaluate(() => (window as unknown as { violations: string[] }).violations)),
    ...said,
  ];
}

/** A browser as Safari and Firefox are to this app: no Web Bluetooth at all. */
async function withoutBluetooth(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'bluetooth', { get: () => undefined });
  });
}

/** Wait for a ride's world to be drawn. */
async function drawn(page: Page): Promise<void> {
  // The renderer resizes the canvas from its 300×150 default once it has made a view.
  const canvas = page.locator('canvas.oyl-game__world');
  await expect
    .poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width))
    .toBeGreaterThan(300);
}

/** Start *Preview Morning Round* from its own address, and wait for its world to be drawn. */
async function previewMorningRound(page: Page): Promise<void> {
  const advanced = page.locator('details[data-oyl-advanced="pre-ride"]');
  await expect(advanced).toBeAttached();
  if ((await advanced.getAttribute('open')) === null) await advanced.locator('> summary').click();
  await page.getByRole('button', { name: 'Preview Morning Round' }).click();
  await expect(page.locator('.oyl-hud__simulated')).toBeVisible();
  await drawn(page);
}

const MORNING_ROUND = `#/game?route=${encodeURIComponent('level:morning-round')}`;

test.describe('the browser copy under its host’s headers — #5059', () => {
  test('sends the policy with the document, the worker and a script, and never serves _headers', async ({
    request,
  }) => {
    const script = readdirSync(join(first, 'assets')).find((name) => name.endsWith('.js')) ?? '';
    for (const path of ['/', '/sw.js', `/assets/${script}`]) {
      const response = await request.get(`${server.origin}${path}`);
      expect(response.status(), path).toBe(200);
      const policy = response.headers()['content-security-policy'];
      expect(policy, path).toContain("script-src 'self' 'wasm-unsafe-eval' 'sha256-");
      expect(policy, path).not.toContain("'unsafe-eval'");
    }
    expect((await request.get(`${server.origin}/_headers`)).status()).toBe(404);
    const missing = await request.get(`${server.origin}/assets/gone-12345678.js`);
    expect(missing.status()).toBe(404);
    expect(await missing.text()).toContain('Page not found');
    // Sent with the 404 too, so it is short: the file may be put back.
    expect(missing.headers()['cache-control']).toBe('public, max-age=86400');
  });

  // ADR 0123 D-8. A context of its own: a route handler turns the browser's HTTP cache off.
  test('asks once in a day for each file named by its contents, and at every visit for the page', async ({
    browser,
  }) => {
    const named = filesUnder(first).filter(namedByContents);
    const one = (directory: string): string =>
      `/${named.find((name) => name.startsWith(directory) && !name.endsWith('.txt')) ?? directory}`;
    const files = ['light/', 'routing/', 'pose/pose-worker', 'realistic/', 'assets/'].map(one);
    // No service worker, which would answer for the last of them.
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      for (let visit = 0; visit < 2; visit += 1) {
        const page = await context.newPage();
        await page.goto(`${server.origin}/#/about`);
        const statuses = await page.evaluate(
          // The whole body, not only its headers: a file still on its way when the
          // page closes is not kept, and the next visit rightly asks for it again.
          (paths) =>
            Promise.all(
              paths.map(async (path) => {
                const response = await fetch(path);
                await response.arrayBuffer();
                return response.status;
              }),
            ),
          files,
        );
        expect(statuses).toEqual(files.map(() => 200));
        await page.close();
      }
    } finally {
      await context.close();
    }
    const times = (path: string): number => server.asked().filter((each) => each === path).length;
    for (const path of files) expect(times(path), path).toBe(1);
    expect(times('/')).toBe(2);
  });

  test('draws the not-found page in the app’s dark look, and asks for nothing else', async ({
    page,
  }) => {
    const violations = await watchPolicy(page);
    await page.goto(`${server.origin}/nothing-here`);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(16, 18, 21)');
    const link = page.getByRole('link', { name: 'Open On Your Left' });
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(48);
    expect(await violations()).toEqual([]);
    expect(server.asked()).toEqual(['/nothing-here']);
  });

  test('starts a preview ride in a browser with no Bluetooth, and breaks no rule of the policy', async ({
    page,
  }) => {
    const violations = await watchPolicy(page);
    await withoutBluetooth(page);
    await page.goto(`${server.origin}/`);
    const home = page.locator('main');
    await expect(home).toContainText('This browser cannot connect to a trainer');
    await expect(home).toContainText('preview a ride without a trainer');
    await expect(home.getByRole('link', { name: 'App Store' })).toHaveAttribute(
      'href',
      APP_STORE_URL,
    );
    await expect(home.getByRole('link', { name: 'Google Play' })).toHaveAttribute(
      'href',
      GOOGLE_PLAY_URL,
    );
    // The theme script is inline, and allowed by its hash alone.
    await expect(page.locator('html')).toHaveAttribute('data-theme', /^(?:light|dark)$/);

    await page.goto(`${server.origin}/${MORNING_ROUND}`);
    await previewMorningRound(page);
    expect(await violations()).toEqual([]);
    expect(server.missing()).toEqual([]);
  });

  test('draws the planner’s map, asks the tile host for it, and credits it', async ({ page }) => {
    const violations = await watchPolicy(page);
    const asked: string[] = [];
    page.on('request', (request) => {
      if (request.url().startsWith(TILES)) asked.push(request.url());
    });
    await page.goto(`${server.origin}/#/routes/new`);
    await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    await expect(page.locator('main')).toContainText('OpenStreetMap');
    expect(await violations()).toEqual([]);
  });

  test('says once that the map is not available when its host limits the visitor, asks once, and rides on', async ({
    page,
  }) => {
    const asked: string[] = [];
    // Registered after the `beforeEach`'s, so it answers first.
    await page.route(`${TILES}/**`, (route) => {
      asked.push(route.request().url());
      return route.fulfill({
        status: 429,
        headers: { 'access-control-allow-origin': '*', 'retry-after': '1' },
      });
    });
    await page.goto(`${server.origin}/#/routes/new`);
    const notice = page.getByRole('region', { name: MAP_NOTICE_LABEL, exact: true });
    await expect(notice).toContainText(MAP_NOTICE_TEXT);
    // Moving the map, and longer than `retry-after` says, asks for nothing more.
    for (const name of ['Zoom in', 'Move east', 'Zoom out']) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(700);
    }
    await expect(page.getByText(MAP_NOTICE_TEXT)).toHaveCount(1);
    // The map's own words say to close the app, and the app says it tries again itself.
    await expect(page.locator('.oyl-map__load')).toHaveText('');
    expect(asked).toEqual([PUBLISHED_BASEMAP_URL]);

    // A mapped route, in the same page: no request while the host is left alone,
    // the words, and the ride all the same.
    // A small window: the gate's renderer draws on the processor.
    asked.length = 0;
    await page.setViewportSize({ width: 640, height: 400 });
    await page.goto(`${server.origin}/#/game?route=${encodeURIComponent('preset:brasstown-bald')}`);
    await expect(page.locator('.oyl-chooser__corridor')).toContainText(
      'the map could not be loaded, so this ride is without them',
    );
    // A built-in route has no preview, so it is ridden, with no trainer paired.
    await page.getByRole('button', { name: /^Ride / }).click();
    await expect(page.getByRole('region', { name: 'Ride metrics' })).toBeVisible();
    await drawn(page);
    expect(asked).toEqual([]);
  });

  test('says which version it is, where its source is and who made the map', async ({ page }) => {
    await page.goto(`${server.origin}/#/about`);
    const { version } = JSON.parse(
      readFileSync(join(WEB, '..', 'mobile', 'package.json'), 'utf8'),
    ) as { version: string };
    await expect(
      page.getByRole('link', { name: 'Get this version’s source code' }),
    ).toHaveAttribute('href', new RegExp(`/tree/v${version.replaceAll('.', '\\.')}$`));
    await page.getByRole('link', { name: 'Credits', exact: true }).first().click();
    await expect(page.locator('main')).toContainText('OpenStreetMap contributors');
  });

  test('offers no server: About says so, a typed Instance address does too, and none is asked', async ({
    page,
  }) => {
    const elsewhere: string[] = [];
    page.on('request', (request) => {
      if (/^http/.test(request.url()) && !request.url().startsWith(server.origin)) {
        elsewhere.push(request.url());
      }
    });
    const why =
      'This copy in a browser cannot connect to a server, so riding with other people is not offered here.';
    await page.goto(`${server.origin}/${hrefFor(routeById('about'))}`);
    await expect(page.locator('main')).toContainText(why);
    await page.goto(`${server.origin}/${hrefFor(INSTANCE)}`);
    await expect(page.locator('h1')).toHaveText(INSTANCE.title);
    await expect(page.locator('main')).toContainText(why);
    await page.goto(`${server.origin}/#/more`);
    await expect(page.locator('main').getByRole('link', { name: 'Settings' })).toBeVisible();
    await expect(page.locator(`a[href="${hrefFor(INSTANCE)}"]`)).toHaveCount(0);
    expect(elsewhere).toEqual([]);
  });

  test('offers nothing of a server to a browser that already holds a sign-in to one', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const origin = 'https://ride.example';
      const account = { origin, instanceAthleteId: 'rider-1', pin: 'A'.repeat(52) };
      localStorage.setItem('oyl.instance.account.v1', JSON.stringify(account));
      localStorage.setItem('oyl.instance.session.v1', JSON.stringify({ origin, token: 'token-1' }));
    });
    await page.goto(`${server.origin}/${MORNING_ROUND}`);
    await expect(page.locator('details[data-oyl-advanced="pre-ride"]')).toContainText(
      'Preview Morning Round',
    );
    // The game's own port, which the shell does not drop: a ghost, and the pacer's coach.
    await expect(page.locator('main')).not.toContainText(/another rider’s ghost|AI on your server/);
  });

  test('runs the realistic world’s texture transcoder in a worker, which the vendored one cannot', async ({
    page,
  }) => {
    await page.goto(`${server.origin}/`);
    const digest = readdirSync(join(first, 'realistic')).find((name) =>
      /^[0-9a-f]{12}$/.test(name),
    );
    const vendored = readFileSync(
      fileURLToPath(import.meta.resolve('three/examples/jsm/libs/basis/basis_transcoder.js')),
      'utf8',
    );
    /** What `KTX2Loader` does: the transcoder's text in a blob worker, handed the `.wasm`. */
    const start = (own: string | undefined): Promise<string> =>
      page.evaluate(
        async ({ base, text }) => {
          const script = text ?? (await (await fetch(`${base}basis_transcoder.js`)).text());
          const wasm = await (await fetch(`${base}basis_transcoder.wasm`)).arrayBuffer();
          const body = `${script}
            onmessage = async ({ data }) => {
              try {
                const basis = await BASIS({ wasmBinary: data });
                basis.initializeBasis();
                postMessage('started ' + typeof basis.KTX2File);
              } catch (error) { postMessage('refused ' + error); }
            };`;
          const url = URL.createObjectURL(new Blob([body], { type: 'application/javascript' }));
          const worker = new Worker(url);
          return new Promise<string>((resolve) => {
            worker.onmessage = ({ data }) => {
              resolve(String(data));
            };
            worker.onerror = (event) => {
              resolve(`error ${event.message}`);
            };
            worker.postMessage(wasm);
          });
        },
        { base: `/realistic/${digest ?? 'none'}/basis/`, text: own },
      );
    expect(await start(undefined)).toBe('started function');
    expect(await start(vendored)).toMatch(/^refused EvalError/);
  });

  test('asks the browser to keep the rides, and says on Home where they are', async ({ page }) => {
    await page.addInitScript(() => {
      const asked = { count: 0 };
      (window as unknown as { asked: typeof asked }).asked = asked;
      navigator.storage.persist = () => {
        asked.count += 1;
        return Promise.resolve(true);
      };
    });
    await page.goto(`${server.origin}/`);
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { asked: { count: number } }).asked.count),
      )
      .toBe(1);
    const told = page.locator('.oyl-home > .oyl-status', { hasText: 'kept in this browser' });
    await expect(told).toContainText('clearing this browser’s browsing data deletes them');
    await told.getByRole('link', { name: 'Take everything with you' }).click();
    await expect(page.locator('main')).toContainText('Take everything with you');
  });

  test('installs through the host’s redirect, and starts with the network off under the same policy', async ({
    page,
    context,
  }) => {
    await page.goto(`${server.origin}/`);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await context.setOffline(true);
    const reloaded = await page.reload();
    expect(reloaded?.fromServiceWorker()).toBe(true);
    expect(reloaded?.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'");
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});

test.describe('the rider in Settings in the browser copy — #5305', () => {
  const YOU = '#/settings/selected/you';
  /** Everything the picture is made of, on the first paint: both riders, and none of the world round them. */
  const PICTURE = [
    'aero_bike.glb',
    'aero_bike_paint_a_color_1024.ktx2',
    'aero_bike_paint_a_orm_1024.ktx2',
    'aero_bike_paint_normal_1024.ktx2',
    'aero_bike_parts_color_1024.ktx2',
    'aero_bike_parts_normal_1024.ktx2',
    'aero_bike_parts_orm_1024.ktx2',
    'basis_transcoder.js',
    'basis_transcoder.wasm',
    'rider.glb',
    'rider_female.glb',
    'rider_kit_1024.ktx2',
    'rider_nor_gl_1024.ktx2',
    'rider_orm_1024.ktx2',
  ];
  /** The most one visitor downloads for it, where a ride's world is about 33 MB. */
  const MOST_BYTES = 6_500_000;

  /**
   * A visitor with a browser of their own, whose HTTP cache is on the disk: the
   * one in memory of Playwright's contexts is too small for a ride's world and
   * lets go of what came before it. No route handler, which would turn the
   * cache off; a proxy that is not there stands in front of every other host.
   */
  async function visitor(): Promise<Page> {
    const context = await chromium.launchPersistentContext(mkdtempSync(join(scratch, 'visitor-')), {
      proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' },
    });
    return context.newPage();
  }

  const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
  /** What this host was asked for of the realistic set, by name, and in order. */
  const realistic = (): string[] =>
    server
      .asked()
      .filter((path) => path.startsWith('/realistic/'))
      .map(nameOf);
  const bodies = (files: readonly string[]): string[] =>
    files.filter((each) => /^rider[^/]*\.glb$/.test(each));

  async function look(page: Page, world: 'realistic' | 'stylised'): Promise<void> {
    await page.locator('.oyl-rider-look__stage').scrollIntoViewIfNeeded();
    await expect(page.locator('.oyl-rider-look')).toHaveAttribute('data-oyl-rider-look', world);
  }
  async function choose(page: Page, value: string): Promise<void> {
    await page.locator(`label:has(input[value="${value}"])`).click();
    await expect(page.locator(`input[value="${value}"]`)).toBeChecked();
  }

  test('is the realistic one, from a few files that do not say who was chosen, and a ride fetches none of them again', async () => {
    const page = await visitor();
    const violations = await watchPolicy(page);
    await page.goto(`${server.origin}/#/settings/selected/maps`);
    await expect(page.locator('h1')).toBeVisible();
    await page.goto(`${server.origin}/`);
    await expect(page.locator('h1')).toBeVisible();
    expect(realistic(), 'on another screen').toEqual([]);

    await page.goto(`${server.origin}/${YOU}`);
    await look(page, 'realistic');
    await expect(page.locator('.oyl-rider-look__note')).toHaveCount(0);
    await expect(
      page.getByText(RIDER_PREVIEW_WORDS.notLoaded).filter({ visible: true }),
    ).toHaveCount(0);
    const asked = realistic();
    expect([...asked].sort()).toEqual(PICTURE);
    const bytes = server
      .asked()
      .filter((path) => path.startsWith('/realistic/'))
      .reduce((sum, path) => sum + statSync(join(first, path)).size, 0);
    expect(bytes).toBeLessThan(MOST_BYTES);

    await choose(page, 'female');
    await choose(page, 'purple');
    await expect(page.getByText('Female rider. Kit: Purple.')).toBeVisible();
    await look(page, 'realistic');
    expect(realistic(), 'another rider, and another kit').toEqual(asked);

    // She was chosen before this visit began, and nothing is kept from the last one.
    const cache = await page.context().newCDPSession(page);
    await cache.send('Network.clearBrowserCache');
    server.serve(first);
    await page.reload();
    await look(page, 'realistic');
    await expect(page.getByText('Female rider.')).toBeVisible();
    expect([...realistic()].sort()).toEqual(PICTURE);
    expect(bodies(realistic())).toEqual(bodies(asked));

    // A ride takes up what the picture brought, and fetches the world round it.
    const wanted: string[] = [];
    page.on('request', (request) => wanted.push(request.url()));
    await page.setViewportSize({ width: 640, height: 400 });
    await page.goto(`${server.origin}/${MORNING_ROUND}`);
    await previewMorningRound(page);
    // The last of a ride's own: asked for once its world is there, and answered by the browser.
    await expect.poll(() => bodies(wanted.map(nameOf))).toHaveLength(2);
    expect(realistic().length).toBeGreaterThan(PICTURE.length);
    for (const file of PICTURE) {
      expect(
        realistic().filter((each) => each === file),
        file,
      ).toHaveLength(1);
    }
    expect(await violations()).toEqual([]);
    await page.context().close();
  });

  test('is the standard one where a file is refused, with the words for it, and asks no more', async ({
    page,
  }) => {
    const asked: string[] = [];
    await page.route('**/realistic/**', (route) => {
      const file = nameOf(route.request().url());
      asked.push(file);
      return file === 'rider.glb' ? route.abort() : route.continue();
    });
    await page.goto(`${server.origin}/${YOU}`);
    await look(page, 'stylised');
    await expect(
      page.getByText(RIDER_PREVIEW_WORDS.notLoaded).filter({ visible: true }),
    ).toHaveCount(1);
    await expect.poll(() => [...asked].sort()).toEqual(PICTURE);
    // Her file came. His is not asked for again on the way to her and back.
    for (const value of ['purple', 'female', 'male']) await choose(page, value);
    await page.waitForTimeout(1_000);
    expect([...asked].sort()).toEqual(PICTURE);
  });

  test('is the standard one with the realistic world off, and asks for nothing of it', async ({
    page,
  }) => {
    await page.addInitScript((key) => {
      localStorage.setItem(key, 'off');
    }, REALISTIC_WORLD_STORAGE_KEY);
    await page.goto(`${server.origin}/${YOU}`);
    await look(page, 'stylised');
    await expect(page.getByText(RIDER_PREVIEW_WORDS.standard)).toBeVisible();
    for (const value of ['female', 'black-green']) await choose(page, value);
    expect(realistic()).toEqual([]);
  });
});

test.describe('Send to Strava in the browser copy — #5103', () => {
  // ⚠️ Nothing here may reach Strava. The address is answered below, and a request that
  // is not answered there goes to a proxy that is not there, and fails.
  test.use({ proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' } });

  test('saves one file and opens the upload page once, with no opener and no referrer', async ({
    page,
    context,
  }) => {
    const violations = await watchPolicy(page);
    const asked: { readonly url: string; readonly referrer: string | undefined }[] = [];
    // The context's, which answers a new tab's first request too.
    await context.route(/^https:\/\/([^/]+\.)?strava\.com\//, async (route) => {
      const request = route.request();
      asked.push({ url: request.url(), referrer: (await request.allHeaders())['referer'] });
      await route.fulfill({ contentType: 'text/html', body: '<h1>Answered by the test</h1>' });
    });
    const downloads: Download[] = [];
    page.on('download', (download) => downloads.push(download));
    const tabs: Page[] = [];
    context.on('page', (tab) => tabs.push(tab));

    await page.goto(`${server.origin}/${hrefFor(routeById('transfer'))}`);
    await page.locator('#oyl-import-files').setInputFiles(RIDE_FILE);
    await page.getByRole('button', { name: 'Import 1 file' }).click();
    await expect(page.getByRole('cell', { name: 'Imported', exact: true })).toBeVisible();
    await page.goto(`${server.origin}/${hrefFor(routeById('activities'))}`);
    await page.locator('main [data-oyl-pane="list"] a[data-oyl-select]').first().click();
    const send = page.getByRole('button', { name: SEND_RIDE_LABEL });
    await expect(send).toBeVisible();
    // #5287: this rider has no privacy zone, and reads what the file will hold
    // before the press. The line is under every button of the row, *Delete* after
    // *Send to Strava* too, so none of them moved as it came.
    const warning = page.locator('.oyl-ride-actions .oyl-send-ride__whole');
    await expect(warning).toHaveText(WHOLE_RIDE_TEXT);
    const buttons = page.locator('.oyl-ride-actions').locator('button, a');
    // Both in one step: the ride's pane is still sliding open.
    const { tops, line } = await buttons.evaluateAll((all) => ({
      tops: all.map((each) => Math.round(each.getBoundingClientRect().top)),
      line: document.querySelector('.oyl-send-ride__whole')?.getBoundingClientRect().top,
    }));
    expect(tops).toHaveLength(3);
    expect(new Set(tops).size).toBe(1);
    expect(line).toBeGreaterThan(tops[0] ?? Number.NaN);
    expect(tabs).toEqual([]);
    expect(downloads).toEqual([]);

    await send.click();
    await expect(page.locator('.oyl-send-ride__said')).toBeVisible();
    await expect(page.locator('.oyl-send-ride__said')).toContainText(WHOLE_RIDE_TEXT);
    await expect(warning).toHaveCount(0);
    await expect.poll(() => tabs.length).toBe(1);
    const [tab] = tabs;
    if (tab === undefined) throw new Error('no tab was opened');
    await expect(tab.getByRole('heading', { name: 'Answered by the test' })).toBeVisible();
    expect(tab.url()).toBe(UPLOAD_PAGE_URL);
    expect(
      await tab.evaluate(() => ({ opener: window.opener as unknown, from: document.referrer })),
    ).toEqual({ opener: null, from: '' });
    expect(asked).toEqual([{ url: UPLOAD_PAGE_URL, referrer: undefined }]);

    await expect.poll(() => downloads.length).toBe(1);
    expect(downloads[0]?.suggestedFilename()).toMatch(/\.fit$/);
    // The bytes the rider was given: a FIT file says so at its ninth byte.
    const saved = readFileSync((await downloads[0]?.path()) ?? '');
    expect(saved.subarray(8, 12).toString('latin1')).toBe('.FIT');

    // Still one of each, once the button is the rider's again; and the app stayed where it was.
    await expect(send).toBeEnabled();
    expect(tabs).toHaveLength(1);
    expect(downloads).toHaveLength(1);
    expect(new URL(page.url()).origin).toBe(server.origin);
    expect(await violations()).toEqual([]);
  });
});

test.describe('a release published while a page is open — #5059', () => {
  // The case with no worker to answer: a first visit, whose install has not finished.
  test.use({ serviceWorkers: 'block' });

  /** The app open on the first release, then `site` published. */
  async function openThenPublish(page: Page, site: string): Promise<void> {
    await page.goto(`${server.origin}/`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    server.serve(site);
    await page.evaluate((hash) => {
      location.hash = hash;
    }, MORNING_ROUND);
  }

  test('a page of the release before it starts a ride from the files kept for it', async ({
    page,
  }) => {
    const site = join(scratch, 'kept');
    cpSync(next, site, { recursive: true });
    expect(carryOver(first, site).length).toBeGreaterThan(100);
    await openThenPublish(page, site);
    await previewMorningRound(page);
    expect(server.missing()).toEqual([]);
    // And the next start is the new release.
    const entry = (html: string): string => /src="(\/assets\/index-[^"]+)"/.exec(html)?.[1] ?? html;
    await page.reload();
    expect(entry(await page.content())).toBe(entry(readFileSync(join(next, 'index.html'), 'utf8')));
    expect(entry(await page.content())).not.toBe(
      entry(readFileSync(join(first, 'index.html'), 'utf8')),
    );
  });

  test('control: without them its next view cannot be loaded', async ({ page }) => {
    await openThenPublish(page, next);
    await expect
      .poll(() => server.missing().filter((path) => path.startsWith('/assets/')))
      .not.toEqual([]);
    await expect(page.locator('.oyl-hud__simulated')).toHaveCount(0);
  });
});
