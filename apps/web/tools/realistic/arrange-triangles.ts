// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A body's triangles in the order its chunks are drawn in — #5034,
 * `src/game/people-chunks.ts`: strips of three, then what is left over, so
 * that the vertex shader runs 56 times a chunk and not 96. The same triangles,
 * each wound as it was, in no more chunks than they fill.
 *
 * Which triangles go in which strip is a search: strips are laid at random over
 * a triangle that is in none, and kept where they leave no more out than
 * before, or, less and less often, a few more. Seeded, so the same triangles
 * are always put in the same order. It takes seconds, so the pipeline does it
 * and a ride only reads the order ({@link chunkPlaces}).
 *
 * Pure: arrays in, arrays out.
 */

import { CHUNK_LONE, CHUNK_TRIOS, chunksOf } from '../../src/game/people-chunks';

/** Strips tried for each triangle, before the search starts again on another seed. */
const TRIES = 6_000;
/** Seeds tried before it gives up. */
const SEEDS = 12;
/** How readily a strip that leaves another triangle out is kept, at first and at last. */
const LOOSE = 0.35;
const TIGHT = 0.05;

type Three = readonly [number, number, number];

/** Numbers in `[0, 1)`, the same from the same seed (mulberry32). */
function numbersFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

/** The triangles over each edge of each, by its corners `k` and `k + 1`: more than one where cloth is doubled. */
function neighboursOf(triangles: readonly Three[]): readonly (readonly number[])[] {
  const over = new Map<string, number[]>();
  triangles.forEach((triangle, at) => {
    triangle.forEach((from, k) => {
      const edge = `${String(from)} ${String(triangle[(k + 1) % 3])}`;
      over.set(edge, [...(over.get(edge) ?? []), at]);
    });
  });
  return triangles.flatMap((triangle, at) =>
    triangle.map((from, k) =>
      (over.get(`${String(triangle[(k + 1) % 3])} ${String(from)}`) ?? []).filter(
        (other) => other !== at,
      ),
    ),
  );
}

/** The strips, one to three triangles each, that leave out no more than lie alone; or nothing. */
function strips(triangles: readonly Three[], seed: number): number[][] | undefined {
  const random = numbersFrom(seed);
  const below = (count: number): number => Math.floor(random() * count);
  const neighbours = neighboursOf(triangles);
  /** One of the triangles over an edge of one, or nothing. */
  const beside = (triangle: number, edge: number): number | undefined => {
    const there = neighbours[triangle * 3 + edge] as readonly number[];
    return there[below(there.length)];
  };
  const chunks = chunksOf(triangles.length);
  const alone = CHUNK_LONE * chunks;
  const laid: number[][] = Array.from({ length: CHUNK_TRIOS * chunks }, () => []);
  /** The strip each triangle is in, and its place among those in none. */
  const strip = new Int32Array(triangles.length).fill(-1);
  const out = triangles.map((_, at) => at);
  const outAt = Int32Array.from(out);
  const take = (triangle: number, into: number): void => {
    const [place, last] = [outAt[triangle] as number, out.pop() as number];
    if (last !== triangle) {
      out[place] = last;
      outAt[last] = place;
    }
    strip[triangle] = into;
  };
  const drop = (triangle: number): void => {
    strip[triangle] = -1;
    outAt[triangle] = out.length;
    out.push(triangle);
  };
  const most = TRIES * triangles.length;
  for (let tries = 0; tries < most && out.length > alone; tries += 1) {
    const wanted = out[below(out.length)] as number;
    // Three in a row with the wanted one among them: itself first, or one beside it.
    const start = random() < 0.5 ? wanted : beside(wanted, below(3));
    if (start === undefined) continue;
    const laying = [start];
    const over = below(3);
    const second = beside(start, over);
    if (second !== undefined) {
      laying.push(second);
      // Out by either edge but the one it was come in by.
      const last = (triangles[start] as Three)[(over + 1) % 3] as number;
      const back = (triangles[second] as Three).indexOf(last);
      const third = beside(second, (back + 1 + below(2)) % 3);
      if (third !== undefined && third !== start) laying.push(third);
    }
    if (!laying.includes(wanted)) continue;
    // Where it goes: the emptiest of a few.
    let into = below(laid.length);
    for (let other = 0; other < 5; other += 1) {
      const at = below(laid.length);
      if ((laid[at] as number[]).length < (laid[into] as number[]).length) into = at;
    }
    const gone = laid[into] as number[];
    // What it cuts of others: a strip keeps its longer end.
    const cut = new Map<number, number[]>();
    let more = gone.length - laying.length;
    for (const triangle of laying) {
      const at = strip[triangle] as number;
      if (at < 0 || at === into || cut.has(at)) continue;
      const was = laid[at] as number[];
      const first = was.findIndex((each) => laying.includes(each));
      const last = was.length - 1 - [...was].reverse().findIndex((each) => laying.includes(each));
      const kept = first >= was.length - 1 - last ? was.slice(0, first) : was.slice(last + 1);
      cut.set(at, kept);
      more += was.length - kept.length;
    }
    const loose = LOOSE + (TIGHT - LOOSE) * (tries / most);
    if (more > 0 && random() >= Math.exp(-more / loose)) continue;
    gone.forEach(drop);
    for (const [at, kept] of cut) {
      for (const triangle of laid[at] as number[]) if (!kept.includes(triangle)) drop(triangle);
      laid[at] = kept;
    }
    laid[into] = laying;
    for (const triangle of laying) take(triangle, into);
  }
  if (out.length > alone) return undefined;
  return [...laid.filter(({ length }) => length > 0), ...out.map((triangle) => [triangle])];
}

/** Three corners, from the `turn`th on: the same triangle, wound the same way. */
const turned = ([a, b, c]: Three, turn: number): Three =>
  turn === 0 ? [a, b, c] : turn === 1 ? [b, c, a] : [c, a, b];

/** A strip's corners as `people-chunks.ts` reads them: each triangle turned to go on from the last. */
function written(strip: readonly Three[]): readonly number[] {
  for (const way of [strip, [...strip].reverse()]) {
    for (let turn = 0; turn < 3; turn += 1) {
      const made = [turned(way[0] as Three, turn)];
      for (const next of way.slice(1)) {
        const [first, last] = [made[0] as Three, made.at(-1) as Three];
        const from = made.length === 1 ? first[1] : last[2];
        const on = [0, 1, 2]
          .map((each) => turned(next, each))
          .find((each) => each[0] === first[2] && each[1] === from);
        if (on === undefined) break;
        made.push(on);
      }
      if (made.length === strip.length) return made.flat();
    }
  }
  throw new Error('three triangles in a row that are no strip');
}

/** `corners`' triangles, three corners each, in the order {@link chunkPlaces} fills chunks from. */
export function arrangedTriangles(corners: ArrayLike<number>): number[] {
  const triangles = Array.from({ length: corners.length / 3 }, (_, at): Three => [
    corners[at * 3] as number,
    corners[at * 3 + 1] as number,
    corners[at * 3 + 2] as number,
  ]);
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const found = strips(triangles, seed);
    if (found === undefined) continue;
    return found
      .sort((a, b) => b.length - a.length)
      .flatMap((strip) => written(strip.map((at) => triangles[at] as Three)));
  }
  throw new Error(`${String(triangles.length)} triangles do not go into the chunks they fill`);
}
