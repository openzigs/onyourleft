// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The product build.
 *
 * ⚠️ **The harness build is `vite.browser.config.ts` and is a different file.**
 * Anything added here leaves it untouched, which is correct and is asserted
 * rather than assumed: a service worker registered on the harness origin would
 * answer `map.browser.spec.ts`'s network assertions from a cache, including the
 * `appType: 'mpa'` 404 test. `src/offline/configs.test.ts` is the static half
 * of that assertion and `offline.browser.spec.ts` is the half a browser makes.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build, defineConfig, type Plugin } from 'vite';

import { POSE_DIRECTORY, POSE_WORKER_CHUNK } from './src/camera/pose-files';
import { appVersionDefine } from './tools/app-version/app-version';
import { lazyViewsStayLazy } from './tools/bundle/entry-graph';
import { entryChunkCeiling } from './tools/bundle/entry-size';
import { captureOutDir, captureStaysOut } from './tools/capture/capture-stays-out';
import { demoStaysOut } from './tools/demo/demo-stays-out';
import { levelSizes } from './tools/delivery-levels/level-sizes';
import { onlyImportedIcons } from './tools/bundle/icon-modules';
import { copiedIntoBuild } from './tools/notices/copied-into-build';
import { basisTranscoder } from './tools/basis/transcoder-plugin';
import { poseRuntime, poseRuntimeLoader } from './tools/pose/pose-runtime-plugin';
import { assetFileName, chunkFileName } from './tools/routing/runtime-assets';
import { themeSelection } from './tools/theme/theme-selection-plugin';
import { webApp } from './tools/web-app/web-app-build';
import { cacheVersion, precacheEntries, type PrecacheFile } from './tools/precache/precache';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIRECTORY = join(ROOT, 'public');
const OUT_DIRECTORY = join(ROOT, 'dist');
/**
 * #3153: where the capture tool's build goes (`captureOutDir`), never `dist`:
 * under `capture/dist`, so `.gitignore`'s `dist/` and every check's `dist`
 * prune (`scripts/check-repo-rules.sh` §`GENERATED`) cover it.
 */
const CAPTURE_OUT_DIRECTORY = join(ROOT, 'capture', 'dist', 'app');
/** #5059: where `build:web-app` writes the browser copy, never `dist`, which the apps package. */
const WEB_APP_OUT_DIRECTORY = join(ROOT, 'web-app', 'dist');
const WORKER_ENTRY = join(ROOT, 'src/offline/sw.ts');

function sha256(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Every file under `public/`, which Vite copies into `dist` verbatim. */
function publicFiles(directory: string, prefix = ''): PrecacheFile[] {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    // No `public/` at all is a legitimate state — it did not exist before
    // #405 — and an empty list is the right answer rather than a build failure.
    return [];
  }
  const files: PrecacheFile[] = [];
  for (const entry of entries) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) {
      files.push(...publicFiles(full, `${prefix}${entry}/`));
      continue;
    }
    files.push({ name: `${prefix}${entry}`, digest: sha256(readFileSync(full)) });
  }
  return files;
}

/**
 * Build the service worker, with a precache derived from what this build
 * emitted (#406).
 *
 * ## Why a second, nested Rollup pass
 *
 * A service worker is a separate program with a separate global scope, and it
 * has to be served from the scope root as its own script — it cannot be a chunk
 * of the application. So `generateBundle` reads what the application build
 * produced, and `closeBundle` compiles `src/offline/sw.ts` into `dist/sw.js`
 * with that list substituted in.
 *
 * ⚠️ **`configFile: false` on the nested build, and it is load-bearing**:
 * without it Vite would load this file again, run this plugin again, and build
 * the worker for ever.
 *
 * ## Why not `vite-plugin-pwa`
 *
 * ADR 0024 D-1, and it was a measurement rather than a preference: installing
 * it adds 284 packages and turns `pnpm run check:licences` red — `DEP001:
 * caniuse-lite is CC-BY-4.0, which is not permitted in the build-time closure
 * of an AGPL-3.0-or-later application`, reached through `workbox-build` →
 * `@babel/preset-env` → `browserslist`. Adopting it costs a licence ruling
 * before it costs a line of code.
 */
function serviceWorker(): Plugin {
  let files: PrecacheFile[] = [];
  // #3153: the build's own, which the capture tool's build moves out of `dist`.
  let outDir = OUT_DIRECTORY;
  return {
    name: 'oyl-service-worker',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    // Only in a build. `vite dev` serves modules that do not exist on disk, so
    // there is nothing coherent for a precache to name — and a worker holding a
    // dev server's transformed modules is a debugging experience nobody wants.
    apply: 'build',
    // After every plugin that might emit an asset, so nothing lands in `dist`
    // that this list has not seen.
    enforce: 'post',
    generateBundle(_options, bundle) {
      files = [
        ...Object.values(bundle).map((output) => ({
          name: output.fileName,
          digest: sha256(output.type === 'chunk' ? output.code : output.source),
        })),
        ...publicFiles(PUBLIC_DIRECTORY),
      ];
    },
    async closeBundle() {
      if (files.length === 0) {
        // The application build emitted nothing at all. Refusing here rather
        // than writing a worker with an empty precache: a worker that
        // successfully caches nothing is exactly the vacuous pass this epic is
        // about, and it would make every offline assertion downstream a
        // statement about an empty set.
        throw new Error(
          'oyl-service-worker: the build emitted no files, so there is no precache to derive',
        );
      }
      const entries = precacheEntries(files);
      const version = cacheVersion(files, sha256).slice(0, 16);
      await build({
        configFile: false,
        root: ROOT,
        logLevel: 'warn',
        define: {
          __OYL_PRECACHE__: JSON.stringify(entries),
          __OYL_CACHE_VERSION__: JSON.stringify(version),
        },
        build: {
          outDir,
          // ⚠️ The application's own output is already there.
          emptyOutDir: false,
          copyPublicDir: false,
          sourcemap: false,
          rollupOptions: {
            input: WORKER_ENTRY,
            output: {
              // At the scope root, under a fixed name, because the browser
              // fetches it by URL and a hashed one could not be registered.
              entryFileNames: 'sw.js',
              // A classic worker rather than a module one: `type: 'module'`
              // service workers are supported in Chromium and not everywhere,
              // and there is nothing here that needs one.
              format: 'iife',
              inlineDynamicImports: true,
            },
          },
        },
      });
      // The one line of build output this plugin produces, and the number
      // ADR 0024 §Consequences says is a real cost on a phone plan and "is not
      // yet measured".
      console.log(
        `oyl-service-worker: precaching ${String(entries.length)} files, ` +
          `${(byteSize(outDir, files, entries) / 1024 / 1024).toFixed(2)} MiB, as ${version}`,
      );
    },
  };
}

/** How much a first visit downloads because of the precache. ADR 0024 §Consequences. */
function byteSize(
  outDir: string,
  files: readonly PrecacheFile[],
  entries: readonly string[],
): number {
  const wanted = new Set(entries);
  let total = 0;
  for (const file of files) {
    if (!wanted.has(file.name)) {
      continue;
    }
    try {
      total += statSync(join(outDir, ...file.name.split('/'))).size;
    } catch {
      // A file this plugin saw in the bundle but cannot stat is one Vite has
      // not written yet. Reporting a smaller number is better than failing a
      // build over a log line.
    }
  }
  return total;
}

export default defineConfig({
  // #3913, ADR 0109 D-7: the release version every sealed request carries.
  define: appVersionDefine(join(ROOT, '../..')),
  // #530: the pose model's runtime, from this origin. Before the service
  // worker's plugin, which is `enforce: 'post'` anyway, so the file it emits
  // is in the list the precache is derived from — and excluded from it by
  // `tools/precache/precache.ts` §`PRECACHE_EXCLUSIONS`.
  // #664: and a file the build copies out of a package that the third-party
  // notices do not name fails the build — `tools/notices/copied-into-build.ts`.
  // #618: the Basis transcoder the realistic world's KTX2 textures need, copied
  // out of the pinned `three` into `realistic/basis/` — excluded from the
  // precache by the realistic set's own rule — and `KTX2Loader`'s default
  // URLs taken out, which would otherwise put it in `assets/` and the precache.
  plugins: [
    react(),
    // #950, ADR 0042: utilities over the tokens — `src/design/tailwind.css`.
    tailwindcss(),
    themeSelection(),
    poseRuntime(),
    basisTranscoder(),
    serviceWorker(),
    copiedIntoBuild(ROOT),
    // #674: no view AppShell loads on demand may be in the entry chunk's graph.
    lazyViewsStayLazy(ROOT),
    // #4147: and the entry chunk itself stays under its ceiling, 140 kB gzip.
    entryChunkCeiling(),
    // #673, ADR 0034 D-2: the Lucide icons that ship are the ones the source names.
    onlyImportedIcons(),
    // #1645: nothing of the demo (`vite.demo.config.ts`) is in what riders download.
    demoStaysOut(ROOT),
    // PR #3160's review: no capture scene in a build not made by `pnpm run capture`.
    captureStaysOut(),
    // #3153: and the capture tool's build is never written to `dist`, Capacitor's `webDir`.
    captureOutDir(CAPTURE_OUT_DIRECTORY),
    // #5059, ADR 0123: `--mode web-app`, the browser copy's build, and nothing in any other.
    webApp({
      root: ROOT,
      outDirectory: WEB_APP_OUT_DIRECTORY,
      sizeOf: (path) => statSync(path).size,
    }),
    // #2361, ADR 0065 D-3.2: no built-in Delivery level over 2 MiB, and not 8 MiB of them.
    levelSizes(join(ROOT, 'src/game/delivery/levels/data')),
  ],
  build: {
    rolldownOptions: {
      output: {
        // #2734: the in-browser routing engine's worker and WebAssembly go to
        // `routing/`, which the precache leaves out (`tools/routing/runtime-assets.ts`).
        assetFileNames: assetFileName,
        // and the chunk of its licence texts with them (`src/credits/notices-document.ts`).
        chunkFileNames: chunkFileName,
      },
    },
  },
  worker: {
    // The pose worker's loader names its runtime a second time since
    // `@mediapipe/tasks-vision` 1.5.0; taken out, or a 13.8 MB copy lands in
    // `assets/` and the precache (`tools/pose/pose-runtime-plugin.ts`).
    plugins: () => [poseRuntimeLoader()],
    rolldownOptions: {
      output: {
        // ⚠️ #530: the pose worker goes to `pose/` beside its model and
        // runtime, so the precache's `pose/` exclusion leaves it out too — it
        // is useless offline without the two files it loads, and it is a
        // quarter of a megabyte a rider who never pairs a side camera would
        // otherwise download on a first visit. Every other worker (MapLibre's)
        // stays exactly where Vite puts it by default.
        entryFileNames: (chunk) =>
          chunk.name === POSE_WORKER_CHUNK
            ? `${POSE_DIRECTORY}[name]-[hash].js`
            : 'assets/[name]-[hash].js',
      },
    },
  },
});
