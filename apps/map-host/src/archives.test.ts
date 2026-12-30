// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The list of what the map host answers for, against the apps that ask — #5060.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { servedObject } from './archives.ts';

const HOST = 'https://tiles.openzigs.com';
const WEB_SOURCE = join(import.meta.dirname, '..', '..', 'web', 'src');

/** Every address on the map host that a string in the app's shipped source spells out. */
function addressesInTheApp(): string[] {
  const found = new Set<string>();
  for (const name of readdirSync(WEB_SOURCE, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(name) || /\.test\.tsx?$|testing/.test(name)) continue;
    const source = readFileSync(join(WEB_SOURCE, name), 'utf8');
    for (const [, address] of source.matchAll(
      /['"](https:\/\/tiles\.openzigs\.com\/[^'"]+)['"]/g,
    )) {
      found.add(address as string);
    }
  }
  return [...found].sort();
}

/**
 * What the released apps have baked in: `git grep` for the host in
 * `apps/web/src` at each tag, 2026-12-29. ⚠️ Never edited: an installed app
 * does not change what it asks for.
 */
const INSTALLED: Readonly<Record<string, readonly string[]>> = {
  'v0.9.0': [
    `${HOST}/basemap-us-oyl-20261031.pmtiles`,
    `${HOST}/terrain-us-mapterhorn-20260911.pmtiles`,
  ],
  'v0.10.0': [
    `${HOST}/basemap-us-oyl-20261031.pmtiles`,
    `${HOST}/routing/oyl-bicycle-8ccb914d362b/manifest.json`,
    `${HOST}/terrain-us-mapterhorn-20260911.pmtiles`,
  ],
};

const answered = (address: string): boolean =>
  servedObject(new URL(address).pathname) !== undefined;

describe('every address an app has is answered', () => {
  it('answers what the app in this repository names', () => {
    const addresses = addressesInTheApp();
    // The basemap, the terrain and the routing graph: fewer means the scan broke.
    expect(addresses.length).toBeGreaterThanOrEqual(3);
    expect(addresses.filter((address) => !answered(address))).toStrictEqual([]);
  });

  it.each(Object.keys(INSTALLED))('answers what %s was released with', (tag) => {
    expect((INSTALLED[tag] ?? []).filter((address) => !answered(address))).toStrictEqual([]);
  });

  it('answers every file of a routing release: the engine’s, and the offer the ODbL asks for', () => {
    for (const file of [
      'manifest.json',
      'config.json',
      'NOTICE.txt',
      'graph.tar',
      'tiles/0/002/906.gph',
      'tiles/2/000/739/137.gph',
    ]) {
      expect(servedObject(`/routing/oyl-bicycle-8ccb914d362b/${file}`), file).toStrictEqual({
        key: `routing/oyl-bicycle-8ccb914d362b/${file}`,
        whole: true,
      });
    }
  });

  it('never lets an archive be asked for whole', () => {
    expect(servedObject('/basemap-us-oyl-20261031.pmtiles')?.whole).toBe(false);
    expect(servedObject('/terrain-us-mapterhorn-20260911.pmtiles')?.whole).toBe(false);
  });
});

describe('and nothing else is', () => {
  it.each([
    '/',
    '',
    '//basemap-us-oyl-20261031.pmtiles',
    '/basemap-us-oyl-20261031.pmtiles/',
    '/BASEMAP-us-oyl-20261031.pmtiles',
    '/basemap-us-oyl-20261031%2Epmtiles',
    '/another.pmtiles',
    '/routing/',
    '/routing/oyl-bicycle-8ccb914d362b',
    '/routing/oyl-bicycle-8ccb914d362b/',
    '/routing/oyl-bicycle-8ccb914d362b/other.json',
    '/routing/oyl-bicycle-8ccb914d362b/tiles/3/000/739/137.gph',
    '/routing/oyl-bicycle-8ccb914d362b/tiles/2/000/739/137.gph.bak',
    '/routing/oyl-bicycle-8ccb914d362b/tiles/2/..%2F..%2Fsecret',
    '/routing/another-release/manifest.json',
  ])('%s', (path) => {
    expect(servedObject(path)).toBeUndefined();
  });
});
