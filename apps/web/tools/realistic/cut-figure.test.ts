// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A figure cut without coming apart — #5034, `cut-figure.ts`, on a post: a
 * closed tube of two pieces of picture, moved by two bones. What it makes of
 * the twelve people is held on the committed file (`people-body.test.ts`).
 */

import { describe, expect, it } from 'vitest';

import { cutFigure, type FigureCut, type FigureTriangle } from './cut-figure';

type Three = readonly [number, number, number];
const ROUND = 12;
const ROWS = 16;

/** A post 1.6 m high and 0.2 m through, its lower half one piece and one bone, its upper another. */
function post(extra: Partial<FigureCut> = {}): FigureCut {
  const places: Three[] = [];
  const shares: number[][] = [];
  for (let row = 0; row <= ROWS; row += 1) {
    for (let at = 0; at < ROUND; at += 1) {
      const turn = (2 * Math.PI * at) / ROUND;
      places.push([0.1 * Math.sin(turn), (1.6 * row) / ROWS, 0.1 * Math.cos(turn)]);
      shares.push(row <= ROWS / 2 ? [1, 0] : [0, 1]);
    }
  }
  const triangles: Three[] = [];
  const pieces: number[] = [];
  for (let row = 0; row < ROWS; row += 1) {
    for (let at = 0; at < ROUND; at += 1) {
      const [a, b] = [row * ROUND + at, row * ROUND + ((at + 1) % ROUND)];
      triangles.push([a, b, b + ROUND], [a, b + ROUND, a + ROUND]);
      pieces.push(...(row < ROWS / 2 ? [0, 0] : [1, 1]));
    }
  }
  return {
    places,
    shares,
    triangles,
    pieces,
    worth: triangles.map(() => 1),
    aim: 80,
    seam: 1,
    ...extra,
  };
}

/** How many triangles use each edge, by its two places. */
function edgesOf(left: readonly FigureTriangle[]): Map<string, number> {
  const edges = new Map<string, number>();
  for (const { places } of left) {
    places.forEach((a, k) => {
      const b = places[(k + 1) % 3] as number;
      const key = [Math.min(a, b), Math.max(a, b)].join();
      edges.set(key, (edges.get(key) ?? 0) + 1);
    });
  }
  return edges;
}

const heightsOf = ({ places }: FigureCut, left: readonly FigureTriangle[]): number[] =>
  left.flatMap((each) => each.places.map((at) => (places[at] as Three)[1]));

describe('a figure cut to a few triangles — #5034', () => {
  it('leaves no more than it was asked to, out of the corners that were there', () => {
    const figure = post();
    expect(figure.triangles.length).toBe(384);
    const left = cutFigure(figure);
    expect(left.length).toBeLessThanOrEqual(80);
    expect(left.length).toBeGreaterThan(70);
    for (const { was, places } of left) {
      expect(new Set(places).size).toBe(3);
      expect(figure.triangles[was]).toBeDefined();
      for (const at of places) expect(figure.places[at]).toBeDefined();
    }
    // The same every time: the pipeline compares bytes.
    expect(cutFigure(figure)).toEqual(left);
  });

  it('comes apart nowhere: every edge but the two ends’ is still between two triangles', () => {
    const figure = post();
    const left = cutFigure(figure);
    const open = [...edgesOf(left)].filter(([, count]) => count !== 2);
    for (const [edge, count] of open) {
      expect(count).toBe(1);
      const heights = edge.split(',').map((at) => (figure.places[Number(at)] as Three)[1]);
      expect([0, 1.6]).toContain(heights[0]);
      expect(heights[1]).toBe(heights[0]);
    }
    expect(open.length).toBeGreaterThan(5);
    // And it is as tall as it was.
    const heights = heightsOf(figure, left);
    expect([Math.min(...heights), Math.max(...heights)]).toEqual([0, 1.6]);
  });

  it('keeps the edge between two pieces of the picture where it was, and each piece on its side', () => {
    const figure = post();
    const left = cutFigure(figure);
    for (const { was, places } of left) {
      const middle = places.reduce((sum, at) => sum + (figure.places[at] as Three)[1], 0) / 3;
      if (figure.pieces[was] === 0) expect(middle).toBeLessThan(0.85);
      else expect(middle).toBeGreaterThan(0.75);
    }
    expect(new Set(left.map(({ was }) => figure.pieces[was]))).toEqual(new Set([0, 1]));
  });

  it('turns no triangle over', () => {
    // The same post laid flat, a ring about its lower end: it faces one way, and any
    // corner may go to any other for nothing, but for those that would fold it.
    const { places: post3, ...rest } = post();
    const places = post3.map(([x, y, z]): Three => {
      const out = 1 + 10 * y * (1 + 0.4 * Math.sin(5 * Math.atan2(x, z)));
      return [x * out, 0, z * out];
    });
    const upward = (of: readonly number[]): number => {
      const [a, b, c] = of.map((at) => places[at] as Three) as [Three, Three, Three];
      return (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    };
    // Non-vacuity: all of it one way before.
    const way = Math.sign(upward(rest.triangles[0] ?? []));
    expect(rest.triangles.every((each) => Math.sign(upward(each)) === way)).toBe(true);
    for (const aim of [200, 100, 50]) {
      const left = cutFigure({ ...rest, places, aim });
      expect(left.length).toBeGreaterThan(20);
      for (const each of left) expect(upward(each.places) * way).toBeGreaterThan(0);
    }
  });

  it('spends more where a shape is worth more', () => {
    const upper = (worth: number): number => {
      const figure = post();
      const left = cutFigure({
        ...figure,
        aim: 120,
        worth: figure.pieces.map((piece) => (piece === 1 ? worth : 1)),
        // A shape with something to lose: the post, bent into a wave.
        places: figure.places.map(([x, y, z]): Three => [x + 0.03 * Math.sin(y * 24), y, z]),
      });
      return left.filter(({ was }) => figure.pieces[was] === 1).length;
    };
    expect(upper(6)).toBeGreaterThan(upper(1) + 5);
  });
});
