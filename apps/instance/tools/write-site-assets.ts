// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync, writeFileSync } from 'node:fs';

import { buildSiteAssets, siteAssetsText } from '../src/site/assets.ts';

/**
 * Write `src/site/built.json` from the app's own files (#5114): the only way
 * that file is meant to change. `src/site/site.test.ts` fails when the
 * committed file is not what this writes.
 */
const root = new URL('../../../', import.meta.url);
const target = new URL('../src/site/built.json', import.meta.url);
const built = buildSiteAssets((source) => readFileSync(new URL(source, root), 'base64'));
writeFileSync(target, siteAssetsText(built));
process.stdout.write(`wrote ${target.pathname}\n`);
