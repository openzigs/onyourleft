// SPDX-License-Identifier: Apache-2.0

/**
 * What the text a decoded activity keeps costs, measured as
 * `retention.test.ts` measures a decode: in a child process whose old space is
 * capped, so the number is a peak and V8 is the judge.
 *
 * The decoder makes a field's string from its code units in one piece
 * (`decode/utf8.ts`), so a kept string costs about its own length. The cap
 * here is {@link BYTES_PER_CHARACTER} bytes for every character the file
 * holds as text.
 */

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { heapCapFlags } from './heap-cap';
import type { StringsReport } from './strings-contract';
import { FIELD_BYTES, FIELDS_PER_RECORD } from './strings-contract';

/** 8 000 strings of 255 characters: a 1.9 MiB file. */
const RECORDS = 40;

/**
 * The cap, in bytes of old space for each character of text in the file.
 *
 * Measured, Node 26.15, on this file, under {@link heapCapFlags}: the decode
 * fits in 16 MiB every time, the interpreter's own baseline included, and
 * never in 14; 12 bytes a character is 24 MiB; and a string built up from
 * pieces needs more than 64.
 *
 * ⚠️ Without those flags it was aborted at 24 MiB as well, now and then: 5
 * times in 2 400 on four of CI's machines, against none in 2 400 with them.
 * One such abort put an unrelated change out of the merge queue (#4817).
 */
const BYTES_PER_CHARACTER = 12;

const MIB = 1024 * 1024;
const CHILD = join(import.meta.dirname, 'decode-strings-under-a-heap-cap.ts');
const TYPE_RESOLVER = join(import.meta.dirname, '..', 'ts-extensionless-resolve.mjs');

describe('the text a decoded FIT activity keeps', () => {
  it('fits in a few bytes for each character of it', () => {
    const characters = RECORDS * FIELDS_PER_RECORD * FIELD_BYTES;
    const cap = Math.ceil((BYTES_PER_CHARACTER * characters) / MIB);
    const child = spawnSync(
      process.execPath,
      [...heapCapFlags(cap), '--import', TYPE_RESOLVER, CHILD, String(RECORDS)],
      { encoding: 'utf8', timeout: 120_000 },
    );
    const detail = `status ${String(child.status)} signal ${String(child.signal)}\n${child.stderr.slice(-800)}`;
    expect(child.status, detail).toBe(0);
    const report = JSON.parse(child.stdout.trim()) as StringsReport;
    // Every string came back whole, so the decode that fitted is the real one.
    expect(report.strings).toBe(RECORDS * FIELDS_PER_RECORD);
    expect(report.characters).toBe(characters);
  });
});
