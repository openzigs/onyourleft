// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4861: which raised piece of a building is drawn, and from where —
 * `held-parts.ts`. Every building is made up here, in metres.
 */

import { describe, expect, it } from 'vitest';

import { FOOTPRINT_MAX_AREA } from './footprint-buildings';
import { heldParts, type Held, type Piece } from './held-parts';
import { finished, type Steps } from './steps';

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

  it('is counted from its own ground, and from its holder’s floor where either is on a slope', () => {
    // The holder's floor is 3 m over the ground under the crown.
    const shaft: Piece = { ...foot(SHAFT, 53), level: 3 };
    const crown = raised(CROWN, [50, 54], 1);
    const grounds = (...pieces: readonly Piece[]): (number | undefined)[] =>
      held(...pieces).map((each) => each?.ground);
    expect(grounds(shaft, crown)).toEqual([1]);
    expect(grounds({ ...shaft, steep: true }, crown)).toEqual([3]);
    expect(grounds(shaft, { ...crown, steep: true })).toEqual([3]);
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

describe('a piece fixed to the side of another raised one — #4871', () => {
  it('is not held in the air by a piece that was itself brought down', () => {
    // The two halves of one tower, over nothing.
    const halves = [raised(box(0, 0, 10, 20), [15, 60]), raised(box(10, 0, 10, 20), [15, 60])];
    const down = { on: undefined, ground: 0, lift: 0 };
    expect(held(...halves)).toEqual([down, down]);
    // Nor by one brought down onto a lower building.
    const low = foot(box(0, 0, 10, 20), 12);
    expect(held(low, ...halves)).toEqual([{ on: 0, ground: 0, lift: 12 }, down]);
  });

  it('is held by one that stands as mapped on what was brought down', () => {
    const tower = raised(box(0, 0, 10, 20), [15, 60]);
    const upper = raised(box(0, 0, 10, 20), [60, 80]);
    const beside = raised(box(10, 0, 4, 20), [62, 80]);
    expect(held(tower, upper, beside)).toEqual([
      { on: undefined, ground: 0, lift: 0 },
      { on: 0, ground: 0, lift: 60 },
      { on: 1, ground: 0, lift: 62 },
    ]);
  });

  it('is held up to 50 m from the building on the ground, and no further', () => {
    // A bridge in pieces of 10 m, out from a wall and over nothing.
    const bridge = Array.from({ length: 10 }, (_, at) =>
      raised(box(20 + at * 10, 0, 10, 4), [20, 24]),
    );
    const on = held(foot(SHAFT, 60), ...bridge).map((each) => each?.on);
    expect(on.slice(0, 6)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(on.slice(6)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('reaches those 50 m from the nearest building it is joined to, in whatever order the map lists them — #4882', () => {
    const far = foot(SHAFT, 60);
    // Beside the bridge's fifth piece, and nothing else of it.
    const nearest = foot(box(60, 4, 10, 20), 60);
    const bridge = Array.from({ length: 7 }, (_, at) =>
      raised(box(20 + at * 10, 0, 10, 4), [20, 24]),
    );
    const heldOf = (pieces: readonly Piece[]): number =>
      held(...pieces).filter((each) => each?.lift === 20).length;
    // The last piece is 60 m from the far building and 10 from the nearest.
    expect(heldOf([far, ...bridge])).toBe(6);
    expect(
      [
        [far, nearest, ...bridge],
        [nearest, far, ...bridge],
        [far, ...bridge, nearest],
        [nearest, ...bridge, far],
        [...bridge, far, nearest],
        [...bridge, nearest, far],
      ].map(heldOf),
    ).toEqual([7, 7, 7, 7, 7, 7]);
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

/** The most of `reads()` between two places `steps` can be put down, and all of them. */
function readsOf(steps: Steps<unknown>, reads: () => number): { longest: number; all: number } {
  let longest = 0;
  let before = reads();
  const from = before;
  for (let done = false; !done;) {
    done = steps.next().done === true;
    longest = Math.max(longest, reads() - before);
    before = reads();
  }
  return { longest, all: before - from };
}

/**
 * Counted by what the search reads, and not by the clock or by its own count
 * of its work: what it does not count itself is the fault this looks for.
 */
describe('how long one step of the search is, whatever the map says — #4871', () => {
  /** Wide pieces over one another, over many low buildings that none of them stands on. */
  const plates = [
    ...Array.from({ length: 12 }, (_, at) => raised(box(at, 0, 100, 100), [40, 45])),
    ...Array.from({ length: 300 }, (_, at) =>
      foot(box(12 + (at % 20) * 4, Math.floor(at / 20) * 6, 3, 5), 30),
    ),
  ];
  const plateReads = (workPerPiece?: number): ReturnType<typeof readsOf> => {
    let reads = 0;
    const counted = new Proxy(plates, {
      get(pieces, key) {
        reads += 1;
        return Reflect.get(pieces, key) as unknown;
      },
    });
    return readsOf(heldParts(counted, workPerPiece), () => reads);
  };

  it('is short where each of many pieces asks a wide one again what holds it', () => {
    const { longest, all } = plateReads(Number.POSITIVE_INFINITY);
    // Control: the square of the low ones, which was one step.
    expect(all).toBeGreaterThan(2_000_000);
    expect(longest).toBeLessThan(100_000);
  });

  it('takes the asking from the pool, so a town of them ends', () => {
    expect(plateReads().all).toBeLessThan(300_000);
  });

  it('is short where a wide piece with a long outline meets many', () => {
    const hole = Float32Array.from({ length: 4_000 }, (_, at) => {
      const turn = (Math.floor(at / 2) / 2_000) * 2 * Math.PI;
      return 50 + 2 * (at % 2 === 0 ? Math.cos(turn) : Math.sin(turn));
    });
    let reads = 0;
    const wide: Piece = {
      ...raised(box(0, 0, 100, 100), [40, 45]),
      get holes() {
        reads += 1;
        return [hole];
      },
    };
    const small = Array.from({ length: 150 }, (_, at) =>
      raised(box((at % 15) * 6, Math.floor(at / 15) * 8, 5, 5), [30, 40]),
    );
    const { longest, all } = readsOf(
      heldParts([...small, wide], Number.POSITIVE_INFINITY),
      () => reads,
    );
    expect(all).toBeGreaterThan(5_000);
    expect(longest).toBeLessThan(1_000);
  });

  it('is short where a map has raised pieces and nothing else', () => {
    let reads = 0;
    const pieces = Array.from({ length: 3_000 }, (_, at): Piece => {
      const outline = box((at % 60) * 40, Math.floor(at / 60) * 40, 5, 5);
      return {
        ...raised(outline, [30, 40]),
        get outline() {
          reads += 1;
          return outline;
        },
      };
    });
    const { longest, all } = readsOf(heldParts(pieces), () => reads);
    expect(all).toBeGreaterThan(8_000);
    expect(longest).toBeLessThan(3_000);
  });

  it('looks at 1,024 of what a piece touches', () => {
    const low = Array.from({ length: 1_024 }, (_, at) =>
      foot(box((at % 32) * 3, Math.floor(at / 32) * 3, 2, 2), 10),
    );
    const roof = raised(box(0, 0, 100, 100), [40, 45]);
    const under = foot(box(0, 0, 99, 99), 40);
    expect(held(under, ...low, roof)[0]?.on).toBe(0);
    expect(held(...low, under, roof)).toEqual([undefined]);
  });

  it('and at 1,024 of what touches a piece listed after them — #4882', () => {
    // Small rooms on one wide hall, none touching another.
    const rooms = (count: number): readonly Piece[] =>
      Array.from({ length: count }, (_, at) =>
        raised(box((at % 32) * 3, Math.floor(at / 32) * 3, 2, 2), [40, 45]),
      );
    const hall = foot(box(0, 0, 99, 99), 40);
    const leftOut = (count: number): number =>
      held(...rooms(count), hall).filter((each) => each === undefined).length;
    expect(leftOut(1_024)).toBe(0);
    expect(leftOut(1_030)).toBe(6);
  });
});
