// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike #4618 only, never merged: bake the Central Park preset's map data from
 * the published archive, as `demo:bake` bakes a demo route's, so that
 * `browser/realistic.html?town=central-park` can ride the built-in route's own
 * line with the map data a rider's device would read for it.
 *
 * ```sh
 * node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/bake-map.ts [route id]
 * ```
 *
 * The output, `public/spike-4618/`, is gitignored: it is an extract of
 * OpenStreetMap (ODbL), rebuilt from the archive on demand and never committed.
 * The bundle's own `route.licence` field says CC0-1.0, which is `demo:bake`'s
 * constant for an owner's GPX and is NOT true of this line (ODbL, ADR 0112
 * D-6); a real pipeline would carry the preset's own licence block.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PUBLISHED_BASEMAP_URL } from '../../src/map/basemap';
import { archiveSource, corridorArchiveFrom } from '../../src/world-data/corridor-source';
import { bakeRoute, strippedGpx, writeBakedRoute } from '../demo/bake-route';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(WEB, 'public', 'spike-4618');

// This file is not named `bake-route.ts`: `tools/demo/bake-route.ts` takes a process
// whose script has that name for its own command line and reads the arguments itself.
const route = process.argv[2] ?? 'central-park';
if (!/^[a-z0-9-]+$/.test(route)) throw new Error('bake-map: name a built-in route by its id');
const preset = JSON.parse(
  readFileSync(join(WEB, 'src', 'game', 'presets', 'data', `${route}.json`), 'utf8'),
) as { loop: boolean; points: readonly (readonly [number, number, number])[] };

const baked = await bakeRoute({
  routeId: route,
  gpx: strippedGpx(preset.points),
  archive: corridorArchiveFrom(archiveSource(PUBLISHED_BASEMAP_URL)),
  archiveUrl: PUBLISHED_BASEMAP_URL,
  log: (line) => {
    console.log(line);
  },
});
mkdirSync(OUT, { recursive: true });
const file = writeBakedRoute(OUT, baked);
writeFileSync(join(OUT, `${route}.bin`), baked.bytes);
writeFileSync(join(OUT, `${route}.route.json`), `${JSON.stringify({ loop: preset.loop })}\n`);
console.log(
  `spike-4618: wrote ${file} — ${String(baked.entry.bytes)} bytes gzipped, ` +
    `${String(baked.entry.jsonBytes)} as JSON, ${String(baked.entry.tiles.covered)} of ` +
    `${String(baked.entry.tiles.planned)} tiles`,
);
