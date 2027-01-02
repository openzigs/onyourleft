// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the two specs of the rider's picture in Settings → You both read: the
 * page opened with its graphics calls counted, a choice made, and the sizes.
 * Two files since #5305 (docs/agents/ci.md §4c §"Seven browser shards —
 * #5305"): `rider-preview.browser.spec.ts` is the picture once it is there,
 * `rider-preview-loading.browser.spec.ts` the page while it is on its way.
 */

import { expect, type Page } from '@playwright/test';

import { PRODUCT_ORIGIN } from '../playwright.config';
import { REALISTIC_WORLD_STORAGE_KEY } from '../src/game/world-preference';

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
  /** The realistic world turned off in Settings. */
  readonly plain?: boolean;
}

export async function open(
  page: Page,
  { app = false, blind = false, plain = false }: Device = {},
): Promise<void> {
  await page.addInitScript(
    ({ inApp, noGraphics, off }) => {
      if (off !== undefined) localStorage.setItem(off, 'off');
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
    {
      inApp: app,
      noGraphics: blind,
      off: plain ? REALISTIC_WORLD_STORAGE_KEY : undefined,
    },
  );
  await page.goto(`${PRODUCT_ORIGIN}/#/settings/selected/you`);
}

/** Two frames on, so that a draw a change asked for has happened. */
export async function settled(page: Page): Promise<void> {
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

export const choose = async (page: Page, value: string): Promise<void> => {
  await page.locator(`label:has(input[value="${value}"])`).click();
  await expect(page.locator(`input[value="${value}"]`)).toBeChecked();
};

export const SIZES = [
  { name: 'a phone, upright', width: 390, height: 844, beside: false },
  { name: 'a phone, sideways', width: 844, height: 390, beside: false },
  { name: 'a tablet, upright', width: 800, height: 1280, beside: true },
  { name: 'a tablet, sideways', width: 1280, height: 800, beside: true },
];

/** Sideways, upright, small and large: each at the browser's text size, half as large again, and twice. */
export const ROOMS: readonly {
  readonly width: number;
  readonly height: number;
  /** Whether the picture stays in view at 100, 150 and 200 % text. */
  readonly stays: readonly [boolean, boolean, boolean];
}[] = [
  { width: 320, height: 568, stays: [true, false, false] },
  { width: 360, height: 640, stays: [true, false, false] },
  { width: 390, height: 844, stays: [true, false, false] },
  { width: 844, height: 390, stays: [true, false, false] },
  { width: 800, height: 1280, stays: [true, true, true] },
  { width: 1280, height: 800, stays: [true, false, false] },
];
