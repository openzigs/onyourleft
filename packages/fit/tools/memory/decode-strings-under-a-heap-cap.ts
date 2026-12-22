// SPDX-License-Identifier: Apache-2.0

/**
 * Decode a FIT file whose records carry text, in a process whose heap the
 * caller has capped. The child half of `strings.test.ts`, on the pattern of
 * `decode-under-a-heap-cap.ts`.
 *
 * The file is `records` records, each with {@link FIELDS_PER_RECORD} developer
 * fields described as strings and filled to their full width, so what the
 * decode keeps is that many strings of {@link FIELD_BYTES} characters. Prints
 * one line of JSON on success and nothing on failure.
 */

import { decodeFitActivity, FIELD, fitCrc16, GLOBAL_MESSAGE } from '../../src';
import type { StringsReport } from './strings-contract';
import { FIELD_BYTES, FIELDS_PER_RECORD } from './strings-contract';

const records = Number(process.argv[2]);
if (!Number.isInteger(records) || records < 1) {
  throw new Error('usage: decode-strings-under-a-heap-cap.ts <records>');
}

const STRING = 7;
const UINT8 = 2;

// One `field_description` per developer field: index 0, its number, a string.
const head: number[] = [0x41, 0, 0, GLOBAL_MESSAGE.fieldDescription & 0xff, 0, 3];
head.push(FIELD.fieldDescription.developerDataIndex, 1, UINT8);
head.push(FIELD.fieldDescription.fieldDefinitionNumber, 1, UINT8);
head.push(FIELD.fieldDescription.fitBaseTypeId, 1, UINT8);
for (let field = 0; field < FIELDS_PER_RECORD; field += 1) head.push(1, 0, field, STRING);
// The record definition: a heart rate, and the developer fields.
head.push(0x60, 0, 0, GLOBAL_MESSAGE.record, 0, 1, FIELD.record.heartRate, 1, UINT8);
head.push(FIELDS_PER_RECORD);
for (let field = 0; field < FIELDS_PER_RECORD; field += 1) head.push(field, FIELD_BYTES, 0);

const recordBytes = 2 + FIELDS_PER_RECORD * FIELD_BYTES;
const dataSize = head.length + records * recordBytes;
const bytes = new Uint8Array(14 + dataSize + 2);
const view = new DataView(bytes.buffer);
bytes[0] = 14;
bytes[1] = 0x20;
view.setUint16(2, 1, true);
view.setUint32(4, dataSize, true);
bytes.set([0x2e, 0x46, 0x49, 0x54], 8);
view.setUint16(12, fitCrc16(bytes, 0, 12), true);
bytes.set(head, 14);
let offset = 14 + head.length;
for (let record = 0; record < records; record += 1) {
  bytes[offset] = 0;
  bytes[offset + 1] = 120;
  // Letters, never a NUL: every field is text to its full width.
  bytes.fill(0x61 + (record % 26), offset + 2, offset + recordBytes);
  offset += recordBytes;
}
view.setUint16(14 + dataSize, fitCrc16(bytes, 0, 14 + dataSize), true);

const { activity } = decodeFitActivity(bytes);
let strings = 0;
let characters = 0;
for (const record of activity.records) {
  for (const field of record.developerFields) {
    if (field.text === undefined) continue;
    strings += 1;
    characters += field.text.length;
  }
}
const report: StringsReport = { inputBytes: bytes.length, strings, characters };
process.stdout.write(`${JSON.stringify(report)}\n`);
