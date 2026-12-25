// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `composition:look` — #4645: what the person placing what stands beside a
 * built-in route works from.
 *
 *     pnpm --filter @onyourleft/web run composition:look -- central-park --out /tmp/look
 *       --at 0,407,814        metres along the route; or --every 100; 24 places all the way where neither
 *       --look clear          or overcast, rain, dusk; several, by commas
 *       --date 07-01          the day of the year the trees are drawn on; several, by commas
 *       --only after          or before; both where absent
 *     … -- central-park --cost            what each place costs to draw, before and after,
 *                                         with the largest group on the road
 *     … -- central-park --places x.csv    where a table of places is along the line (`places.ts`)
 *
 * The pictures and the costs are the shipped renderer's: it serves the
 * harness's files on a port of its own, opens Chromium on this machine's GPU,
 * and reads the route's map from the published archive. `look.ts` is the page.
 *
 * A path is absolute, or read from `apps/web`.
 *
 * ⚠️ On a person's own machine, never in a gate (ADR 0112 D-6.4).
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { chromium, type Page } from '@playwright/test';
import { createServer, type Plugin } from 'vite';

import { parsePresetFile } from '../../src/game/presets/preset-file';
import { presetCards } from '../../src/game/presets/presets';
import type { RideLook } from '../../src/game/ride-sky';
import type { Asked } from './look';
import { placesAlong } from './places';

const WEB = fileURLToPath(new URL('../..', import.meta.url));
const WIDTH = 1280;
const HEIGHT = 800;
/** How many places round a route are drawn where none is named. */
const PLACES = 24;
/** How many GPU readings a place's cost is taken from, each way. */
const ROUNDS = 16;
const PAGE = '/composition-look';

const USAGE = `usage: composition:look -- <preset> (--out <directory> | --cost | --places <table>)\n`;

const print = (line: string): void => void process.stdout.write(`${line}\n`);

/** Serves the one page, its script `look.ts`. */
function lookPage(): Plugin {
  return {
    name: 'oyl-composition-look',
    configureServer(server) {
      server.middlewares.use(PAGE, (_, response) => {
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>look</title>
          <style>body{margin:0}canvas{display:block;width:${String(WIDTH)}px;height:${String(HEIGHT)}px}</style>
          </head><body><canvas></canvas>
          <script type="module" src="/@fs${join(WEB, 'tools/composition/look.ts')}"></script></body></html>`;
        void server.transformIndexHtml(PAGE, html).then((page) => {
          response.setHeader('content-type', 'text/html');
          response.end(page);
        });
      });
    },
  };
}

/** A set of readings as its quartiles. */
function quartiles(readings: readonly number[]): string {
  const sorted = [...readings].sort((a, b) => a - b);
  return [0.25, 0.5, 0.75]
    .map((share) => (sorted[Math.floor(share * (sorted.length - 1))] ?? Number.NaN).toFixed(2))
    .join('/');
}

export async function main(args: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      at: { type: 'string' },
      every: { type: 'string' },
      look: { type: 'string', default: 'clear' },
      date: { type: 'string', default: '07-01' },
      only: { type: 'string' },
      cost: { type: 'boolean', default: false },
      places: { type: 'string' },
    },
  });
  const [preset] = positionals;
  if (preset === undefined) {
    process.stderr.write(USAGE);
    return 1;
  }
  if (values.places !== undefined) {
    const file = join(WEB, 'src/game/presets/data', `${preset}.json`);
    const [whole] = presetCards(parsePresetFile(JSON.parse(readFileSync(file, 'utf8')), preset));
    if (whole === undefined) throw new Error(`no built-in route is called ${preset}`);
    const { profile } = whole.route;
    for (const place of placesAlong(profile, readFileSync(resolve(values.places), 'utf8'))) {
      print(`${String(place.along)} m  ${place.name}, ${String(place.off)} m to the ${place.side}`);
    }
    return 0;
  }
  if (values.out === undefined && !values.cost) {
    process.stderr.write(USAGE);
    return 1;
  }
  const server = await createServer({
    root: join(WEB, 'browser'),
    configFile: join(WEB, 'vite.browser.config.ts'),
    logLevel: 'error',
    optimizeDeps: { entries: [join(WEB, 'tools/composition/look.ts')] },
    server: { port: 0, fs: { allow: [resolve(WEB, '../..')] } },
    plugins: [lookPage()],
  });
  await server.listen();
  const browser = await chromium.launch({
    // This machine's GPU; and the archive's own origin list does not name a local port.
    args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-web-security'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    const failed: Error[] = [];
    page.on('pageerror', (error) => failed.push(error));
    const [address = ''] = server.resolvedUrls?.local ?? [];
    await page.goto(`${address.replace(/\/$/, '')}${PAGE}?preset=${preset}`);
    while (!(await page.evaluate(() => window.oylLook !== undefined))) {
      if (failed[0] !== undefined) throw failed[0];
      await page.waitForTimeout(250);
    }
    const length = await page.evaluate(() => window.oylLook?.length ?? 0);
    const every = values.every === undefined ? length / PLACES : Number(values.every);
    const places =
      values.at === undefined
        ? Array.from({ length: Math.ceil(length / every) }, (_, at) => Math.round(at * every))
        : values.at.split(',').map(Number);
    if (values.cost) {
      for (const at of places) await printCost(page, at);
      return 0;
    }
    const out = resolve(values.out ?? '');
    mkdirSync(out, { recursive: true });
    for (const date of values.date.split(',')) {
      const [month = 7, day = 1] = date.split('-').map(Number);
      for (const look of values.look.split(',') as RideLook[]) {
        for (const at of places) {
          for (const composed of [false, true]) {
            const name = composed ? 'after' : 'before';
            if (values.only !== undefined && values.only !== name) continue;
            const asked: Asked = { at, composed, look, date: [month, day] };
            const url = await page.evaluate((each) => window.oylLook?.show(each), asked);
            const file = `${String(at).padStart(5, '0')}-${date}-${look}-${name}.png`;
            writeFileSync(join(out, file), Buffer.from(url?.split(',')[1] ?? '', 'base64'));
            print(file);
          }
        }
      }
    }
    return 0;
  } finally {
    await browser.close();
    await server.close();
  }
}

async function printCost(page: Page, at: number): Promise<void> {
  const asked: Asked = { at, composed: true, look: 'clear', date: [7, 1], group: true };
  const cost = await page.evaluate(([each, rounds]) => window.oylLook?.cost(each, rounds), [
    asked,
    ROUNDS,
  ] as const);
  if (cost === undefined) return;
  print(
    `${String(at)} m: calls ${cost.calls.join(' → ')}, triangles ${cost.triangles.join(' → ')}, ` +
      `scenery ${cost.items.join(' → ')}, GPU ms ${cost.gpu.map(quartiles).join(' → ')}`,
  );
}
