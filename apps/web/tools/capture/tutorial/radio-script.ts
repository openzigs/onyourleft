// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The made-up devices as one script the browser can be handed — #5009.
 * Bundled each time a tutorial is filmed and never written to disk, so there
 * is no file of it for a build of the app to pick up.
 */

import { fileURLToPath } from 'node:url';

import { build } from 'vite';

const ENTRY = fileURLToPath(new URL('./radio-page.ts', import.meta.url));

/** `radio-page.ts` and what it imports, as source text that names nothing outside itself. */
export async function radioScript(): Promise<string> {
  const built = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      rolldownOptions: { input: ENTRY, output: { format: 'iife', codeSplitting: false } },
    },
  });
  const bundles = Array.isArray(built) ? built : [built];
  const chunks = bundles.flatMap((bundle) =>
    'output' in bundle ? bundle.output.filter((output) => output.type === 'chunk') : [],
  );
  const code = chunks[0]?.code;
  if (code === undefined || chunks.length !== 1) {
    throw new Error('tutorial: the made-up devices did not bundle into one script');
  }
  return code;
}
