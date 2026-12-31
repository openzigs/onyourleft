// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A list of files in parts of about one size, for a test that reads every
 * file of the client and would take too long as one case — #5173.
 *
 * Parsing the whole tree took one case 22 to 32 s under coverage on the CI
 * runner, and grew with every file added. In parts, a new file makes a part
 * longer or one more part, and no case grows with the tree.
 *
 * ⚠️ Every file is in exactly one part, in the order it came: a caller walks the
 * tree itself, and holds the parts to that walk, so that what is read is what
 * was read before.
 */

import { statSync } from 'node:fs';

/** The most source one part holds, in bytes, unless one file alone is more. */
const PART_BYTES = 600_000;

export interface ScanPart {
  /** Its first and last file, for the case's name. */
  readonly name: string;
  readonly files: readonly string[];
}

export function scanParts(
  files: readonly string[],
  named: (file: string) => string,
  sizeOf: (file: string) => number = (file) => statSync(file).size,
): readonly ScanPart[] {
  const parts: string[][] = [];
  let room = 0;
  for (const file of files) {
    const size = sizeOf(file);
    if (parts.length === 0 || size > room) {
      parts.push([]);
      room = PART_BYTES;
    }
    parts.at(-1)?.push(file);
    room -= size;
  }
  return parts.map((part) => ({
    name: `${named(part[0] ?? '')} to ${named(part.at(-1) ?? '')}`,
    files: part,
  }));
}
