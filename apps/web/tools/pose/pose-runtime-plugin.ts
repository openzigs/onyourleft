// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The pose model's WebAssembly runtime, served from this app's own origin**
 * — [#530](https://github.com/openzigs/onyourleft/issues/530).
 *
 * `@mediapipe/tasks-vision` ships its runtime as a 13.8 MB `.wasm` beside its
 * JavaScript, and MediaPipe's own guide points `FilesetResolver` at a CDN for
 * it. Spike 0010 §7 forbids that: the runtime is served from the app's own
 * origin or not at all. So this plugin copies the ONE file the pose worker
 * fetches — `src/camera/pose-runtime.ts` §`POSE_RUNTIME_WASM_FILE`, the module
 * build — out of the pinned, installed package:
 *
 * - **in a build**, into `dist/pose/`, beside the model Vite copies there out
 *   of `public/pose/`; and `tools/precache/precache.ts` excludes `pose/`, so
 *   neither is precached for a rider who never pairs a side camera;
 * - **in development**, by answering the same path from the package.
 *
 * ⚠️ **Copied, never committed.** It is a dependency's own file, so its licence
 * is the one `check:licences` already reads for `@mediapipe/tasks-vision`
 * (Apache-2.0) and a committed copy would be a second, unpinned record of the
 * same bytes. The model is different: it is not in any package, so it is
 * committed with an `ASSETS.toml` row (ADR 0031 D-1).
 *
 * Used by both `vite.config.ts` and `vite.browser.config.ts`, so the browser
 * gate runs the runtime the product ships.
 *
 * ## ⚠️ And it takes the loader's own URL for the runtime out
 *
 * Since `@mediapipe/tasks-vision` 1.5.0 the module loader the worker imports
 * (`wasm/vision_wasm_module_internal.js`) ends `findWasmBinary` with
 * `new URL("vision_wasm_module_internal.wasm", import.meta.url).href`, its
 * fallback for a caller that gives no `locateFile`. 1.1.1 named a file the
 * package did not hold there, so nothing came of it. Vite resolves exactly
 * that shape as an ASSET and emits the runtime a SECOND time, into `assets/`
 * with a hash — 13.8 MB, where the service worker precaches everything, so
 * every first visit would download it. MediaPipe always sets `locateFile`
 * from the `wasmBinaryPath` `pose-worker.ts` gives it, so the fallback is
 * never reached: {@link withoutOwnWasmUrl} replaces the expression with an
 * empty string, and a loader in which it is not found fails the build rather
 * than shipping the copy unnoticed — `tools/basis/transcoder-plugin.ts` does
 * the same to `KTX2Loader`, for the same reason.
 *
 * ⚠️ The loader is bundled into a WORKER, and a build bundles a worker with
 * `worker.plugins`, not `plugins`. So {@link poseRuntimeLoader} is a plugin of
 * its own, which both configs name there. The development server gets the loader
 * as it is: Vite pre-bundles it (`optimizeDeps`), so no plugin's `transform`
 * sees it under its own name, and there is no `assets/` there for a second copy
 * to land in (#4822).
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import type { Plugin } from 'vite';

import { POSE_DIRECTORY, POSE_RUNTIME_WASM_FILE } from '../../src/camera/pose-files';

/**
 * Where the runtime is on disk: the installed package's own file, resolved
 * from `root` as Node would resolve it from a module there.
 */
export function poseRuntimeSource(root: string): string {
  return createRequire(join(root, 'package.json')).resolve(
    `@mediapipe/tasks-vision/${POSE_RUNTIME_WASM_FILE}`,
  );
}

/** The module {@link withoutOwnWasmUrl} rewrites: the module loader the worker imports. */
const POSE_LOADER =
  /[\\/]@mediapipe[\\/]tasks-vision[\\/]wasm[\\/]vision_wasm_module_internal\.js$/;

/** The loader's own URL for its runtime, exactly as `@mediapipe/tasks-vision` 1.5.0 spells it. */
const OWN_WASM_URL = /new URL\("vision_wasm_module_internal\.wasm", import\.meta\.url\)\.href/g;

/**
 * The module loader with its own URL for the runtime replaced by `''`, or an
 * error naming what was not found. @see the ⚠️ in the header
 */
export function withoutOwnWasmUrl(code: string): string {
  const found = code.match(OWN_WASM_URL) ?? [];
  if (found.length !== 1) {
    throw new Error(
      `vision_wasm_module_internal.js: expected its one URL for its own runtime, found ${String(found.length)} — ` +
        'a loader that spells it differently would put a second copy of the runtime in the precache',
    );
  }
  return code.replace(OWN_WASM_URL, "''");
}

/** `transform`, for the loader and nothing else. */
function loaderTransform(
  this: { error(message: string): never },
  code: string,
  id: string,
): { code: string; map: null } | null {
  if (!POSE_LOADER.test(id)) return null;
  try {
    return { code: withoutOwnWasmUrl(code), map: null };
  } catch (error: unknown) {
    return this.error(error instanceof Error ? error.message : String(error));
  }
}

/**
 * The plugin a build's WORKER bundles need (`worker.plugins`): the transform
 * alone, because a worker's bundle must not emit the runtime again.
 */
export function poseRuntimeLoader(): Plugin {
  return { name: 'oyl-pose-runtime-loader', transform: loaderTransform };
}

/** The plugin. */
export function poseRuntime(): Plugin {
  let base = '/';
  let root = '.';
  return {
    name: 'oyl-pose-runtime',
    configResolved(config) {
      base = config.base;
      root = config.root;
    },
    configureServer(server) {
      const path = `${base}${POSE_DIRECTORY}${POSE_RUNTIME_WASM_FILE}`;
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== path) {
          next();
          return;
        }
        response.setHeader('Content-Type', 'application/wasm');
        response.end(readFileSync(poseRuntimeSource(root)));
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: `${POSE_DIRECTORY}${POSE_RUNTIME_WASM_FILE}`,
        source: readFileSync(poseRuntimeSource(root)),
      });
    },
  };
}
