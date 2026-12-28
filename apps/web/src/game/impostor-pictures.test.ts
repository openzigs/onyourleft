// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every tree's own distant picture — #5002: that a tree turning under the
 * camera is never another picture in one frame, that each tree of a kind is
 * drawn from its own, and that a kind costs one material and one texture.
 */

import { describe, expect, it } from 'vitest';

import { GlslProgram } from './glsl-program-testing';
import {
  IMPOSTOR_VIEW_OF_GLSL,
  IMPOSTOR_VIEWS_GLSL,
  withImpostors,
  type RealisticShape,
} from './three-renderer';

const FRAMES = 8;

describe('the views of a distant picture as the camera goes round it — #5002', () => {
  const program = new GlslProgram(IMPOSTOR_VIEWS_GLSL + IMPOSTOR_VIEW_OF_GLSL);
  /** How much of each of the eight views is drawn, `turn` views round. */
  const shares = (turn: number): readonly number[] => {
    const [first = -1, second = -1, share = -1] = program.call(
      'oylImpostorViews',
      turn,
      FRAMES,
    ) as readonly number[];
    const drawn = Array.from({ length: FRAMES }, () => 0);
    drawn[first] = (drawn[first] ?? NaN) + 1 - share;
    drawn[second] = (drawn[second] ?? NaN) + share;
    return drawn;
  };

  it('is the view that faces the camera alone, but near the bearing where two change places', () => {
    for (let view = 0; view < FRAMES; view += 1) {
      for (const past of [-0.29, 0, 0.29]) {
        expect(shares(view + past)[view], String(view + past)).toBe(1);
      }
    }
    expect(shares(2.5)[2]).toBeCloseTo(0.5, 9);
    expect(shares(2.5)[3]).toBeCloseTo(0.5, 9);
  });

  it('never changes a view in one step, all the way round and across the end of the strip', () => {
    // A hundredth of a view, 0.45°: what a tree 25 m off and 5 m to the side
    // turns by in a frame at 9 m/s and 30 frames a second, near enough.
    const step = 0.01;
    let before = shares(-4.2);
    let most = 0;
    for (let turn = -4.2 + step; turn < 4.2; turn += step) {
      const now = shares(turn);
      expect(now.reduce((sum, each) => sum + each)).toBeCloseTo(1, 9);
      most = Math.max(most, ...now.map((each, view) => Math.abs(each - (before[view] ?? NaN))));
      before = now;
    }
    // The steepest of the blend: a picture over two fifths of a view, eased.
    expect(most).toBeLessThan(0.04);
    // Non-vacuity: it does go from view to view.
    expect(most).toBeGreaterThan(0.02);
  });

  /** Which hashes of a hundred draw a crown at a pixel where only view `crowned` has it. */
  const drawnAt = (turn: number, crowned: number): readonly boolean[] => {
    const [first = -1, second = -1, share = -1] = program.call(
      'oylImpostorViews',
      turn,
      FRAMES,
    ) as readonly number[];
    const [here, next] = [first, second].map((view) => (view === crowned ? 1 : 0));
    return Array.from({ length: 100 }, (_, at) => {
      // The fragment's own: none of the second is read where there is none of it.
      if (share <= 0) return here === 1;
      const of = program.call(
        'oylImpostorViewOf',
        here ?? 0,
        next ?? 0,
        share,
        (at + 0.5) / 100,
      ) as number;
      return (here ?? 0) * (1 - of) + (next ?? 0) * of >= 0.5;
    });
  };

  it('changes no more than its share of the pixels only one of two views covers, midway between them too', () => {
    const step = 0.01;
    for (const [from, to] of [
      [2, 3],
      [7, 0],
      [-1, 0],
    ] as const) {
      for (const crowned of [from, to].map((view) => (view + FRAMES) % FRAMES)) {
        let before = drawnAt(from, crowned);
        const whole = before.filter(Boolean).length;
        let most = 0;
        let changed = 0;
        for (let at = 1; at <= 100; at += 1) {
          const now = drawnAt(from + at * step, crowned);
          const flipped = now.filter((each, hash) => each !== before[hash]).length;
          most = Math.max(most, flipped);
          changed += flipped;
          before = now;
        }
        const name = `view ${String(crowned)}, from ${String(from)}`;
        // Four of a hundred; with the nearer view first it is every one of them, midway.
        expect(most, name).toBeLessThanOrEqual(4);
        // And each pixel once: the view with a crown comes, or goes, and never both.
        expect(changed, name).toBe(100);
        expect(Math.abs(before.filter(Boolean).length - whole), name).toBe(100);
      }
    }
  });

  it('fades the one view into the other where both have the crown', () => {
    for (const edge of [0.1, 0.9]) {
      expect(program.call('oylImpostorViewOf', 1, 1, 0.3, edge)).toBeCloseTo(0.3, 9);
    }
    expect(program.call('oylImpostorViewOf', 1, 0, 0.3, 0.1)).toBe(1);
    expect(program.call('oylImpostorViewOf', 1, 0, 0.3, 0.9)).toBe(0);
  });
});

/** A strip of one byte a texel block, at two mip levels, as a KTX2 loader answers one. */
function strip(value: number, width = 32) {
  const state = { released: 0 };
  const level = (size: number, bytes: number) => ({
    data: new Uint8Array(bytes).fill(value),
    width: size,
    height: 4,
  });
  return {
    state,
    texture: {
      isCompressedTexture: true,
      image: { width, height: 4 },
      mipmaps: [level(width, width * 4), level(width / 2, width)],
      format: 1,
      type: 2,
      dispose: () => {
        state.released += 1;
      },
    } as never,
  };
}

const shape = (name: string, height = 8): RealisticShape => ({
  name,
  parts: [],
  extent: height,
  triangles: 0,
  height,
  pictured: { frames: FRAMES, ortho: height + 0.2, span: 0.5, unlit: true, height, width: 4 },
});

describe('the pictures of a kind of tree, joined — #5002', () => {
  it('makes one material and one texture of them, each tree’s own strip a layer of it', () => {
    const colours = [strip(3), strip(5), strip(7)];
    const normals = [strip(30), strip(50), strip(70)];
    const names = ['generated_oak_a', 'generated_oak_b', 'generated_oak_c'];
    const joined = withImpostors(
      names.map((name, at) => shape(name, 8 + at)),
      new Map(
        names.map((name, at) => [
          name,
          { strip: colours[at]?.texture as never, normals: normals[at]?.texture as never },
        ]),
      ),
    );
    expect(joined.map((each) => each.impostor?.layer)).toEqual([0, 1, 2]);
    expect(new Set(joined.map((each) => each.impostor?.material)).size).toBe(1);
    expect(new Set(joined.map((each) => each.impostor?.texture)).size).toBe(1);
    // Read as the GPU is handed it: a level's layers one after another, each its tree's bytes.
    for (const [texture, scale] of [
      [joined[0]?.impostor?.texture, 1],
      [joined[0]?.impostor?.normals, 10],
    ] as const) {
      const levels = (texture as unknown as { mipmaps: { data: Uint8Array; width: number }[] })
        .mipmaps;
      expect(levels.map(({ data, width }) => [data.length, width])).toEqual([
        [128 * 3, 32],
        [32 * 3, 16],
      ]);
      for (const { data } of levels) {
        const one = data.length / 3;
        expect(
          [0, 1, 2].map((layer) => new Set(data.slice(layer * one, (layer + 1) * one))),
        ).toEqual([3, 5, 7].map((value) => new Set([value * scale])));
      }
      expect((texture?.image as { depth?: number }).depth).toBe(3);
    }
    // And the loader's own are let go of, each once.
    expect([...colours, ...normals].map((each) => each.state.released)).toEqual([1, 1, 1, 1, 1, 1]);
    // Each tree's quad is its own size, in the layer it is drawn from.
    const quads = joined[0]?.impostor?.material.uniforms['oylTreeQuads']?.value as readonly {
      readonly x: number;
      readonly y: number;
      readonly w: number;
    }[];
    expect(quads.map(({ y, w }) => [y, w])).toEqual([
      [8.2, 8],
      [9.2, 9],
      [10.2, 10],
    ]);
    // As wide as the share of the frame the tree covers: a view is 4 by 4 here, half of it drawn.
    expect(quads[0]?.x).toBeCloseTo(4.1, 9);
  });

  it('joins only strips of one size, and leaves a shape with no picture as it was', () => {
    const plain = shape('shrub_a');
    const joined = withImpostors(
      [shape('wide_a'), shape('narrow_a'), shape('wide_b'), plain],
      new Map([
        ['wide_a', { strip: strip(1).texture }],
        ['narrow_a', { strip: strip(2, 16).texture }],
        ['wide_b', { strip: strip(3).texture }],
      ]),
    );
    const [wide, narrow, other, last] = joined;
    expect(other?.impostor?.material).toBe(wide?.impostor?.material);
    expect(narrow?.impostor?.material).not.toBe(wide?.impostor?.material);
    expect([wide, narrow, other].map((each) => each?.impostor?.layer)).toEqual([0, 0, 1]);
    expect(last).toBe(plain);
  });

  it('refuses a strip whose tree’s file does not say what is in it', () => {
    const { pictured, ...unsaid } = shape('generated_oak_a');
    expect(pictured).toBeDefined();
    expect(() =>
      withImpostors([unsaid], new Map([['generated_oak_a', { strip: strip(1).texture }]])),
    ).toThrow(/generated_oak_a: a strip whose file records no/);
  });
});
