// SPDX-License-Identifier: AGPL-3.0-or-later

/** Runs `events:courses` while `run.mjs`'s module runner is still open (#5128). */

import process from 'node:process';

import { main } from './event-courses';

process.exitCode = await main(process.argv.slice(2).filter((arg) => arg !== '--'));
