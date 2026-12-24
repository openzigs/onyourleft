// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The pose runtime plugin — #530. What a build does with it is `pnpm run
 * build`'s (the copied-into-build check and the precache log) and the browser
 * gate's (`browser/pose.browser.spec.ts`); this holds what it decides without
 * a build, read off the INSTALLED package.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { POSE_RUNTIME_WASM_FILE } from '../../src/camera/pose-files';

import {
  poseRuntime,
  poseRuntimeLoader,
  poseRuntimeSource,
  withoutOwnWasmUrl,
} from './pose-runtime-plugin';

const WEB = fileURLToPath(new URL('../../', import.meta.url));

/** The module loader `pose-worker.ts` imports, where Node resolves that import. */
const LOADER = createRequire(join(WEB, 'package.json')).resolve(
  '@mediapipe/tasks-vision/vision_wasm_module_internal.js',
);
const loaderSource = (): string => readFileSync(LOADER, 'utf8');

/** The shape Vite resolves as an asset and emits: a string literal against the module's own URL. */
const ASSET_URL = /new URL\(\s*["'][^"']+["']\s*,\s*import\.meta\.url\s*\)/;

/** A plugin's `transform`, called as the bundler calls it, with an `error` that throws. */
function transformOf(
  plugin: ReturnType<typeof poseRuntime>,
): (code: string, id: string) => { code: string } | null {
  const transform = plugin.transform as unknown as (
    this: { error(message: string): never },
    code: string,
    id: string,
  ) => { code: string } | null;
  return (code, id) =>
    transform.call(
      {
        error(message: string): never {
          throw new Error(message);
        },
      },
      code,
      id,
    );
}

describe('the pose runtime, copied once — #530', () => {
  it('copies the file the worker is given, out of the installed package', () => {
    expect(poseRuntimeSource(WEB).replaceAll('\\', '/')).toMatch(
      new RegExp(`/@mediapipe/tasks-vision/wasm/${POSE_RUNTIME_WASM_FILE.replace('.', '\\.')}$`),
    );
  });

  it('takes the loader’s own URL for the runtime out of the installed package, so no build emits a second copy', () => {
    const code = loaderSource();
    // Non-vacuity: the pinned package really does name its runtime that way.
    expect(code).toContain(`new URL("${POSE_RUNTIME_WASM_FILE}", import.meta.url).href`);
    expect(code).toMatch(ASSET_URL);

    const rewritten = withoutOwnWasmUrl(code);
    expect(rewritten).not.toMatch(ASSET_URL);
    // And nothing else of the loader is touched.
    expect(rewritten.length).toBe(
      code.length - `new URL("${POSE_RUNTIME_WASM_FILE}", import.meta.url).href`.length + 2,
    );
  });

  it('refuses a loader that spells it otherwise, rather than letting a copy into assets/', () => {
    const code = loaderSource().replace(
      `new URL("${POSE_RUNTIME_WASM_FILE}", import.meta.url)`,
      `new URL('${POSE_RUNTIME_WASM_FILE}', import.meta.url)`,
    );
    expect(() => withoutOwnWasmUrl(code)).toThrow(/found 0/);
  });

  it.each([
    ['the worker bundles’ plugin', poseRuntimeLoader],
    ['the plugin the development server runs', poseRuntime],
  ])('%s rewrites the loader where the bundler finds it, and no other module', (_, plugin) => {
    const transform = transformOf(plugin());
    expect(transform(loaderSource(), LOADER)?.code).not.toMatch(ASSET_URL);
    // With a query, as Vite's development server asks for it.
    expect(transform(loaderSource(), `${LOADER}?v=1`)?.code).not.toMatch(ASSET_URL);
    expect(transform('export {};', join(WEB, 'src/camera/pose-worker.ts'))).toBeNull();
    expect(() => transform('export {};', LOADER)).toThrow(/found 0/);
  });
});
