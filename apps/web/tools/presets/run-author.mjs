// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The `presets:author` entry point (#4335). `author-preset.ts` reaches
 * `@onyourleft/map-features`, whose TypeScript `node`'s strip-only mode
 * refuses, so it is loaded through Vite's module runner, as
 * `tools/circuits/run-author.mjs` loads the circuits' tool. Run by hand,
 * never in CI (ADR 0112 D-7.1).
 */

import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { runnerImport } from 'vite';

const { module } = await runnerImport(fileURLToPath(import.meta.resolve('./author-preset.ts')));
process.exitCode = await module.main(process.argv.slice(2).filter((arg) => arg !== '--'));
