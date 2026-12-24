// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The side camera's pose model in the pinned Chromium — #530. Read
 * `pose-harness.ts`' header first: what it proves, and the three things it
 * does not.
 */

import { expect, test, type Browser } from '@playwright/test';

import { HARNESS_ORIGIN } from '../playwright.config';

import type { PoseMeasurement } from './pose-harness';

let measurement: PoseMeasurement;
/** Every URL the page and its workers asked for, in order. */
let requested: readonly string[] = [];
const origin = HARNESS_ORIGIN;

/** Where MediaPipe posts its usage log, as 1.5.0's `vision_bundle.mjs` spells it. */
const USAGE_LOG = 'https://odml.pa.googleapis.com/v1/log';

/**
 * Put in front of the worker's script for the control: the worker keeps the
 * engine's own `fetch` whatever is assigned over it, so `camera/pose-fence.ts`
 * runs and fences nothing.
 */
const FENCE_TAKEN_OUT = `{ const open = self.fetch.bind(self);
Object.defineProperty(self, 'fetch', { get: () => open, set: () => {}, configurable: true }); }
`;

interface Run {
  readonly measurement: PoseMeasurement;
  /** Everything the page and its workers asked for, in order. */
  readonly requests: readonly { readonly method: string; readonly url: string }[];
  /** How many worker scripts the fence was taken out of. */
  readonly unfenced: number;
}

/** Load the harness once and wait for what it publishes. */
async function run(browser: Browser, fence: 'fenced' | 'fence taken out'): Promise<Run> {
  const requests: { method: string; url: string }[] = [];
  let unfenced = 0;
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('request', (request) => {
    requests.push({ method: request.method(), url: request.url() });
  });
  // Nothing leaves the machine even if the fence has gone: a request off this
  // origin is recorded above and then refused here, so a regression is a red
  // assertion rather than a log posted to a third party from CI.
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      await route.abort();
    } else if (fence === 'fence taken out' && /\/pose-worker-[^/]*\.js$/.test(url.pathname)) {
      const response = await route.fetch();
      unfenced += 1;
      await route.fulfill({ response, body: FENCE_TAKEN_OUT + (await response.text()) });
    } else {
      await route.continue();
    }
  });
  const response = await page.goto('/pose.html');
  expect(
    response?.status(),
    'pose.html did not load — is it named in vite.browser.config.ts build.rollupOptions.input?',
  ).toBe(200);
  await page.waitForFunction(() => window.__oylPose !== undefined, undefined, {
    timeout: 90_000,
  });
  const published = await page.evaluate(() => window.__oylPose);
  if (published === undefined) {
    throw new Error('the pose harness published nothing');
  }
  await context.close();
  return { measurement: published, requests, unfenced };
}

test.beforeAll(async ({ browser }) => {
  const fenced = await run(browser, 'fenced');
  measurement = fenced.measurement;
  requested = fenced.requests.map((request) => request.url);
});

test.describe('the pose model, in a real engine', () => {
  test('looks at the pictures with nothing reported wrong on the way', () => {
    expect(measurement.errors).toEqual([]);
    const paced = [...measurement.pacedMilliseconds].sort((a, b) => a - b);
    // Printed, not bounded: this runner is not the tablet (spike 0010 §5 is).
    console.log(
      `pose model: first picture ${String(Math.round(measurement.firstMilliseconds ?? -1))} ms ` +
        `(loading included), then p50 ${String(Math.round(paced[5] ?? -1))} ms over ten`,
    );
  });

  test('finds the rider in a photograph of one, side-on, with the near side’s landmarks', () => {
    const rider = measurement.rider;
    expect(rider?.kind).toBe('pose');
    if (rider?.kind !== 'pose') {
      return;
    }
    // The hip, knee and ankle are what a sagittal leg is made of; a pose
    // without them is not one the report could use.
    const names = rider.pose.landmarks.map((mark) => mark.name);
    expect(names).toEqual(expect.arrayContaining(['hip', 'knee', 'ankle']));
    for (const mark of rider.pose.landmarks) {
      expect(mark.x).toBeGreaterThanOrEqual(0);
      expect(mark.x).toBeLessThanOrEqual(1);
      expect(mark.visibility).toBeGreaterThanOrEqual(0.5);
    }
    // The photograph is 500 × 314.
    expect(rider.pose.aspect).toBeCloseTo(500 / 314, 2);
  });

  // #1061, from #1123's review: the worker's `show` branch in a real engine. A picture closed
  // before it was posted throws `DataCloneError` and no reply goes; this would read `unavailable`.
  test('hands back the very picture it looked at when asked to show it', () => {
    expect(measurement.shown).toEqual({
      outcome: 'pose',
      bitmap: true,
      width: 500,
      height: 314,
    });
  });

  test('finds nobody in a blank picture — the control for the one above', () => {
    expect(measurement.blank).toEqual({ kind: 'no-rider', cause: 'said-nobody' });
  });

  test('answers unreadable for bytes that are not a picture, and goes on working', () => {
    expect(measurement.noise).toEqual({ kind: 'unreadable' });
  });

  test('loads the model and its runtime from this origin, and reaches no other — even when MediaPipe flushes its usage log', () => {
    expect(measurement.closed).toBe(true);
    // The control: the worker's own requests ARE visible here, so an empty
    // list of strangers is not an empty list of requests.
    expect(requested.some((url) => url.endsWith('/pose/pose_landmarker_lite.task'))).toBe(true);
    expect(requested.some((url) => url.endsWith('/pose/vision_wasm_module_internal.wasm'))).toBe(
      true,
    );
    const elsewhere = requested.filter((url) => new URL(url).origin !== origin);
    expect(elsewhere).toEqual([]);
  });

  // #4612. Without this, "no stranger was asked" would also be what a library
  // that had stopped logging, or a request this page cannot see, looks like.
  test('control: with the fence taken out, the same run posts MediaPipe’s usage log — so it is the fence that stops it', async ({
    browser,
  }) => {
    const open = await run(browser, 'fence taken out');
    // The estimator's worker and the one the harness closes by hand.
    expect(open.unfenced).toBe(2);
    expect(open.measurement.rider?.kind).toBe('pose');
    const elsewhere = open.requests.filter(({ url }) => new URL(url).origin !== origin);
    expect(elsewhere).toContainEqual({ method: 'POST', url: USAGE_LOG });
    // The one address, so the fence's claim is about everything it sends.
    expect([...new Set(elsewhere.map(({ url }) => url))]).toEqual([USAGE_LOG]);
  });
});
