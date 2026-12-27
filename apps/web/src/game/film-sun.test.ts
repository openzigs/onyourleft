// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `three-renderer.ts` §`FilmSun` — #4962: what a film shot's shadow map is
 * drawn of and from where, and what it leaves as it found it. That it is made
 * at all is part of it: three's own shader is taught to read the map there,
 * and a three whose shader has moved is an error there.
 *
 * ⚠️ Nothing here names the rendering library (`three-seam.test.ts`). The
 * renderer records what it is asked, as `film-gate.test.ts`'s does; what the
 * GPU then shades is `film.browser.spec.ts`'s.
 */

import { describe, expect, it } from 'vitest';

import { FILM_SHADE, filmSunSpread, filmSunToward } from './film-light';
import { FilmSun } from './three-renderer';

type Cast = Parameters<FilmSun['cast']>;
type Point = readonly [number, number, number];

const TOWARD = filmSunToward({ elevationDegrees: 20, bearingDegrees: 250 });
const SUNLIGHT = { ...TOWARD, ambient: 0.4, direct: 0.6 } as Cast[3]['toward'];

/** Column-major, as three keeps one. */
type Elements = ArrayLike<number>;

function times(a: Elements, b: Elements): number[] {
  return Array.from({ length: 16 }, (_, at) =>
    [0, 1, 2, 3].reduce(
      (sum, k) => sum + (a[(at % 4) + k * 4] as number) * (b[Math.floor(at / 4) * 4 + k] as number),
      0,
    ),
  );
}

/** A matrix that can only be written as `FilmSun` writes one. */
function aMatrix() {
  const matrix = {
    elements: [] as number[],
    set: (...rows: number[]) => {
      matrix.elements = rows.map((_, at) => rows[(at % 4) * 4 + Math.floor(at / 4)] as number);
      return matrix;
    },
    multiply: (by: { elements: Elements }) => {
      matrix.elements = times(matrix.elements, by.elements);
      return matrix;
    },
  };
  return matrix;
}

function stage(maxTextureSize = 16_384) {
  const drawn: { at: number[]; map: unknown; background: unknown; receives: boolean }[] = [];
  const state = { fail: false };
  const own = { name: 'what was bound before' };
  let bound: unknown = own;
  const mesh = { isMesh: true, receiveShadow: false };
  const group = { isMesh: false };
  const scene = {
    background: 'the sky',
    traverse: (visit: (object: unknown) => void) => {
      visit(group);
      visit(mesh);
    },
  };
  const matrix = aMatrix();
  const sun = { castShadow: false, shadow: { map: 'an old one' as unknown, matrix, bias: 0 } };
  const renderer = {
    capabilities: { maxTextureSize },
    shadowMap: { enabled: false, autoUpdate: true },
    getRenderTarget: () => bound,
    setRenderTarget: (target: unknown) => {
      bound = target;
    },
    clear: () => undefined,
    render: () => {
      if (state.fail) throw new Error('a draw that throws');
      const { x, y, z, w } = (bound as { viewport: Record<'x' | 'y' | 'z' | 'w', number> })
        .viewport;
      drawn.push({
        at: [x, y, z, w],
        map: sun.shadow.map,
        background: scene.background,
        receives: mesh.receiveShadow,
      });
    },
  };
  const film = new FilmSun();
  const cast = ([x, y, z]: Point = [0, 0, 0], moment = 0): void => {
    film.cast(renderer as never, scene as never, sun as never, {
      toward: SUNLIGHT,
      middle: { x, y, z },
      moment,
    });
  };
  /** Where a point of the world is on the wide part of the map, and how far from the sun, each 0 to 1. */
  const on = ([x, y, z]: Point): Point => {
    const m = matrix.elements;
    return [0, 1, 2].map(
      (row) =>
        (m[row] as number) * x +
        (m[row + 4] as number) * y +
        (m[row + 8] as number) * z +
        (m[row + 12] as number),
    ) as unknown as Point;
  };
  return { cast, on, drawn, state, scene, sun, renderer, group, own, bound: () => bound };
}

describe('a film shot’s shadow map — #4962', () => {
  it('is the scene itself, twice, side by side in one texture, with no sky and no shadow in it yet', () => {
    const { cast, drawn, scene, sun, renderer, group, own, bound } = stage();
    cast();
    expect(drawn.map(({ at }) => at)).toEqual([
      [0, 0, 8192, 8192],
      [8192, 0, 4096, 4096],
    ]);
    for (const { map, background, receives } of drawn) {
      // A program that read the map it is drawn into would read nothing.
      expect(map).toBeNull();
      expect(background).toBeNull();
      expect(receives).toBe(true);
    }
    expect(sun.castShadow).toBe(true);
    expect((sun.shadow.map as { width: number }).width).toBe(12_288);
    // three draws no map of its own over it.
    expect(renderer.shadowMap).toEqual({ enabled: true, autoUpdate: false });
    expect(scene.background).toBe('the sky');
    expect(bound()).toBe(own);
    expect(group).toEqual({ isMesh: false });
  });

  it('is half the size on a machine that takes no texture so wide', () => {
    const { cast, drawn, sun } = stage(8192);
    cast();
    expect(drawn.map(({ at }) => at)).toEqual([
      [0, 0, 4096, 4096],
      [4096, 0, 2048, 2048],
    ]);
    expect((sun.shadow.map as { width: number }).width).toBe(6144);
  });

  it('puts back what it found when the draw throws', () => {
    const { cast, scene, state, own, bound } = stage();
    state.fail = true;
    expect(() => {
      cast();
    }).toThrow('a draw that throws');
    expect(scene.background).toBe('the sky');
    expect(bound()).toBe(own);
  });

  it('looks from the sun at what the shot is of: what stands sunward of a thing is over it, and nearer', () => {
    const { cast, on } = stage();
    const middle: Point = [40, 3, -20];
    cast(middle);
    const [x, y, depth] = on(middle);
    expect(x).toBeCloseTo(0.5, 3);
    expect(y).toBeCloseTo(0.5, 3);
    // Ten metres up the sun's own direction, from where this moment sees the sun.
    const up = on([
      middle[0] + 10 * TOWARD.x,
      middle[1] + 10 * TOWARD.y,
      middle[2] + 10 * TOWARD.z,
    ]);
    const { right, up: rise } = filmSunSpread(0);
    const slip = (10 * Math.hypot(right, rise)) / (2 * FILM_SHADE.wideMetres);
    expect(Math.hypot(up[0] - x, up[1] - y)).toBeCloseTo(slip, 5);
    expect(up[2]).toBeCloseTo(depth - 10 / (2 * FILM_SHADE.depthMetres), 4);
    // And its edge is as far off as the module says.
    const aside = on([middle[0] + 100, middle[1], middle[2]]);
    expect(Math.hypot(aside[0] - x, aside[1] - y)).toBeLessThan(0.5);
  });

  it('moves by whole texels, so the shade of what stands still does not crawl', () => {
    const { cast, on } = stage();
    const post: Point = [5, 2, 7];
    cast([0, 0, 0]);
    const before = on(post);
    let moved = 0;
    for (const along of [0.011, 0.37, 1.234]) {
      cast([along, 0, along / 2]);
      const after = on(post);
      for (const axis of [0, 1] as const) {
        const texels = (after[axis] - before[axis]) * FILM_SHADE.wideTexels;
        expect(Math.abs(texels - Math.round(texels))).toBeLessThan(0.01);
        moved += Math.abs(Math.round(texels));
      }
    }
    expect(moved).toBeGreaterThan(10);
  });
});
