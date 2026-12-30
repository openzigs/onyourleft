// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The picture of the rider in Settings → You — #5170, over the PRODUCT build
 * in the pinned Chromium: what no jsdom can see of it.
 *
 * - It stays in view while the kit and the bicycle are chosen, on a phone and a
 *   tablet each way up, nothing scrolls sideways, and a control the keyboard
 *   reaches is never under it (WCAG 2.2 SC 2.4.11).
 * - It draws a rider, a choice and a turn each change what is drawn, and
 *   nothing is drawn while nothing changes, reduced motion or not.
 * - The renderer's chunk is asked for when it comes into view and not before,
 *   and leaving gives the one graphics context back.
 * - In a browser it asks for no file of the realistic world, on line or off.
 * - In an installed app, stood in for by the one global `support/capacitor.ts`
 *   reads, the realistic rider is drawn from the build's own files, and the
 *   standard one where those cannot be had. A page with no WebGL says so.
 *
 * ⚠️ **What this cannot see**: a real GPU, its memory, or how smooth a drag
 * is on a phone.
 */

import { expect, test, type Page } from '@playwright/test';

import { PRODUCT_ORIGIN } from '../playwright.config';
import { RIDER_PREVIEW_WORDS as WORDS } from '../src/views/settings/RiderPreview';

/** What the init script counts, on every context the page makes. */
interface Drawn {
  contexts: WebGL2RenderingContext[];
  calls: number;
}
declare global {
  interface Window {
    __oylDrawn?: Drawn;
  }
}

interface Device {
  /** An installed app, whose realistic files are inside it. */
  readonly app?: boolean;
  /** No WebGL at all. */
  readonly blind?: boolean;
}

async function open(page: Page, { app = false, blind = false }: Device = {}): Promise<void> {
  await page.addInitScript(
    ({ inApp, noGraphics }) => {
      if (inApp) {
        Object.assign(window, {
          Capacitor: { isNativePlatform: () => true },
          CapacitorCustomPlatform: { name: 'stand-in', plugins: {} },
        });
      }
      const drawn: Drawn = { contexts: [], calls: 0 };
      window.__oylDrawn = drawn;
      const canvases = HTMLCanvasElement.prototype as unknown as Record<
        'getContext',
        (...args: unknown[]) => unknown
      >;
      const real = canvases.getContext;
      canvases.getContext = function (this: unknown, ...args: unknown[]) {
        if (noGraphics && String(args[0]).startsWith('webgl')) return null;
        const context = real.apply(this, args);
        if (context instanceof WebGL2RenderingContext && !drawn.contexts.includes(context)) {
          drawn.contexts.push(context);
        }
        return context;
      };
      const prototype = WebGL2RenderingContext.prototype as unknown as Record<
        string,
        (...args: unknown[]) => unknown
      >;
      for (const name of [
        'drawArrays',
        'drawElements',
        'drawArraysInstanced',
        'drawElementsInstanced',
      ]) {
        const draw = prototype[name];
        if (draw === undefined) throw new Error(`no ${name}`);
        prototype[name] = function (this: unknown, ...args: unknown[]) {
          drawn.calls += 1;
          return draw.apply(this, args);
        };
      }
    },
    { inApp: app, noGraphics: blind },
  );
  await page.goto(`${PRODUCT_ORIGIN}/#/settings/selected/you`);
}

/** Brings the picture into view and waits until a rider is in it. */
async function picture(page: Page): Promise<void> {
  await page.locator('.oyl-rider-look').scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: WORDS.turnRight })).toBeVisible();
  await settled(page);
}

const calls = (page: Page): Promise<number> => page.evaluate(() => window.__oylDrawn?.calls ?? -1);

/** Two frames on, so that a draw a change asked for has happened. */
async function settled(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            done();
          });
        });
      }),
  );
}

/** The picture as a rider sees it, to be compared with another of itself. */
async function looks(page: Page): Promise<string> {
  await settled(page);
  return (await page.locator('.oyl-rider-look__stage > canvas').screenshot()).toString('base64');
}

const choose = async (page: Page, value: string): Promise<void> => {
  await page.locator(`label:has(input[value="${value}"])`).click();
  await expect(page.locator(`input[value="${value}"]`)).toBeChecked();
};

const SIZES = [
  { name: 'a phone, upright', width: 390, height: 844, beside: false },
  { name: 'a phone, sideways', width: 844, height: 390, beside: false },
  { name: 'a tablet, upright', width: 800, height: 1280, beside: true },
  { name: 'a tablet, sideways', width: 1280, height: 800, beside: true },
];

for (const { name, width, height, beside } of SIZES) {
  test(`stays in view while the kit and the bicycle are chosen, on ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await picture(page);
    // The turn buttons are under the picture, or leave the rider's head clear between them.
    const [canvas, left, right] = await Promise.all(
      [
        page.locator('.oyl-rider-look__stage > canvas'),
        page.getByRole('button', { name: WORDS.turnLeft }),
        page.getByRole('button', { name: WORDS.turnRight }),
      ].map((each) => each.boundingBox()),
    );
    if (!canvas || !left || !right) throw new Error('nothing is laid out');
    const headShare = 0.17 * canvas.height;
    const middle = canvas.x + canvas.width / 2;
    if (Math.min(left.y, right.y) < canvas.y + canvas.height) {
      expect(left.x + left.width).toBeLessThanOrEqual(middle - headShare);
      expect(right.x).toBeGreaterThanOrEqual(middle + headShare);
    }

    for (const value of ['purple', 'black-green']) {
      const label = page.locator(`label:has(input[value="${value}"])`);
      await label.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
      });
      await settled(page);
      const stage = await page.locator('.oyl-rider-look__stage').boundingBox();
      const choice = await label.boundingBox();
      if (stage === null || choice === null) throw new Error('nothing is laid out');
      expect(stage.y).toBeGreaterThanOrEqual(0);
      expect(stage.y + stage.height).toBeLessThanOrEqual(height);
      expect(stage.width).toBeGreaterThan(200);
      expect(stage.height).toBeGreaterThan(140);
      // Beside the choices or over them, and never on the one being made.
      if (beside) expect(stage.x + stage.width).toBeLessThanOrEqual(choice.x);
      else expect(stage.y + stage.height).toBeLessThanOrEqual(choice.y);
      await choose(page, value);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);

    // Back up through the choices with the keyboard: none is reached under the picture.
    for (let press = 0; press < 12; press += 1) {
      await page.keyboard.press('Shift+Tab');
      const under = await page.evaluate(() => {
        const at = document.activeElement;
        const stage = document.querySelector('.oyl-rider-look__picture');
        if (at === null || stage === null || !at.closest('.oyl-rider-look__choices')) return '';
        const one = (at.closest('label') ?? at).getBoundingClientRect();
        const other = stage.getBoundingClientRect();
        const covered =
          one.left < other.right &&
          one.right > other.left &&
          one.top >= other.top - 1 &&
          one.bottom <= other.bottom + 1;
        return covered ? at.outerHTML : '';
      });
      expect(under).toBe('');
    }
  });
}

test('draws a rider, draws each change once, and draws nothing while nothing changes', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  await picture(page);
  const first = await looks(page);
  const still = await calls(page);
  expect(still).toBeGreaterThan(0);
  await page.evaluate(async () => {
    for (let frame = 0; frame < 30; frame += 1) {
      await new Promise((next) => requestAnimationFrame(next));
    }
  });
  expect(await calls(page), 'thirty frames with nothing changed').toBe(still);
  expect(await looks(page)).toBe(first);

  await choose(page, 'purple');
  await expect.poll(() => calls(page)).toBeGreaterThan(still);
  await page.locator('.oyl-rider-look').scrollIntoViewIfNeeded();
  const purple = await looks(page);
  expect(purple).not.toBe(first);

  // By the keyboard, by a button and by a finger: each turns the rider.
  await page.getByRole('button', { name: WORDS.turnRight }).focus();
  await page.keyboard.press('Enter');
  const turned = await looks(page);
  expect(turned).not.toBe(purple);
  const box = await page.locator('.oyl-rider-look__stage').boundingBox();
  if (box === null) throw new Error('nothing is laid out');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height * 0.8);
  await page.mouse.up();
  await expect.poll(() => looks(page)).not.toBe(turned);
});

test('asks for the renderer once it is in view, and gives its one context back on leaving', async ({
  page,
}) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  const renderer = (): string[] => asked.filter((url) => /\/three-renderer-[^/]*\.js$/.test(url));
  await page.setViewportSize({ width: 390, height: 320 });
  await open(page);
  await expect(page.locator('.oyl-rider-look')).toBeAttached();
  await settled(page);
  expect(renderer()).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await picture(page);
  expect(renderer().length).toBeGreaterThan(0);
  const lost = (): Promise<boolean[]> =>
    page.evaluate(() => (window.__oylDrawn?.contexts ?? []).map((each) => each.isContextLost()));
  // The probe the app makes of the device, if it makes one, is not the picture's.
  expect((await lost()).filter((each) => !each)).toHaveLength(1);
  await page.evaluate(() => {
    location.hash = '#/settings/selected/maps';
  });
  await expect(page.locator('.oyl-rider-look')).toHaveCount(0);
  await expect.poll(async () => (await lost()).filter((each) => !each)).toEqual([]);
});

test('is the standard rider in a browser, asks for no file of the realistic one, and works off line', async ({
  page,
  context,
}) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(new URL(request.url()).pathname));
  await open(page);
  await picture(page);
  await expect(page.getByText(WORDS.inBrowser)).toBeVisible();
  await choose(page, 'black-green');
  await settled(page);
  expect(asked.filter((path) => path.startsWith('/realistic/'))).toEqual([]);

  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state ?? 'none'))
    .toBe('activated');
  await context.setOffline(true);
  await page.reload();
  await picture(page);
  expect(await calls(page)).toBeGreaterThan(0);
});

test.describe('in an installed app', () => {
  // The build's own files, and no worker between them and the page: an app has none.
  test.use({ serviceWorkers: 'block' });

  test('is the rider and bicycle of the realistic world, in the paint and body chosen', async ({
    page,
  }) => {
    const asked: string[] = [];
    page.on('request', (request) => asked.push(new URL(request.url()).pathname));
    await open(page, { app: true });
    await picture(page);
    await expect(page.locator('[data-oyl-rider-look="realistic"]')).toBeVisible();
    const usual = await looks(page);
    await choose(page, 'black-green');
    await expect(page.getByText('Road bike: Carbon black.')).toBeVisible();
    await expect.poll(() => looks(page)).not.toBe(usual);
    const black = await looks(page);
    await choose(page, 'female');
    await expect.poll(() => looks(page)).not.toBe(black);
    // The rider's own files and none of the world round them.
    const realistic = asked.filter((path) => path.startsWith('/realistic/'));
    expect(realistic.length).toBeGreaterThan(0);
    expect(
      realistic.filter((path) => !/^\/realistic\/(rider|aero_bike|basis\/)/.test(path)),
    ).toEqual([]);
  });

  test('is the standard rider, and says so, where the realistic files cannot be had', async ({
    page,
  }) => {
    await page.route('**/realistic/**', (route) => route.abort());
    await open(page, { app: true });
    await picture(page);
    await expect(page.getByText(WORDS.notLoaded)).toBeVisible();
    expect(await calls(page)).toBeGreaterThan(0);
  });
});

test('says there is no picture on a device that cannot draw one, and the choices still work', async ({
  page,
}) => {
  await open(page, { blind: true });
  await page.locator('.oyl-rider-look').scrollIntoViewIfNeeded();
  await expect(page.getByText(WORDS.none)).toBeVisible();
  await expect(page.locator('.oyl-rider-look canvas')).toHaveCount(0);
  await choose(page, 'purple');
});
