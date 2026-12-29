// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **No screen saves a file by itself** — #5068.
 *
 * A `download` link does nothing in either app's WebView and says nothing. Five
 * screens each answered *Saved* over one. So one module may make a file into a
 * download, and only for a browser; every screen goes through it. This reads the
 * source, so a new screen that makes a link of its own is a red test before
 * anybody loses a file to it.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { stripComments } from '../units/no-inline-units';

const SRC = join(import.meta.dirname, '..');

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
  .map((path) => ({
    path: relative(SRC, join(SRC, path)),
    code: stripComments(readFileSync(join(SRC, path), 'utf8')),
  }));

const having = (what: RegExp): readonly string[] =>
  sources
    .filter(({ code }) => what.test(code))
    .map(({ path }) => path)
    .sort();

describe('who may make a download link', () => {
  it('reads the client’s own source', () => {
    expect(sources.length).toBeGreaterThan(500);
  });

  it('the anchor: `browser.ts` makes it and `save-file.ts` alone clicks it', () => {
    expect(having(/\bsaveWithAnchor\b/)).toStrictEqual([
      'transfer/browser.ts',
      'transfer/save-file.ts',
    ]);
  });

  it('a `download` attribute: `browser.ts`, and two components drawn in a browser only', () => {
    // An attribute in JSX, a property set on an element, or `setAttribute`.
    expect(having(/<a\b[^>]*\bdownload\b|\.download\s*=[^=]|['"`]download['"`]\s*,/)).toStrictEqual(
      [
        // The demo's own page, on a web site and in no app: it links to the client's bundle.
        'demo/DemoPage.tsx',
        'transfer/SaveMessage.tsx',
        'transfer/browser.ts',
      ],
    );
  });

  it('the system’s save screen: `save-file.ts` alone', () => {
    expect(having(/\b(?:saveFileInShell|openShellFile|capacitorSaveFilePlugin)\b/)).toStrictEqual([
      'testing/app-files.ts',
      'transfer/save-file.ts',
    ]);
  });
});
