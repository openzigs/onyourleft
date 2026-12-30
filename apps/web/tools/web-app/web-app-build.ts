// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The copy of the app that opens in a browser** — #5059, ADR 0123.
 *
 * `pnpm --filter @onyourleft/web run build:web-app` is the product build in the
 * mode {@link WEB_APP_MODE}, written to `web-app/dist` and never to `dist`,
 * which is what the native apps package. This plugin is everything that is
 * different about it, and does nothing in any other mode:
 *
 * 1. the build says which copy it is (`src/support/release-channel.ts`);
 * 2. the texture transcoder makes no code from text
 *    (`transcoder-without-eval.ts`), so the policy need not allow it;
 * 3. the files fetched by a fixed name and not precached are put in a directory
 *    named by a digest of their contents (`src/support/versioned-files.ts`), so
 *    a page opened before a release never reads the next release's file;
 * 4. the host's `_headers` (`pages-headers.ts`) and a `404.html` are written.
 *
 * ⚠️ **3 and 4 happen after the service worker's file list is made**, on
 * purpose. Pages does not serve `_headers`, so a precache that named it could
 * never be filled and no version would ever install; and nothing 3 moves is in
 * the precache (`tools/precache/precache.ts` §`PRECACHE_EXCLUSIONS`).
 *
 * ⚠️ **`404.html` is load-bearing.** Without one Pages answers a missing path
 * with `index.html` and a 200, so a script that has gone would arrive as HTML.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import type { Plugin } from 'vite';

import {
  POSE_DIRECTORY,
  POSE_MODEL_FILE,
  POSE_RUNTIME_WASM_FILE,
} from '../../src/camera/pose-files';
import { REALISTIC_TRANSCODER_DIRECTORY } from '../../src/game/transcoder-files';
import { TRANSCODER_FILES, transcoderSource } from '../basis/transcoder-plugin';
import { scriptHash } from '../demo/content-security';
import { poseRuntimeSource } from '../pose/pose-runtime-plugin';

import { headersFile } from './pages-headers';
import { withoutGeneratedCode } from './transcoder-without-eval';

/** `vite build --mode web-app`. */
export const WEB_APP_MODE = 'web-app';

/** What the build says it is — `release-channel.ts` §`ReleaseChannel`. */
export const WEB_APP_CHANNEL = 'web';

/** Pages' own limits on the free plan (ADR 0123 D-2). */
export const FILE_LIMIT = 20_000;
export const FILE_SIZE_LIMIT = 25 * 1024 * 1024;

const REALISTIC = 'realistic/';
const TRANSCODER_SCRIPT = `${REALISTIC_TRANSCODER_DIRECTORY}${TRANSCODER_FILES[0]}`;
const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi;

/** Every file under `directory`, as paths from it with `/`, sorted. */
export function filesUnder(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(directory.length + 1)
        .split('\\')
        .join('/'),
    )
    .sort();
}

/** A digest of a set of files, over each one's name and bytes. */
export function setDigest(files: ReadonlyMap<string, string | Uint8Array>): string {
  const hash = createHash('sha256');
  for (const name of [...files.keys()].sort()) {
    const each = createHash('sha256')
      .update(files.get(name) ?? '')
      .digest('hex');
    hash.update(`${name}\u0000${each}\u0001`);
  }
  return hash.digest('hex').slice(0, 12);
}

/** A set of files the build moves, by the names they have under `directory` before it does. */
interface MovedSet {
  readonly directory: string;
  readonly files: ReadonlyMap<string, string | Uint8Array>;
}

/** The two sets, read from the sources the build copies them out of. */
function movedSets(root: string): { readonly realistic: MovedSet; readonly pose: MovedSet } {
  const committed = join(root, 'public', REALISTIC.slice(0, -1));
  const realistic = new Map<string, string | Uint8Array>(
    filesUnder(committed).map((name) => [name, readFileSync(join(committed, name))]),
  );
  const [script, wasm] = TRANSCODER_FILES;
  const basis = REALISTIC_TRANSCODER_DIRECTORY.slice(REALISTIC.length);
  realistic.set(
    `${basis}${script}`,
    withoutGeneratedCode(readFileSync(transcoderSource(root, script), 'utf8')),
  );
  realistic.set(`${basis}${wasm}`, readFileSync(transcoderSource(root, wasm)));
  return {
    realistic: { directory: REALISTIC, files: realistic },
    pose: {
      directory: POSE_DIRECTORY,
      files: new Map([
        [POSE_MODEL_FILE, readFileSync(join(root, 'public', POSE_DIRECTORY, POSE_MODEL_FILE))],
        [POSE_RUNTIME_WASM_FILE, readFileSync(poseRuntimeSource(root))],
      ]),
    },
  };
}

/** Where a set is served from in this build. */
function movedDirectory({ directory, files }: MovedSet): string {
  return `${directory}${setDigest(files)}/`;
}

/**
 * Move `set` inside `outDir`, and check that what was moved is what the page was
 * told: the directory's name is worked out before the build and the files are
 * written by it.
 */
function move(outDir: string, set: MovedSet): string {
  const to = movedDirectory(set);
  const written = new Map<string, Uint8Array>();
  for (const name of set.files.keys()) {
    const from = join(outDir, set.directory, name);
    written.set(name, readFileSync(from));
    mkdirSync(dirname(join(outDir, to, name)), { recursive: true });
    renameSync(from, join(outDir, to, name));
  }
  if (setDigest(written) !== setDigest(set.files)) {
    throw new Error(
      `oyl-web-app: the build wrote other bytes under ${set.directory} than it named`,
    );
  }
  return to;
}

/** The page for an address the site has nothing at. ⚠️ **Draft wording for the owner.** */
export const NOT_FOUND_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark" />
    <title>Page not found – On Your Left</title>
    <link rel="icon" href="data:," />
    <style>
      body {
        margin: 0;
        padding: 1.5rem;
        background: #101215;
        color: #edeef1;
        font-family: system-ui, sans-serif;
        line-height: 1.5;
      }
      h1 {
        margin: 0 0 1rem;
        font-size: 1.953125rem;
        line-height: 1.2;
      }
      p {
        margin: 0;
      }
      a {
        display: inline-flex;
        align-items: center;
        min-height: 48px;
        color: #aade5b;
      }
      a:visited {
        color: #c5acf2;
      }
      a:focus-visible {
        outline: 3px solid #aff13c;
        outline-offset: 2px;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Page not found</h1>
      <p><a href="/">Open On Your Left</a></p>
    </main>
  </body>
</html>
`;

/** The directories of files named by their contents, kept a day without asking (ADR 0123 D-3). */
const KEPT_A_DAY = ['assets/', 'light/'];

/** What the host would refuse or this build would get wrong; empty when there is nothing. */
export function outputFindings(outDir: string, sizeOf: (path: string) => number): string[] {
  const files = filesUnder(outDir);
  const findings = files
    .filter((name) => sizeOf(join(outDir, name)) > FILE_SIZE_LIMIT)
    .map((name) => `${name} is over the host's 25 MiB for one file`);
  if (files.length > FILE_LIMIT) {
    findings.push(`${String(files.length)} files, over the host's ${String(FILE_LIMIT)}`);
  }
  // Each file kept without asking has to be one whose name changes with its bytes.
  findings.push(
    ...files
      .filter((name) => KEPT_A_DAY.some((directory) => name.startsWith(directory)))
      // The licence beside a route's light is for a reader, and the app never asks for it.
      .filter((name) => !namedByContents(name) && !/^light\/[^/]+\/LICENCE\.txt$/.test(name))
      .map((name) => `${name} would be kept for a day, and its name is not made from its bytes`),
  );
  return findings;
}

/** Whether a built file's name changes when its bytes do. */
export function namedByContents(name: string): boolean {
  return (
    /^(?:assets|routing|pose)\/[^/]*-[\w-]{8}\.\w+$/.test(name) ||
    /^light\/[^/]+\/[^/]*\.[0-9a-f]{12}\.light$/.test(name) ||
    /^(?:realistic|pose)\/[0-9a-f]{12}\//.test(name)
  );
}

export interface WebAppOptions {
  /** `apps/web`. */
  readonly root: string;
  /** Where this mode writes. */
  readonly outDirectory: string;
  /** A file's size; passed so the limits can be tested without a 25 MiB file. */
  readonly sizeOf: (path: string) => number;
}

/** The plugin, for `vite.config.ts`. */
export function webApp({ root, outDirectory, sizeOf }: WebAppOptions): Plugin {
  let active = false;
  let outDir = outDirectory;
  let sets: ReturnType<typeof movedSets> | undefined;
  return {
    name: 'oyl-web-app',
    apply: 'build',
    enforce: 'post',
    config(_config, { mode }) {
      active = mode === WEB_APP_MODE;
      if (!active) return undefined;
      sets = movedSets(root);
      const define = {
        VITE_OYL_RELEASE_CHANNEL: WEB_APP_CHANNEL,
        VITE_OYL_REALISTIC_DIRECTORY: movedDirectory(sets.realistic),
        VITE_OYL_POSE_DIRECTORY: movedDirectory(sets.pose),
      };
      return {
        build: { outDir: outDirectory },
        define: Object.fromEntries(
          Object.entries(define).map(([name, value]) => [
            `import.meta.env.${name}`,
            JSON.stringify(value),
          ]),
        ),
      };
    },
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      if (!active) return;
      const script = bundle[TRANSCODER_SCRIPT];
      if (script?.type !== 'asset') {
        this.error(`oyl-web-app: the build emitted no ${TRANSCODER_SCRIPT} to rewrite`);
      }
      script.source = withoutGeneratedCode(Buffer.from(script.source).toString('utf8'));
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        if (!active || sets === undefined) return;
        if (!existsSync(join(outDir, 'sw.js'))) {
          throw new Error('oyl-web-app: ran before the service worker was built');
        }
        const moved = [move(outDir, sets.realistic), move(outDir, sets.pose)];
        const html = readFileSync(join(outDir, 'index.html'), 'utf8');
        writeFileSync(
          join(outDir, '_headers'),
          headersFile({
            scriptHashes: [...html.matchAll(INLINE_SCRIPT)].map((match) =>
              scriptHash(match[1] ?? ''),
            ),
            byContents: [
              ...KEPT_A_DAY,
              ...moved,
              // Beside a file that keeps its name, so each is said by itself.
              ...filesUnder(outDir).filter(
                (name) => /^(?:routing|pose)\/[^/]+$/.test(name) && namedByContents(name),
              ),
            ],
          }),
        );
        writeFileSync(join(outDir, '404.html'), NOT_FOUND_PAGE);
        const findings = outputFindings(outDir, sizeOf);
        if (findings.length > 0) throw new Error(`oyl-web-app: ${findings.join('; ')}`);
      },
    },
  };
}
