// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { HARD_SWAP_TREE_LEVELS, REALISTIC_TREE_LEVELS } from './realistic-budget';
import { slotHash, uniformFrom } from './seeded';
import { TreeHandOver, treeSlots, writeInterval, type TreeLevels } from './tree-levels';

describe('what a level keeps of the screen — #617', () => {
  const kept = (from: number, to: number): ((h: number) => boolean) => {
    const into = new Float32Array(3);
    writeInterval(into, 0, from, to);
    const [low, high] = [into[0] ?? 0, into[1] ?? 0];
    // The shader's rule: low >= high keeps everything.
    return (h) => !(high > low) || (h >= low && h < high);
  };

  it('keeps every fragment for a tree at one level', () => {
    for (const h of [0, 0.3, 0.999]) expect(kept(0, 1)(h)).toBe(true);
  });

  it('splits the screen between a tree’s levels, exactly once each', () => {
    for (const [low, high] of [
      [0, 0.25],
      [0.5, 1],
      [0.2, 0.7],
      [0, 0],
      [1, 1],
      [0.3, 0.3],
    ] as const) {
      const levels = [kept(0, low), kept(low, high), kept(high, 1)];
      const present = [low > 0, high > low, high < 1];
      for (let h = 0; h < 1; h += 1 / 64) {
        const owners = levels.filter((keeps, at) => present[at] === true && keeps(h)).length;
        expect(owners, `[${String(low)}, ${String(high)}), hash ${String(h)}`).toBe(1);
      }
    }
  });

  it('writes a band tree’s keeps as the shader has always read them', () => {
    const into = new Float32Array(9).fill(7);
    writeInterval(into, 1, 0.25, 1);
    expect([...into]).toEqual([7, 7, 7, 0.25, 2, 0, 7, 7, 7]);
    writeInterval(into, 1, 0, 0.25);
    expect([...into]).toEqual([7, 7, 7, -1, 0.25, 0, 7, 7, 7]);
    writeInterval(into, 1, 0, 1);
    expect([...into]).toEqual([7, 7, 7, 0, 0, 0, 7, 7, 7]);
  });

  it('marks a bare tree’s middle level under its full one, and nothing else — #4860', () => {
    const written = new Float32Array(3);
    writeInterval(written, 0, 0, 0.25, true);
    expect([...written]).toEqual([-1, 1.25, 0]);
    // A whole level, and one whose upper edge is the screen’s, are as they were.
    writeInterval(written, 0, 0, 1, true);
    expect([...written]).toEqual([0, 0, 0]);
    writeInterval(written, 0, 0.5, 1, true);
    expect([...written]).toEqual([0.5, 2, 0]);
  });
});

/** A tree by a road that runs along `z`: across it and along it, metres. */
interface Tree {
  readonly x: number;
  readonly z: number;
}

/** Where a tree's split is drawn: its picture's share, and its picture's and middle mesh's. */
type Split = readonly [low: number, high: number];

const keyOf = ({ x, z }: Tree): string => `${String(x)},${String(z)}`;

/** Whether a tree is before the camera, which is 4.5 m behind a rider at `at`, and in its cone. */
function seen({ x, z }: Tree, at: number): boolean {
  const ahead = z - at + 4.5;
  return ahead > 0 && Math.abs(x) < 1.12 * ahead;
}

/**
 * One frame of the belt's own sequence, without the belt: the nearest trees
 * the rider at `at` can see are aimed, nearest first, the rest carried, and
 * the splits settled. Returns each named tree's split.
 */
function frame(
  handOver: TreeHandOver,
  trees: readonly Tree[],
  at: number,
  levels: TreeLevels = REALISTIC_TREE_LEVELS,
  nearest: 'full' | 'middle' = 'full',
): Map<string, Split> {
  const from = (tree: Tree): number => Math.hypot(tree.x, tree.z - at);
  const visible = trees.filter((tree) => seen(tree, at)).sort((a, b) => from(a) - from(b));
  const { ranked } = treeSlots(levels);
  handOver.begin(nearest);
  const entries = visible.map((tree, rank) =>
    rank < ranked
      ? handOver.aim(tree.x, tree.z, from(tree))
      : handOver.carry(tree.x, tree.z, from(tree)),
  );
  handOver.settle();
  return new Map(
    visible.map((tree, index) => {
      const entry = entries[index] ?? -1;
      return [keyOf(tree), entry < 0 ? [1, 1] : [handOver.low(entry), handOver.high(entry)]];
    }),
  );
}

const PICTURE: Split = [1, 1];
const MIDDLE: Split = [0, 1];
const FULL: Split = [0, 0];

/** How many trees of a frame submit each mesh. */
function held(splits: Iterable<Split>): { full: number; middle: number } {
  const count = { full: 0, middle: 0 };
  for (const [low, high] of splits) {
    if (high < 1) count.full += 1;
    if (high > low) count.middle += 1;
  }
  return count;
}

/** A wood either side of a road: a tree every few metres of it, 4 m to 40 m from its middle. */
function wood(seed: number, metres: number): Tree[] {
  return Array.from({ length: Math.round(metres / 4) }, (_, index) => {
    const base = slotHash(seed, index, 0);
    const side = uniformFrom(base, 1) < 0.5 ? -1 : 1;
    return { x: side * (4 + 36 * uniformFrom(base, 2)), z: 4 * index + 4 * uniformFrom(base, 3) };
  });
}

/** What a ride of `metres` past `trees` at 9 m/s and 30 frames a second did to them. */
function ride(
  trees: readonly Tree[],
  metres: number,
  levels: TreeLevels = REALISTIC_TREE_LEVELS,
): { up: number; down: number; most: number; step: number; full: number; middle: number } {
  const handOver = new TreeHandOver(levels);
  const met = { up: 0, down: 0, most: 0, step: 0, full: 0, middle: 0 };
  const changes = new Map<string, number>();
  let last = new Map<string, Split>();
  for (let at = 0; at < metres; at += 0.3) {
    const now = frame(handOver, trees, at, levels);
    const count = held(now.values());
    met.full = Math.max(met.full, count.full);
    met.middle = Math.max(met.middle, count.middle);
    for (const [key, [low, high]] of now) {
      const was = last.get(key);
      if (was === undefined) continue;
      met.step = Math.max(met.step, Math.abs(low - was[0]), Math.abs(high - was[1]));
      // By which level has the most of it: it changes level where that does.
      const before = (was[0] < 0.5 ? 1 : 0) + (was[1] < 0.5 ? 1 : 0);
      const after = (low < 0.5 ? 1 : 0) + (high < 0.5 ? 1 : 0);
      if (after === before) continue;
      if (after > before) met.up += 1;
      else met.down += 1;
      const times = (changes.get(key) ?? 0) + 1;
      changes.set(key, times);
      met.most = Math.max(met.most, times);
    }
    last = now;
  }
  return met;
}

describe('the trees along a wooded road — #5002', () => {
  const SEEDS = [11, 12, 13, 14, 15, 16];

  it('never takes a tree down a level while the rider only closes on it', () => {
    for (const seed of SEEDS) {
      const met = ride(wood(seed, 700), 600);
      // Non-vacuity: a tree every few metres, and most of them change on the way.
      expect(met.up, `seed ${String(seed)}`).toBeGreaterThan(40);
      expect(met.down, `seed ${String(seed)}`).toBe(0);
      // Its picture, the middle mesh and the full one, and no more than that.
      expect(met.most, `seed ${String(seed)}`).toBeLessThanOrEqual(2);
    }
  });

  it('takes trees down again and again where the rank decides, which is the control', () => {
    const byRank: TreeLevels = { ...REALISTIC_TREE_LEVELS, dithered: false, handOverFrames: 1 };
    const down = SEEDS.map((seed) => ride(wood(seed, 700), 600, byRank).down);
    expect(Math.min(...down)).toBeGreaterThan(5);
  });

  it('never draws more trees at a level than its slots, and fills them', () => {
    const slots = treeSlots(REALISTIC_TREE_LEVELS);
    expect(slots).toEqual({ full: 2, middle: 6, ranked: 16 });
    for (const seed of SEEDS) {
      const met = ride(wood(seed, 700), 600);
      expect(met.full).toBe(slots.full);
      expect(met.middle).toBeLessThanOrEqual(slots.middle);
      expect(met.middle).toBeGreaterThanOrEqual(slots.middle - 1);
    }
  });

  it('stays inside its slots where trees draw away from the rider and give theirs up', () => {
    const slots = treeSlots(REALISTIC_TREE_LEVELS);
    let down = 0;
    for (const seed of SEEDS) {
      const trees = wood(seed, 700);
      const handOver = new TreeHandOver(REALISTIC_TREE_LEVELS);
      let last = new Map<string, Split>();
      // Backwards through the wood: every tree in view goes further off, and nearer ones come into it.
      for (let at = 600; at > 0; at -= 0.3) {
        const now = frame(handOver, trees, at);
        const { full, middle } = held(now.values());
        expect(full, `seed ${String(seed)} at ${String(at)}`).toBeLessThanOrEqual(slots.full);
        expect(middle, `seed ${String(seed)} at ${String(at)}`).toBeLessThanOrEqual(slots.middle);
        for (const [key, [, high]] of now) if (high > (last.get(key)?.[1] ?? 1)) down += 1;
        last = now;
      }
    }
    // Non-vacuity: full meshes were given up on the way.
    expect(down).toBeGreaterThan(100);
  });

  it('moves no tree more than its share of a hand-over in one frame', () => {
    const [seed = 0] = SEEDS;
    const paced = ride(wood(seed, 700), 600);
    expect(paced.step).toBeCloseTo(1 / REALISTIC_TREE_LEVELS.handOverFrames, 9);
    // ⚠️ A number of its own, which does not follow the constant (#649): over
    // a second at 30 frames a second, the hand-over #5002 asks not to be seen.
    expect(paced.step).toBeLessThan(1 / 30);
    expect(ride(wood(seed, 700), 600, { ...REALISTIC_TREE_LEVELS, handOverFrames: 1 }).step).toBe(
      1,
    );
  });
});

describe('who holds a level — #5002', () => {
  /** `count` trees in a row `x` off the road, two metres apart, from `z` on. */
  const row = (count: number, z: number, x = 6): Tree[] =>
    Array.from({ length: count }, (_, index) => ({ x, z: z + 2 * index }));
  const splitOf = (splits: Map<string, Split>, tree: Tree | undefined): Split | undefined =>
    tree === undefined ? undefined : splits.get(keyOf(tree));

  it('starts a view’s first frame with every tree where it belongs', () => {
    const trees = row(12, 5);
    const first = frame(new TreeHandOver(REALISTIC_TREE_LEVELS), trees, 0);
    expect(trees.map((tree) => splitOf(first, tree))).toEqual([
      ...Array<Split>(2).fill(FULL),
      ...Array<Split>(6).fill(MIDDLE),
      ...Array<Split>(4).fill(PICTURE),
    ]);
  });

  it('keeps the last meshes for the trees near the rider', () => {
    // Twelve trees 70 m off: one full mesh would do them no good, and two
    // middle ones are kept for whatever comes in beside the road.
    const far = frame(new TreeHandOver(REALISTIC_TREE_LEVELS), row(12, 70), 0);
    expect(held(far.values())).toEqual({ full: 1, middle: 4 });
    const nearer = frame(new TreeHandOver(REALISTIC_TREE_LEVELS), row(12, 40), 0);
    expect(held(nearer.values())).toEqual({ full: 1, middle: 5 });
  });

  it('starts a tree that comes in beside the rider at its level, at once', () => {
    const trees = row(6, 40);
    const handOver = new TreeHandOver(REALISTIC_TREE_LEVELS);
    for (let at = 0; at < 50; at += 1) frame(handOver, trees, 0);
    const came: Tree = { x: -9, z: 6 };
    expect(splitOf(frame(handOver, [...trees, came], 0), came)).toEqual(FULL);
  });

  it('gives a mesh a passed tree frees to the nearest tree without, over the hand-over', () => {
    const trees = row(12, 5);
    const handOver = new TreeHandOver(REALISTIC_TREE_LEVELS);
    frame(handOver, trees, 0);
    // The nearest, a full one, is out of the picture; the ninth was its picture.
    let splits = frame(handOver, trees, 6);
    const step = 1 / REALISTIC_TREE_LEVELS.handOverFrames;
    expect(splits.has(keyOf(trees[0] as Tree))).toBe(false);
    // Straight to the mesh that is free, the full one: its two edges together.
    expect(splitOf(splits, trees[8])).toEqual([1 - step, 1 - step]);
    for (let at = 1; at < REALISTIC_TREE_LEVELS.handOverFrames; at += 1) {
      splits = frame(handOver, trees, 6);
    }
    expect(splitOf(splits, trees[8])).toEqual(FULL);
  });

  it('leaves a near tree at the middle mesh, and gives a full one only from 15 m', () => {
    const trees = [
      { x: 5, z: 9 },
      { x: 5, z: 11 },
      { x: 5, z: 13 },
      { x: 5, z: 24 },
    ];
    const handOver = new TreeHandOver(REALISTIC_TREE_LEVELS);
    const first = frame(handOver, trees, 0);
    expect(trees.map((tree) => splitOf(first, tree))).toEqual([FULL, FULL, MIDDLE, MIDDLE]);
    // The two nearest go, as the scatter's own frame lets a tree go.
    const left = trees.slice(2);
    let after = first;
    for (let at = 0; at < 60; at += 1) after = frame(handOver, left, 0);
    expect(left.map((tree) => splitOf(after, tree))).toEqual([MIDDLE, FULL]);
  });

  it('takes a mesh back from a tree the road has turned away from, for a nearer one', () => {
    const eight = row(8, 12);
    const handOver = new TreeHandOver(REALISTIC_TREE_LEVELS);
    // Eight trees hold every mesh; then the rider is 30 m further from them all…
    let splits = frame(handOver, eight, 0);
    expect(held(splits.values())).toEqual({ full: 2, middle: 6 });
    for (let at = 0; at < 60; at += 1) splits = frame(handOver, eight, -30);
    // …and keeps them all, for nothing nearer wants one.
    expect(held(splits.values())).toEqual({ full: 2, middle: 6 });
    // Nine do: they come in as their pictures, there being no mesh free, and
    // the far ones hand theirs over a tree at a time, never past the slots.
    const near = Array.from({ length: 9 }, (_, index) => ({ x: 6 + index / 4, z: -12 }));
    splits = frame(handOver, [...eight, ...near], -30);
    expect(near.map((tree) => splitOf(splits, tree))).toEqual(Array<Split>(9).fill(PICTURE));
    for (let at = 0; at < 600; at += 1) {
      splits = frame(handOver, [...eight, ...near], -30);
      const { full, middle } = held(splits.values());
      expect(full).toBeLessThanOrEqual(2);
      expect(middle).toBeLessThanOrEqual(6);
    }
    expect(held(near.map((tree) => splitOf(splits, tree) ?? PICTURE))).toEqual({
      full: 2,
      middle: 6,
    });
  });

  it('draws no full mesh on a rung that draws none, and takes none from it in one frame — #3282', () => {
    const trees = row(5, 5);
    const handOver = new TreeHandOver(REALISTIC_TREE_LEVELS);
    frame(handOver, trees, 0);
    let splits = frame(handOver, trees, 0, REALISTIC_TREE_LEVELS, 'middle');
    const step = 1 / REALISTIC_TREE_LEVELS.handOverFrames;
    expect(splitOf(splits, trees[0])).toEqual([0, step]);
    for (let at = 0; at < 60; at += 1) {
      splits = frame(handOver, trees, 0, REALISTIC_TREE_LEVELS, 'middle');
    }
    expect(held(splits.values())).toEqual({ full: 0, middle: 5 });
    // With no middle mesh free, a full one goes to its picture: never past the slots.
    const many = row(12, 5);
    const full = new TreeHandOver(REALISTIC_TREE_LEVELS);
    frame(full, many, 0);
    for (let at = 0; at < 60; at += 1) {
      splits = frame(full, many, 0, REALISTIC_TREE_LEVELS, 'middle');
      expect(held(splits.values()).middle).toBeLessThanOrEqual(6);
    }
    expect(held(splits.values())).toEqual({ full: 0, middle: 6 });
  });

  it('draws the hard swap by rank in every frame, which is the control', () => {
    const trees = row(9, 5);
    const splits = frame(new TreeHandOver(HARD_SWAP_TREE_LEVELS), trees, 0, HARD_SWAP_TREE_LEVELS);
    expect(trees.map((tree) => splitOf(splits, tree))).toEqual([
      ...Array<Split>(6).fill(FULL),
      ...Array<Split>(3).fill(PICTURE),
    ]);
    expect(treeSlots(HARD_SWAP_TREE_LEVELS)).toEqual({ full: 6, middle: 0, ranked: 6 });
  });

  it('forgets every tree when it is told to', () => {
    const trees = row(12, 5);
    const handOver = new TreeHandOver(REALISTIC_TREE_LEVELS);
    frame(handOver, trees, 0);
    handOver.reset();
    // As a first frame again: the trees now nearest are whole at their levels.
    const splits = frame(handOver, trees, 6);
    for (const split of splits.values()) expect([FULL, MIDDLE, PICTURE]).toContainEqual(split);
  });

  it('tells two trees at one place apart, frame to frame', () => {
    const handOver = new TreeHandOver({ ...REALISTIC_TREE_LEVELS, near: 1, middle: 0 });
    const both = (): Split[] => {
      handOver.begin('full');
      const entries = [handOver.aim(7, 0, 8), handOver.aim(7, 0, 8)];
      handOver.settle();
      return entries.map((entry) => [handOver.low(entry), handOver.high(entry)]);
    };
    expect(both()).toEqual([FULL, PICTURE]);
    expect(both()).toEqual([FULL, PICTURE]);
  });
});
