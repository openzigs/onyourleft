// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { scanParts } from './scan-parts';

const same = (file: string): string => file;
const partsOf = (sizes: Readonly<Record<string, number>>) =>
  scanParts(Object.keys(sizes), same, (file) => sizes[file] ?? 0);

describe('a tree’s files in parts of about one size — #5173', () => {
  it('puts every file in exactly one part, in order, and starts another where one is full', () => {
    const parts = partsOf({ a: 300_000, b: 300_000, c: 1, d: 599_999, e: 2 });
    expect(parts.map(({ files }) => files)).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
    expect(parts.map(({ name }) => name)).toEqual(['a to b', 'c to d', 'e to e']);
  });

  it('gives a file too big for a part one of its own, and nothing for no files', () => {
    expect(partsOf({ a: 5, big: 9_000_000, b: 5 }).map(({ files }) => files)).toEqual([
      ['a'],
      ['big'],
      ['b'],
    ]);
    expect(partsOf({})).toEqual([]);
  });
});
