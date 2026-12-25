// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4861: which raised piece of a building is drawn, and from where —
 * `held-parts.ts`. Every building is made up here, in metres.
 */

import { describe, expect, it } from 'vitest';

import { FOOTPRINT_MAX_AREA } from './footprint-buildings';
import { heldParts, type Held, type Piece } from './held-parts';
import { finished } from './steps';

type Heights = readonly [from: number, to: number];

/** A rectangle's outline, from its west and south corner. */
const box = (x: number, z: number, wide: number, deep: number): Float32Array =>
  Float32Array.of(x, z, x + wide, z, x + wide, z + deep, x, z + deep);

function piece(
  kind: Piece['kind'],
  outline: Float32Array,
  [from, to]: Heights,
  ground = 0,
  holes: readonly Float32Array[] = [],
): Piece {
  return { kind, outline, holes, ground, base: ground + from, top: ground + to };
}

const foot = (outline: Float32Array, to: number): Piece => piece('foot', outline, [0, to]);
const raised = (outline: Float32Array, heights: Heights, ground = 0): Piece =>
  piece('raised', outline, heights, ground);
const dropped = (outline: Float32Array, heights: Heights): Piece =>
  piece('dropped', outline, heights);

const held = (...pieces: readonly (Piece | undefined)[]): (Held | undefined)[] => {
  const found = finished(heldParts(pieces));
  return pieces.flatMap((each, index) => (each?.kind === 'raised' ? [found.get(index)] : []));
};

const SHAFT = box(0, 0, 20, 20);
const CROWN = box(5, 5, 10, 10);

describe('a piece that something drawn is under — #4861', () => {
  it('is drawn as mapped, on it', () => {
    expect(held(foot(SHAFT, 60), raised(CROWN, [60, 64]))).toEqual([
      { on: 0, ground: 0, lift: 60 },
    ]);
  });

  it('is drawn as mapped where it reaches out past it: a real overhang', () => {
    const wide = box(-3, 0, 23, 20);
    expect(held(foot(SHAFT, 8), raised(wide, [8, 30]))).toEqual([{ on: 0, ground: 0, lift: 8 }]);
  });

  it('is drawn as mapped on a stem that none of the points it is read at is over', () => {
    const roof = box(0, 0, 60, 60);
    const stem = box(31.5, 32, 3, 3);
    expect(held(foot(stem, 20), raised(roof, [20, 22]))).toEqual([{ on: 0, ground: 0, lift: 20 }]);
  });

  it('is held by what most of it is over', () => {
    const pieces = [foot(box(0, 0, 6, 20), 30), foot(box(6, 0, 14, 20), 30)];
    expect(held(...pieces, raised(box(0, 0, 20, 20), [30, 34]))[0]?.on).toBe(1);
  });

  it('meets a raised one it stands on, whose ground is lower, on a slope', () => {
    const pieces = [
      // As it is planned: its floor over the highest ground under it.
      foot(SHAFT, 43.3),
      raised(box(2, 2, 16, 16), [40, 50], 1),
      raised(CROWN, [50, 54], 3),
    ];
    expect(held(...pieces)).toEqual([
      { on: 0, ground: 1, lift: 40 },
      { on: 1, ground: 1, lift: 50 },
    ]);
  });

  it('comes to the same whatever order the map gives them in', () => {
    const stack = [raised(CROWN, [60, 64]), raised(box(2, 2, 16, 16), [50, 60]), foot(SHAFT, 50)];
    expect(held(...stack)).toEqual([
      { on: 1, ground: 0, lift: 60 },
      { on: 2, ground: 0, lift: 50 },
    ]);
  });
});

describe('a piece fixed to the side of one — #4861', () => {
  const overhang = box(20, 0, 4, 20);

  it('is drawn as mapped where the map puts nothing under it', () => {
    expect(held(foot(SHAFT, 30), raised(overhang, [6, 30]))).toEqual([
      { on: 0, ground: 0, lift: 6 },
    ]);
  });

  it('is not held by the wall next door where its own lower part was dropped', () => {
    const under = dropped(box(20, 0, 20, 20), [0, 26]);
    expect(held(foot(SHAFT, 30), under, raised(overhang, [26, 30]))).toEqual([undefined]);
  });

  it('is not held by a wall it only comes up to, or touches at a corner', () => {
    expect(held(foot(SHAFT, 26), raised(overhang, [26, 30]))).toEqual([undefined]);
    expect(held(foot(SHAFT, 60), raised(box(20, 19, 10, 10), [40, 50]))).toEqual([undefined]);
  });
});

describe('a piece that nothing drawn holds — #4861', () => {
  it('is left out where the gap under it is taller than it is: a crown whose shaft was dropped', () => {
    expect(held(dropped(SHAFT, [0, 60]), raised(CROWN, [60, 64]))).toEqual([undefined]);
    // And with nothing in the map under it at all.
    expect(held(raised(CROWN, [60, 64]))).toEqual([undefined]);
  });

  it('is not held by the one lift shaft that is left of its tower', () => {
    const lift = foot(box(2, 2, 3, 3), 64);
    expect(held(dropped(SHAFT, [0, 60]), lift, raised(SHAFT, [60, 64]))).toEqual([undefined]);
    // Control: it is where that is all the map ever had under it.
    expect(held(lift, raised(SHAFT, [60, 64]))[0]?.on).toBe(0);
  });

  it('is brought down to the ground where it is as tall as the gap', () => {
    expect(held(dropped(SHAFT, [0, 7]), raised(CROWN, [7, 33]))).toEqual([
      { on: undefined, ground: 0, lift: 0 },
    ]);
    expect(held(raised(CROWN, [20, 40]))[0]?.lift).toBe(0);
    expect(held(raised(CROWN, [20, 39.9]))).toEqual([undefined]);
  });

  it('is brought down onto what is drawn under it, and not onto what is under little of it', () => {
    const tower = raised(CROWN, [40, 90]);
    expect(held(foot(SHAFT, 12), tower)).toEqual([{ on: 0, ground: 0, lift: 12 }]);
    const kiosk = foot(box(4, 4, 3, 3), 12);
    expect(held(kiosk, tower)).toEqual([{ on: undefined, ground: 0, lift: 0 }]);
  });

  it('holds what is over it once it is brought down', () => {
    const crown = raised(box(7, 7, 6, 6), [90, 94]);
    expect(held(crown, raised(CROWN, [40, 90]))).toEqual([
      { on: 1, ground: 0, lift: 90 },
      { on: undefined, ground: 0, lift: 0 },
    ]);
  });

  it('takes what is over it with it when it is left out, though a wall is beside that', () => {
    const wall = foot(box(15, 0, 10, 30), 80);
    const pieces = [
      dropped(SHAFT, [0, 60]),
      wall,
      raised(box(1, 1, 10, 10), [60, 64]),
      raised(box(1, 1, 14, 10), [64, 68]),
    ];
    expect(held(...pieces)).toEqual([undefined, undefined]);
  });

  it('is not held by the building round the courtyard it is over', () => {
    const court = piece('foot', box(-10, -10, 40, 40), [0, 60], 0, [box(1, 1, 18, 18)]);
    expect(held(court, raised(CROWN, [60, 64]))).toEqual([undefined]);
  });
});

describe('what the search may cost — #4861', () => {
  it('finds nothing to hold a piece once its work is spent, so none is left in the air', () => {
    const pieces = [foot(SHAFT, 60), raised(CROWN, [60, 64])];
    expect(finished(heldParts(pieces, 0)).get(1)).toBeUndefined();
  });

  it('looks for no piece longer than any building, and for the largest one the ride keeps', () => {
    // From one end of a tile's buffer to the other, over the crown, which is all the map has there.
    const sliver = Float32Array.of(-1_800, -1_800, -1_800, -1_780, 1_800, 1_820, 1_800, 1_800);
    expect(held(foot(sliver, 60), raised(CROWN, [60, 64]))).toEqual([undefined]);
    // A square of `FOOTPRINT_MAX_AREA`, turned by 45 degrees.
    const across = Math.sqrt(FOOTPRINT_MAX_AREA / 2);
    const largest = Float32Array.of(0, -across, across, 0, 0, across, -across, 0);
    expect(held(foot(largest, 60), raised(CROWN, [60, 64]))[0]?.on).toBe(0);
  });

  it('is put down between pieces, and looks at nothing on a town with none raised', () => {
    expect([...heldParts([foot(SHAFT, 60), undefined])]).toHaveLength(0);
    expect([...heldParts([foot(SHAFT, 60), raised(CROWN, [60, 64])])].length).toBeGreaterThan(1);
  });
});
