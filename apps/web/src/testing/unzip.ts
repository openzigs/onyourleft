// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Reads a `.zip` the way an unpacker does — #5068: from the end, through the
 * directory, to each file, checking what the two headers say against the bytes.
 * The inflating and the checksum are Node's own, so neither is `zip.ts`'s.
 */

import { crc32, inflateRawSync } from 'node:zlib';

export interface UnzippedFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly deflated: boolean;
}

export function unzip(archive: Uint8Array): UnzippedFile[] {
  const zip = Buffer.from(archive);
  const end = zip.length - 22;
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50) throw new Error('no end of directory');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  if (at + zip.readUInt32LE(end + 12) !== end)
    throw new Error('the directory is not where it says');
  const files: UnzippedFile[] = [];
  for (let index = 0; index < count; index += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('no directory entry');
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    // Version to flags, method, time, checksum, both sizes and the name's length.
    const here = zip.subarray(at + 6, at + 32);
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error('no file where the directory says');
    if (!zip.subarray(local + 4, local + 30).equals(here)) throw new Error('two headers disagree');
    const name = zip.subarray(at + 46, at + 46 + nameLength);
    if (!zip.subarray(local + 30, local + 30 + nameLength).equals(name)) {
      throw new Error('two names disagree');
    }
    const from = local + 30 + nameLength;
    const body = zip.subarray(from, from + zip.readUInt32LE(at + 20));
    const deflated = zip.readUInt16LE(at + 10) === 8;
    const bytes = deflated ? inflateRawSync(body) : body;
    if (bytes.length !== zip.readUInt32LE(at + 24)) throw new Error('the size is wrong');
    if (crc32(bytes) !== zip.readUInt32LE(at + 16)) throw new Error('the checksum is wrong');
    // Without the UTF-8 flag an unpacker takes a name for its own old code page.
    const encoding = (zip.readUInt16LE(at + 8) & 0x0800) === 0 ? 'latin1' : 'utf8';
    files.push({ name: name.toString(encoding), bytes: new Uint8Array(bytes), deflated });
    at += 46 + nameLength;
  }
  return files;
}
