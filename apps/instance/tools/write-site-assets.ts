// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  buildSiteAssets,
  LOGO_ENCODER,
  logoRecord,
  SITE_ASSET_SOURCES,
  siteAssetsText,
} from '../src/site/assets.ts';

/**
 * Write `src/site/built.json` from the app's own files (#5114): the only way
 * that file is meant to change. `src/site/site.test.ts` fails when the
 * committed file is not made from the files as they are.
 *
 * It needs libwebp's `cwebp` on the `PATH`, at the version `LOGO_ENCODER`
 * names. It installs and fetches nothing.
 */
const root = new URL('../../../', import.meta.url);
const target = new URL('../src/site/built.json', import.meta.url);

const version = execFileSync('cwebp', ['-version'], { encoding: 'utf8' }).split('\n')[0]?.trim();
if (version !== LOGO_ENCODER.version) {
  throw new Error(`cwebp is ${String(version)}, and built.json is made by ${LOGO_ENCODER.version}`);
}
const source = new URL(SITE_ASSET_SOURCES.logo, root);
const logo = execFileSync(
  'cwebp',
  ['-quiet', ...LOGO_ENCODER.options, fileURLToPath(source), '-o', '-'],
  { maxBuffer: 16 * 1024 * 1024 },
);
const sourceSha256 = createHash('sha256').update(readFileSync(source)).digest('hex');

const built = buildSiteAssets((path) => readFileSync(new URL(path, root), 'base64'), {
  logo: logo.toString('base64'),
  logoMade: logoRecord(sourceSha256),
});
writeFileSync(target, siteAssetsText(built));
process.stdout.write(`wrote ${target.pathname}: the logo is ${String(logo.length)} bytes\n`);
