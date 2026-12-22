// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike #4618 only, never merged: stills of `realistic.html?town=central-park`
 * from fixed ride-camera views, in the pinned Chromium on this machine's GPU.
 *
 * ```sh
 * node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/capture.ts --out <dir> [--label before] [--query '&spike=…'] [--views road,bend] [--dev]
 * ```
 *
 * The page is the BUILT harness (`vite build --config vite.browser.config.ts`)
 * served by Vite's own preview server inside this process, or with `--dev`
 * Vite's dev server, for a quick look. Every view is a held frame (`at=`), at
 * 1280 × 800, the tablet's CSS size.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { chromium } from '@playwright/test';
import { createServer, preview } from 'vite';

import { VIEWS } from '../../browser/spike-4618/views';

const args = process.argv.slice(2);
const value = (flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
};
const out = value('--out');
if (out === undefined) throw new Error('capture: --out <dir> is required');
const label = value('--label') ?? 'before';
const extra = value('--query') ?? '';
const only = value('--views')?.split(',');
const route = value('--route') ?? 'central-park';
// Another route has no named views: `--at 100,700` holds the frame at those metres.
const views =
  value('--at') === undefined
    ? VIEWS
    : (value('--at') ?? '').split(',').map((at) => ({ id: `m${at}`, at: Number(at) }));
const PORT = 4418;

const server = args.includes('--dev')
  ? await (
      await createServer({
        configFile: 'vite.browser.config.ts',
        server: { host: '127.0.0.1', port: PORT, strictPort: true },
      })
    ).listen()
  : await preview({
      configFile: 'vite.browser.config.ts',
      preview: { host: '127.0.0.1', port: PORT, strictPort: true },
    });
const origin = `http://127.0.0.1:${String(PORT)}`;
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox'],
});
mkdirSync(out, { recursive: true });
const readings: Record<string, unknown> = {};
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
  });
  for (const view of views) {
    if (only !== undefined && !only.includes(view.id)) continue;
    const page = await context.newPage();
    page.on('pageerror', (error) => {
      console.error(`capture: ${view.id}: ${error.message}`);
    });
    await page.goto(
      `${origin}/realistic.html?town=central-park&ladder=0&panel=0&seconds=2&date=2026-06-21&at=${String(view.at)}&spikeroute=${route}${extra}`,
    );
    await page.waitForFunction(
      () =>
        (window as unknown as { __oylRealistic?: { result?: unknown } }).__oylRealistic?.result !==
        undefined,
      undefined,
      { timeout: 300_000 },
    );
    const published = await page.evaluate(() => {
      const state = (window as unknown as { __oylRealistic: Record<string, unknown> })
        .__oylRealistic;
      const canvas = document.querySelector('canvas');
      const gl = canvas?.getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      const spike = (
        window as unknown as { __oylSpike?: { reading: () => unknown } }
      ).__oylSpike?.reading();
      return {
        spike,
        result: state['result'],
        textures: state['textures'],
        firstFrameMs: state['firstFrameMs'],
        notice: state['notice'],
        gpu: info == null ? undefined : (gl?.getParameter(info.UNMASKED_RENDERER_WEBGL) as string),
      };
    });
    readings[view.id] = published;
    if (args.includes('--dump-light')) {
      const files = await page.evaluate(() =>
        (
          window as unknown as {
            __oylSpike?: {
              lightFiles: () => { sun: string; sky: string; frames: string } | undefined;
            };
          }
        ).__oylSpike?.lightFiles(),
      );
      if (files === undefined) throw new Error('capture: the page baked no light to dump');
      const png = (url: string): Buffer =>
        Buffer.from(url.replace(/^data:image\/png;base64,/, ''), 'base64');
      writeFileSync(`public/spike-4618/${route}.light-sun.png`, png(files.sun));
      writeFileSync(`public/spike-4618/${route}.light-sky.png`, png(files.sky));
      writeFileSync(
        `public/spike-4618/${route}.light.json`,
        JSON.stringify({
          ...(JSON.parse(files.frames) as object),
          sunFile: `${route}.light-sun.png`,
          skyFile: `${route}.light-sky.png`,
        }),
      );
      console.log(`capture: wrote public/spike-4618/${route}.light-{sun,sky}.png and .light.json`);
    }
    await page.screenshot({ path: join(out, `${label}-${view.id}.png`) });
    console.log(`capture: ${label}-${view.id}.png`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(join(out, `${label}-readings.json`), `${JSON.stringify(readings, null, 1)}\n`);
