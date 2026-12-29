// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #5059: the decisions the browser copy's build makes. What it writes is read
 * in a browser, under its own headers, by `browser/web-app.browser.spec.ts`.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { contrastRatio } from '../../src/design/contrast';

import {
  FILE_SIZE_LIMIT,
  filesUnder,
  namedByContents,
  NOT_FOUND_PAGE,
  outputFindings,
  setDigest,
  webApp,
  WEB_APP_MODE,
} from './web-app-build';

const scratch = mkdtempSync(join(tmpdir(), 'oyl-web-app-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function output(names: readonly string[]): string {
  const directory = mkdtempSync(join(scratch, 'output-'));
  for (const name of names) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), '');
  }
  return directory;
}

describe('the digest a set of files is served under — #5059', () => {
  const files = new Map([
    ['a', 'one'],
    ['b', 'two'],
  ]);

  it('changes with a name, with bytes and with a file more, and not with the order', () => {
    const digest = setDigest(files);
    expect(digest).toMatch(/^[0-9a-f]{12}$/);
    expect(setDigest(new Map([...files].reverse()))).toBe(digest);
    expect(setDigest(new Map([...files, ['a', 'other']]))).not.toBe(digest);
    expect(setDigest(new Map([...files, ['c', '']]))).not.toBe(digest);
    // A file renamed, in the same place in the order.
    expect(
      setDigest(
        new Map([
          ['a', 'one'],
          ['z', 'two'],
        ]),
      ),
    ).not.toBe(digest);
  });
});

describe('which files are named by their contents — #5059', () => {
  it('is a chunk, a stored light and a set the build moved, and not a file that keeps its name', () => {
    for (const name of [
      'assets/ride-B1zR_-9x.js',
      'routing/worker-To9feTFv.js',
      'pose/pose-worker-PH_r0487.js',
      'light/central-park/0_-1.63219d304557.light',
      'realistic/03faa0a37f54/basis/basis_transcoder.js',
      'pose/d2dac994139f/pose_landmarker_lite.task',
    ]) {
      expect(namedByContents(name), name).toBe(true);
    }
    for (const name of [
      'index.html',
      'sw.js',
      'manifest.webmanifest',
      'pose/third-party.txt',
      'routing/third-party.txt',
      'realistic/basis/basis_transcoder.js',
      'glyphs/Roboto-Regular/0-255.pbf',
      'licences/Apache-2.0.txt',
    ]) {
      expect(namedByContents(name), name).toBe(false);
    }
  });
});

describe('what the host would refuse — #5059', () => {
  it('names a file over the size it takes, and one kept for a day under a lasting name', () => {
    const directory = output(['index.html', 'assets/a-12345678.js', 'assets/plain.js', 'big.wasm']);
    expect(filesUnder(directory)).toHaveLength(4);
    expect(outputFindings(directory, () => 1)).toEqual([
      expect.stringMatching(/^assets\/plain\.js would be kept for a day/),
    ]);
    // A stored light under a lasting name would hide its next one for a day; its licence may.
    const light = output([
      'light/a/0_0.0123456789ab.light',
      'light/a/0_1.light',
      'light/a/LICENCE.txt',
    ]);
    expect(outputFindings(light, () => 1)).toEqual([
      expect.stringMatching(/^light\/a\/0_1\.light would be kept for a day/),
    ]);
    expect(
      outputFindings(directory, (path) => (path.endsWith('.wasm') ? FILE_SIZE_LIMIT + 1 : 1)),
    ).toContain("big.wasm is over the host's 25 MiB for one file");
  });
});

describe('the not-found page — #5059', () => {
  const theme = readFileSync(
    join(import.meta.dirname, '..', '..', 'src', 'design', 'theme.css'),
    'utf8',
  );
  const dark = theme.slice(theme.indexOf(":root[data-theme='dark'] {"));
  /** A colour of the app's dark palette. */
  const token = (name: string): string =>
    new RegExp(`--oyl-color-${name}: (#[0-9a-f]{6});`).exec(dark)?.[1] ?? `no ${name}`;
  /** A colour the page's own style gives. */
  const used = (selector: string, property: string): string =>
    new RegExp(`\\n\\s*${selector} \\{[^}]*\\b${property}:[^;]*?(#[0-9a-f]{6})`).exec(
      NOT_FOUND_PAGE,
    )?.[1] ?? `${selector} has no ${property}`;

  it('is in the app’s dark colours, and each can be read on its ground', () => {
    const ground = used('body', 'background');
    expect(ground).toBe(token('canvas'));
    for (const [selector, property, name, least] of [
      ['body', 'color', 'ink', 4.5],
      ['a', 'color', 'link', 4.5],
      ['a:visited', 'color', 'link-visited', 4.5],
      ['a:focus-visible', 'outline', 'focus', 3],
    ] as const) {
      const colour = used(selector, property);
      expect(colour, selector).toBe(token(name));
      expect(contrastRatio(colour, ground), selector).toBeGreaterThanOrEqual(least);
    }
  });

  it('runs nothing and asks for nothing, and says what it said', () => {
    expect(NOT_FOUND_PAGE).not.toMatch(/<script|<img|@import|url\(|\ssrc=/);
    // The one address it names that is not the link: an icon, so that none is asked for.
    expect([...NOT_FOUND_PAGE.matchAll(/href="([^"]*)"/g)].map((match) => match[1])).toEqual([
      'data:,',
      '/',
    ]);
    const body = NOT_FOUND_PAGE.slice(NOT_FOUND_PAGE.indexOf('<body>'));
    expect(
      body
        .replace(/<[^>]*>/g, ' ')
        .trim()
        .split(/\s{2,}/),
    ).toEqual(['Page not found', 'Open On Your Left']);
  });
});

describe('the plugin — #5059', () => {
  const configOf = (mode: string): unknown => {
    const { config } = webApp({
      root: join(import.meta.dirname, '..', '..'),
      outDirectory: '/elsewhere',
      sizeOf: () => 0,
    });
    if (typeof config !== 'function') throw new Error('the plugin has no config hook');
    return config.call({} as never, {}, { mode, command: 'build' });
  };

  it('says which copy this is and where its sets are, in its own mode only', () => {
    expect(configOf('production')).toBeUndefined();
    expect(configOf('capture')).toBeUndefined();
    expect(configOf(WEB_APP_MODE)).toEqual({
      build: { outDir: '/elsewhere' },
      define: {
        'import.meta.env.VITE_OYL_RELEASE_CHANNEL': '"web"',
        'import.meta.env.VITE_OYL_REALISTIC_DIRECTORY': expect.stringMatching(
          /^"realistic\/[0-9a-f]{12}\/"$/,
        ) as string,
        'import.meta.env.VITE_OYL_POSE_DIRECTORY': expect.stringMatching(
          /^"pose\/[0-9a-f]{12}\/"$/,
        ) as string,
      },
    });
  });
});
