// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync, writeFileSync } from 'node:fs';

import { buildDocuments, builtDocumentsText } from '../src/documents/documents.ts';

/**
 * Write `src/documents/built.json` from the project's documents in `docs/`
 * (#4006): the only way that file is meant to change.
 * `src/documents/documents.test.ts` fails when the committed file is not
 * what this writes.
 */
const root = new URL('../../../', import.meta.url);
const built = buildDocuments((source) => readFileSync(new URL(source, root), 'utf8'));
const target = new URL('../src/documents/built.json', import.meta.url);
writeFileSync(target, builtDocumentsText(built));
process.stdout.write(`wrote ${target.pathname}\n`);
