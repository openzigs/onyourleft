// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4749's `scene:profile` entry point: runs `main.ts` through Vite's module
 * runner, as `group-ride-harness/run.mjs` runs its own, because the scene it
 * profiles is the game's TypeScript. See `main.ts` for the command.
 */

import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { runnerImport } from 'vite';

const { main } = (await runnerImport(fileURLToPath(import.meta.resolve('./main.ts')))).module;
process.exitCode = await main(process.argv.slice(2).filter((arg) => arg !== '--'));
