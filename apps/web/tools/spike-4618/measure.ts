// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike #4618 only, never merged: the Mac's numbers for spike 0050, which
 * prove the page and decide nothing about the tablet.
 *
 * ```sh
 * node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/measure.ts load <out.jsonl>
 * node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/measure.ts fps <out.jsonl> [s0 s6 …]
 * node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/measure.ts clip <dir>
 * ```
 *
 * - `load`: the time to the first realistic frame, five cold loads each (a new
 *   browser context a load) of the before, the after with its light read from
 *   the files a bake wrote (`after-file` the PNG, `after-small` the WebP of
 *   `shrink-light.sh`), and the after baking its light in the page.
 * - `fps`: frames a second on the moving ride with the frame-rate limit off,
 *   60 s after the page's 3 s warm-up, three runs a configuration.
 * - `clip`: 25 s of the moving ride from the stretch's start, before and after.
 */

import { appendFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

import { chromium, type Browser } from '@playwright/test';
import { preview } from 'vite';

const PORT = 4419;
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
const BASE = '/realistic.html?town=central-park&ladder=0&panel=0&date=2026-06-21';
const ALL = 'light,air,surfaces,planting,models,rest';
const STEPS: Readonly<Record<string, string>> = {
  s0: '',
  s1: '&spike=light',
  s2: '&spike=light,air',
  s3: '&spike=light,air,surfaces',
  s4: '&spike=light,air,surfaces,planting',
  s5: '&spike=light,air,surfaces,planting,models',
  s6: `&spike=${ALL}`,
};
const GPU = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'];

interface Published {
  result?: { frameMs: { p50: number; p90: number; p99: number; count: number }; stalls: number };
  firstFrameMs?: number;
}

async function publishedOf(browser: Browser, query: string, video?: string): Promise<Published> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    ...(video === undefined
      ? {}
      : { recordVideo: { dir: video, size: { width: 1280, height: 800 } } }),
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    console.error(`measure: ${error.message}`);
  });
  await page.goto(`${ORIGIN}${BASE}${query}`);
  await page.waitForFunction(
    () =>
      (window as unknown as { __oylRealistic?: Published }).__oylRealistic?.result !== undefined,
    undefined,
    { timeout: 300_000 },
  );
  const published = await page.evaluate(
    () => (window as unknown as { __oylRealistic: Published }).__oylRealistic,
  );
  const recorded = page.video();
  await context.close();
  if (video !== undefined && recorded !== null) {
    renameSync(await recorded.path(), join(video, 'clip.webm'));
  }
  return { result: published.result, firstFrameMs: published.firstFrameMs };
}

const [mode, out, ...rest] = process.argv.slice(2);
if (mode === undefined || out === undefined) throw new Error('measure: load|fps|clip <out>');
const server = await preview({
  configFile: 'vite.browser.config.ts',
  preview: { host: '127.0.0.1', port: PORT, strictPort: true },
});
try {
  if (mode === 'load') {
    const browser = await chromium.launch({ headless: true, args: GPU });
    const each: readonly (readonly [string, string])[] = [
      ['before', '&seconds=1&at=100'],
      ['after-file', `&seconds=1&at=100&spike=${ALL}&spikelight=file`],
      ['after-small', `&seconds=1&at=100&spike=${ALL}&spikelight=small`],
      ['after-bake', `&seconds=1&at=100&spike=${ALL}`],
    ];
    for (let run = 1; run <= 5; run += 1) {
      for (const [label, query] of each) {
        const published = await publishedOf(browser, query);
        appendFileSync(
          out,
          `${JSON.stringify({ label, run, firstFrameMs: published.firstFrameMs })}\n`,
        );
      }
    }
    await browser.close();
  } else if (mode === 'fps') {
    const steps = rest.length > 0 ? rest : Object.keys(STEPS);
    for (let run = 1; run <= 3; run += 1) {
      for (const step of steps) {
        const browser = await chromium.launch({
          headless: true,
          args: [...GPU, '--disable-frame-rate-limit', '--disable-gpu-vsync'],
        });
        // The light read from the files, as a shipped build would: a bake in the page
        // holds its two textures at four bytes a texel and is not what would ship.
        const light = step === 's0' ? '' : '&spikelight=small';
        const published = await publishedOf(browser, `&seconds=60${STEPS[step] ?? ''}${light}`);
        await browser.close();
        const frames = published.result?.frameMs;
        appendFileSync(
          out,
          `${JSON.stringify({ step, run, fps: frames === undefined ? undefined : frames.count / 60, frameMs: frames, stalls: published.result?.stalls })}\n`,
        );
      }
    }
  } else if (mode === 'clip') {
    const browser = await chromium.launch({ headless: true, args: GPU });
    for (const [label, query] of [
      ['before', ''],
      ['after', `&spike=${ALL}&spikelight=small`],
    ] as const) {
      const directory = join(out, `clip-${label}`);
      mkdirSync(directory, { recursive: true });
      await publishedOf(browser, `&seconds=25${query}`, directory);
    }
    await browser.close();
  } else {
    throw new Error(`measure: no mode ${mode}`);
  }
} finally {
  server.httpServer.close();
}
process.exit(0);
