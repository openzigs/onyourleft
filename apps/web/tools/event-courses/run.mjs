// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The `events:courses` entry point (#5128). `event-courses.ts` reads the
 * courses through the app's own loaders, which use `import.meta.glob`, so it
 * is loaded through Vite's module runner, as `tools/circuits/run-author.mjs`
 * loads its tool. The runner closes when the import ends, and the loaders
 * import each course on first use, so the work is done DURING the import
 * (`run-during-import.ts`).
 */

import { fileURLToPath } from 'node:url';

import { runnerImport } from 'vite';

await runnerImport(fileURLToPath(import.meta.resolve('./run-during-import.ts')));
