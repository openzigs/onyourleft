// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The safe-area insets reach the page through `env()` alone, and nothing is
 * written into a page that is not there yet — #3594.
 *
 * `@capacitor/android`'s bundled `SystemBars` plugin, under its default
 * `insetsHandling: 'css'`, writes the insets into four `--safe-area-inset-*`
 * properties on `document.documentElement` on every insets pass, the first of
 * which comes before the page has a document: on the owner's tablet it logged
 * `Error injecting safe area CSS: TypeError: Cannot read properties of null
 * (reading 'style')` at startup (docs/validation/0002 Part P, note 5).
 * `capacitor.config.ts` sets `native`, which handles the insets the same way
 * and writes nothing, and gives the viewport's `cover` before the page loads.
 *
 * Both halves are read, as `launch-splash.test.ts` reads the splash plugin:
 * the configuration, and the installed plugin, because the configuration
 * means what this file says only while the plugin's Java does. CI does not
 * build Android, so this proves the write is switched off, not that a device
 * logs no error: that is the owner's tablet check on #3594.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import config from '../../capacitor.config';

const require = createRequire(import.meta.url);
const PACKAGE = '@capacitor/android';
const PINNED = '8.5.2';
const ANDROID = dirname(require.resolve(`${PACKAGE}/package.json`));
const SYSTEM_BARS = join(
  ANDROID,
  'capacitor/src/main/java/com/getcapacitor/plugin/SystemBars.java',
);
const MOBILE = join(import.meta.dirname, '../..');
const WEB_INDEX = join(MOBILE, '../web/index.html');

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

/** The text of a Java method, from its signature to the next method's. */
function methodBody(java: string, signature: string): string {
  const start = java.indexOf(signature);
  expect(start).toBeGreaterThan(0);
  const next = java.indexOf('\n    p', start + signature.length);
  return java.slice(start, next === -1 ? undefined : next);
}

describe('the safe-area insets are not written into the page (#3594)', () => {
  it('asks the plugin for native handling and gives it the viewport’s cover', () => {
    expect(config.plugins.SystemBars).toEqual({
      insetsHandling: 'native',
      initialViewportFitValueHint: 'cover',
    });
  });

  it('gives the hint the page’s own viewport says', () => {
    const viewport = /<meta name="viewport" content="([^"]*)"/.exec(read(WEB_INDEX))?.[1];
    expect(viewport).toBeDefined();
    expect(viewport?.split(',').map((part) => part.trim())).toContain('viewport-fit=cover');
  });

  it('reads the installed plugin of the version pinned', () => {
    const manifest = JSON.parse(read(join(MOBILE, 'package.json'))) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies[PACKAGE]).toBe(PINNED);
    expect((JSON.parse(read(join(ANDROID, 'package.json'))) as { version: string }).version).toBe(
      PINNED,
    );
  });

  describe('and the installed plugin honours it', () => {
    const java = read(SYSTEM_BARS);

    it('accepts native under the name this app sets, rather than falling back to css', () => {
      expect(java).toContain('static final String INSETS_HANDLING_NATIVE = "native";');
      const init = methodBody(java, 'private void initSystemBars(');
      expect(init).toContain('getConfig().getString("insetsHandling", INSETS_HANDLING_CSS)');
      expect(init).toMatch(
        /INSETS_HANDLING_NATIVE\.equals\(configuredInsetsHandling\)\s*\)\s*\{\s*insetsHandling = configuredInsetsHandling;/,
      );
    });

    it('writes the properties only under css: the write that threw returns first under native', () => {
      const inject = methodBody(java, 'private void injectSafeAreaCSS(');
      // The write, and the error it logged, are inside this method and nowhere else.
      expect(inject).toContain(
        'document.documentElement.style.setProperty("--safe-area-inset-top"',
      );
      expect(java.split('Error injecting safe area CSS')).toHaveLength(2);
      expect(inject).toContain('Error injecting safe area CSS');
      // And the method's first statement returns unless the handling is css.
      const opening = inject.slice(inject.indexOf('{') + 1).trimStart();
      expect(opening).toMatch(
        /^if \(!INSETS_HANDLING_CSS\.equals\(insetsHandling\)\) \{\s*return;\s*\}/,
      );
    });

    it('still passes the insets through to env() under native', () => {
      const listener = methodBody(java, 'private void initWindowInsetsListener(');
      // Only `disable` turns the listener off.
      expect(listener).toMatch(
        /^private void initWindowInsetsListener\(\) \{\s*if \(INSETS_HANDLING_DISABLE\.equals\(insetsHandling\)\) \{\s*return;\s*\}/,
      );
      expect(listener).toContain(
        'getWebViewMajorVersion() >= WEBVIEW_VERSION_WITH_SAFE_AREA_FIX && hasViewportCover',
      );
    });

    it('reads the hint as the viewport’s cover before the page has said so', () => {
      const init = methodBody(java, 'private void initSystemBars(');
      expect(init).toMatch(
        /getConfig\(\)\.getString\("initialViewportFitValueHint", ""\);\s*hasViewportCover = "cover"\.equals\(configuredInitialViewportFitValueHint\);/,
      );
    });
  });
});
