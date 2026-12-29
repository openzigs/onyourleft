// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How a chunk of the people's triangles shares its vertices — #5034.
 *
 * One instanced draw has one index for every instance, and no two chunks of a
 * body are joined up alike. So the index is a shape every chunk is cut to
 * (`tools/realistic/arrange-triangles.ts`): {@link CHUNK_TRIOS} strips of three
 * triangles, five places each, and {@link CHUNK_LONE} triangles alone. Three
 * triangles in a row are always the same shape, so nearly any piece of a body
 * is made of them; longer strips are not, and would leave chunks unfilled.
 *
 * A chunk is therefore {@link CHUNK_PLACES} places, each the vertex it is, and
 * the vertex shader runs once a place: 56 times for 32 triangles, where it ran
 * 96 times without an index. The chunks of the shipped bodies have 42 different
 * vertices on average, which is the least any index could do.
 *
 * Pure, and names no rendering library.
 */

import { PEOPLE_CHUNK_TRIANGLES } from './people-body';

/** Strips of three triangles in a chunk: **10**. */
export const CHUNK_TRIOS = 10;
/** Triangles on their own in a chunk: **2**. */
export const CHUNK_LONE = PEOPLE_CHUNK_TRIANGLES - 3 * CHUNK_TRIOS;

/** Places in a strip of three. */
const TRIO_PLACES = 5;
/** Vertices a chunk names, and runs of the vertex shader it costs: **56**. */
export const CHUNK_PLACES = TRIO_PLACES * CHUNK_TRIOS + 3 * CHUNK_LONE;

/** The places of a strip's three triangles, each wound the one way. */
const TRIO = [0, 1, 2, 2, 1, 3, 2, 3, 4] as const;

/** The place each corner of a chunk is at, three a triangle: the index every instance shares. */
export const CHUNK_INDEX: readonly number[] = [
  ...Array.from({ length: CHUNK_TRIOS }, (_, trio) =>
    TRIO.map((place) => trio * TRIO_PLACES + place),
  ).flat(),
  ...Array.from({ length: 3 * CHUNK_LONE }, (_, at) => TRIO_PLACES * CHUNK_TRIOS + at),
];

/** How many chunks so many triangles take. */
export function chunksOf(triangles: number): number {
  return Math.ceil(triangles / PEOPLE_CHUNK_TRIANGLES);
}

/**
 * The places of the chunks that draw `corners`, three a triangle, in as few
 * chunks as they fill. Strips are found where they are written one triangle
 * after the next, as {@link CHUNK_INDEX} has them, which is how the pipeline
 * leaves them: nothing is searched for. What a chunk has left over is drawn as
 * triangles of no size. Throws where they do not fit.
 */
export function chunkPlaces(corners: ArrayLike<number>): number[] {
  const of = (at: number): number => corners[at] as number;
  /** Whether the triangle after `at` goes on as the `nth` of a strip there. */
  const goesOn = (at: number, nth: 1 | 2): boolean => {
    const next = at + nth * 3;
    if (next + 2 >= corners.length) return false;
    return nth === 1
      ? of(next) === of(at + 2) && of(next + 1) === of(at + 1)
      : of(next) === of(at + 2) && of(next + 1) === of(at + 5);
  };
  const strips: number[][] = [];
  const lone: number[][] = [];
  for (let at = 0; at < corners.length;) {
    const long = !goesOn(at, 1) ? 1 : !goesOn(at, 2) ? 2 : 3;
    (long === 1 ? lone : strips).push(
      Array.from({ length: long * 3 }, (_, corner) => of(at + corner)),
    );
    at += long * 3;
  }
  const chunks = chunksOf(corners.length / 3);
  strips.sort((a, b) => b.length - a.length);
  // Triangles that happen to go on from one another may as well lie alone.
  while (strips.length > CHUNK_TRIOS * chunks && lone.length < CHUNK_LONE * chunks) {
    const last = strips.pop() as number[];
    for (let at = 0; at < last.length; at += 3) lone.push(last.slice(at, at + 3));
  }
  strips.push(...lone.splice(CHUNK_LONE * chunks));
  if (strips.length > CHUNK_TRIOS * chunks) {
    throw new Error('the triangles are not in the order a chunk is drawn in');
  }
  const places: number[] = [];
  for (let chunk = 0; chunk < chunks; chunk += 1) {
    const spare = (strips[chunk * CHUNK_TRIOS] ?? lone[chunk * CHUNK_LONE] ?? [0])[0] as number;
    for (let trio = 0; trio < CHUNK_TRIOS; trio += 1) {
      const [a = spare, b = spare, c = spare, , , d = c, , , e = d] =
        strips[chunk * CHUNK_TRIOS + trio] ?? [];
      places.push(a, b, c, d, e);
    }
    for (let at = 0; at < CHUNK_LONE; at += 1) {
      places.push(...(lone[chunk * CHUNK_LONE + at] ?? [spare, spare, spare]));
    }
  }
  return places;
}

/** The corners of the triangles `places` draws, three each: those of no size are nobody's. */
export function drawnCorners(places: ArrayLike<number>): number[] {
  const drawn: number[] = [];
  for (let first = 0; first < places.length; first += CHUNK_PLACES) {
    for (let at = 0; at < CHUNK_INDEX.length; at += 3) {
      const [a, b, c] = [0, 1, 2].map(
        (corner) => places[first + (CHUNK_INDEX[at + corner] as number)] as number,
      ) as [number, number, number];
      if (a !== b && b !== c && c !== a) drawn.push(a, b, c);
    }
  }
  return drawn;
}
