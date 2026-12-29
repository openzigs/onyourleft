// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How a chunk's triangles share its vertices — #5034. What it makes of the
 * twelve people is held on the committed file (`people-body.test.ts`), and
 * what the belt draws by in `realistic-textures.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { PEOPLE_CHUNK_TRIANGLES } from './people-body';
import {
  CHUNK_INDEX,
  CHUNK_LONE,
  CHUNK_PLACES,
  CHUNK_TRIOS,
  chunkPlaces,
  chunksOf,
  drawnCorners,
} from './people-chunks';

/** A triangle with no corner of any other's. */
const alone = (at: number): number[] => [9_000 + at * 3, 9_001 + at * 3, 9_002 + at * 3];
/** Three in a row round one corner, as the index has them. */
const trio = (at: number): number[] => {
  const [a, b, c, d, e] = [0, 1, 2, 3, 4].map((each) => at * 5 + each) as [
    number,
    number,
    number,
    number,
    number,
  ];
  return [a, b, c, c, b, d, c, d, e];
};
const many = (count: number, of: (at: number) => number[]): number[] =>
  Array.from({ length: count }, (_, at) => of(at)).flat();
const triangles = (corners: readonly number[]): string[] =>
  Array.from({ length: corners.length / 3 }, (_, at) =>
    corners.slice(at * 3, at * 3 + 3).join(),
  ).sort();

describe('a chunk of the people’s triangles — #5034', () => {
  it('has an index of 32 triangles over 56 places, every one of them used', () => {
    expect(CHUNK_INDEX.length).toBe(3 * PEOPLE_CHUNK_TRIANGLES);
    expect(CHUNK_PLACES).toBe(56);
    expect([...new Set(CHUNK_INDEX)].sort((a, b) => a - b)).toEqual(
      Array.from({ length: CHUNK_PLACES }, (_, at) => at),
    );
    // Two triangles that share an edge go along it opposite ways: neither is turned over.
    const edges = Array.from({ length: PEOPLE_CHUNK_TRIANGLES }, (_, at) => {
      const [a, b, c] = CHUNK_INDEX.slice(at * 3, at * 3 + 3);
      return [
        `${String(a)}-${String(b)}`,
        `${String(b)}-${String(c)}`,
        `${String(c)}-${String(a)}`,
      ];
    }).flat();
    expect(new Set(edges).size).toBe(edges.length);
  });

  it('draws every triangle it is given, wound as it was, and none besides', () => {
    for (const corners of [
      [...many(CHUNK_TRIOS, trio), ...many(CHUNK_LONE, alone)],
      // Two chunks, the second far from full; strips cut short; and more alone than lie alone.
      [...many(12, trio), ...trio(20).slice(0, 6), ...many(3, alone)],
      [...many(3, trio), ...many(9, alone)],
      many(1, alone),
    ]) {
      const places = chunkPlaces(corners);
      expect(places.length).toBe(chunksOf(corners.length / 3) * CHUNK_PLACES);
      expect(triangles(drawnCorners(places))).toEqual(triangles(corners));
    }
    expect(chunkPlaces([])).toEqual([]);
  });

  it('lets triangles that happen to go on from each other lie alone where strips are full', () => {
    // The last two are one strip as they are written, and there is room only for each.
    const corners = [...many(CHUNK_TRIOS, trio), ...trio(30).slice(0, 6)];
    expect(triangles(drawnCorners(chunkPlaces(corners)))).toEqual(triangles(corners));
  });

  it('refuses triangles in an order that would not fit, rather than leave one out', () => {
    expect(() => chunkPlaces(many(PEOPLE_CHUNK_TRIANGLES, alone))).toThrow(/order/);
  });
});
