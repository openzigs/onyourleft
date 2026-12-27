// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `three-renderer.ts` §`FilmGate` — #4937: what it draws for a film frame, in
 * what order, from where, and what it leaves as it found it.
 *
 * ⚠️ Nothing here names the rendering library (`three-seam.test.ts`). The
 * renderer records what it is asked, as `edge-smoothing.test.ts`'s does; what
 * the GPU then averages is `film.browser.spec.ts`'s.
 */

import { describe, expect, it } from 'vitest';

import { filmSample } from './capture-film';
import type { FilmExposure, FilmLens } from './port';
import { filmDrawTarget, FilmGate } from './three-renderer';

type Draw = Parameters<FilmGate['draw']>;
type Target = ReturnType<typeof filmDrawTarget>;

const LENS: FilmLens = { fieldOfViewDegrees: 30, focusMetres: 4, apertureMetres: 0.01, light: 1 };
const world = {} as Draw[1];

/** A camera that writes down how it was set, looking along -Z from (1, 2, 3). */
function aCamera(): { camera: Draw[2]; at: () => number[]; offsets: (number[] | undefined)[] } {
  const offsets: (number[] | undefined)[] = [];
  const at = [1, 2, 3];
  const vector = {
    copy: (from: { x: number; y: number; z: number }) => {
      at.splice(0, 3, from.x, from.y, from.z);
      return vector;
    },
    addScaledVector: (along: { x: number; y: number; z: number }, by: number) => {
      at.splice(0, 3, vector.x + along.x * by, vector.y + along.y * by, vector.z + along.z * by);
      return vector;
    },
    get x() {
      return at[0] as number;
    },
    get y() {
      return at[1] as number;
    },
    get z() {
      return at[2] as number;
    },
  };
  type Axis = { set: (x: number, y: number, z: number) => void };
  const camera = {
    fov: 0,
    position: vector,
    matrixWorld: {
      extractBasis: (x: Axis, y: Axis, z: Axis) => {
        x.set(1, 0, 0);
        y.set(0, 1, 0);
        z.set(0, 0, 1);
      },
    },
    updateMatrixWorld: () => undefined,
    updateProjectionMatrix: () => undefined,
    setViewOffset: (...offset: number[]) => offsets.push(offset),
    clearViewOffset: () => offsets.push(undefined),
  } as unknown as Draw[2];
  return { camera, at: () => [...at], offsets };
}

function recorded(seen: () => number[], size: [number, number] = [640, 360]) {
  const calls: string[] = [];
  const from: number[][] = [];
  const read: number[][] = [];
  const exposures: number[] = [];
  let bound: Target | null = null;
  const state = { failWorld: false };
  const renderer = {
    autoClear: true,
    toneMappingExposure: 0.8,
    getDrawingBufferSize: (into: { set: (x: number, y: number) => unknown }) => into.set(...size),
    setRenderTarget: (target: Target | null) => {
      bound = target;
    },
    render: (scene: { children?: { material: { name: string } }[] }) => {
      const into = bound === null ? 'canvas' : `${String(bound.width)}x${String(bound.height)}`;
      const clearing = renderer.autoClear ? ' cleared' : '';
      if ((scene as unknown) === world) {
        if (state.failWorld) throw new Error('a frame that throws');
        from.push(seen());
        exposures.push(renderer.toneMappingExposure);
        calls.push(`world ${into}${clearing}`);
      } else {
        calls.push(`${scene.children?.[0]?.material.name ?? '?'} ${into}${clearing}`);
      }
    },
    readRenderTargetPixels: (_: Target, ...rest: number[]) => read.push(rest.slice(0, 4)),
  };
  return {
    renderer: renderer as unknown as Draw[0],
    plain: renderer,
    calls,
    from,
    read,
    exposures,
    state,
  };
}

function gate(size?: [number, number]) {
  const lens = aCamera();
  const on = recorded(lens.at, size);
  const film = new FilmGate();
  const draw = (exposure?: FilmExposure, through = LENS): void => {
    film.draw(on.renderer, world, lens.camera, { lens: through, rider: { x: 0, z: 0 }, exposure });
  };
  return { ...lens, ...on, film, draw };
}

describe('the target a film frame’s draws are made in — #4937', () => {
  it('is marked so that three tones and fogs it as the canvas — #703’s fog table — and is deeper', () => {
    const target = filmDrawTarget(64, 36);
    expect((target as { isXRRenderTarget?: boolean }).isXRRenderTarget).toBe(true);
    expect(target.texture.colorSpace).toBe('srgb');
    // three's `HalfFloatType`, by value: sixteen bits a channel, not eight.
    expect(target.texture.type).toBe(1016);
    expect(target.texture.internalFormat).toBe('RGBA16F');
  });
});

describe('a film frame — #4937', () => {
  it('is every draw added to one frame, which is written out after the last alone', () => {
    const { draw, calls, film, renderer, read } = gate();
    draw({ first: 0, draws: 2, of: 4 });
    expect(calls).toEqual([
      'world 648x368 cleared',
      'oyl-film-expose 640x360 cleared',
      'world 648x368 cleared',
      'oyl-film-expose 640x360',
    ]);
    expect(film.read(renderer)).toBeUndefined();
    calls.length = 0;
    draw({ first: 2, draws: 2, of: 4 });
    expect(calls).toEqual([
      'world 648x368 cleared',
      'oyl-film-expose 640x360',
      'world 648x368 cleared',
      'oyl-film-expose 640x360',
      'oyl-film-develop 960x360 cleared',
    ]);
    // Six bytes a pixel.
    expect(film.read(renderer)).toHaveLength(640 * 360 * 6);
    expect(read).toEqual([[0, 0, 960, 360]]);
    // And the next frame starts from nothing.
    draw({ first: 0, draws: 1, of: 4 });
    expect(film.read(renderer)).toBeUndefined();
    expect(calls.at(-1)).toBe('oyl-film-expose 640x360 cleared');
  });

  it('refuses a draw that is not the next: a moment lost is a frame that is too dark', () => {
    const { draw } = gate();
    draw({ first: 0, draws: 2, of: 6 });
    expect(() => {
      draw({ first: 4, draws: 2, of: 6 });
    }).toThrow(/draw 4 came after 2/u);
  });

  it('is seen from each draw’s own place on the lens, and leaves the camera where it was', () => {
    const { draw, from, at, offsets, camera } = gate();
    draw({ first: 0, draws: 1, of: 3 });
    draw({ first: 1, draws: 2, of: 3 });
    expect(camera.fov).toBe(30);
    from.forEach((eye, index) => {
      const { lensX, lensY } = filmSample(index);
      expect(eye[0]).toBeCloseTo(1 + lensX * 0.01, 12);
      expect(eye[1]).toBeCloseTo(2 + lensY * 0.01, 12);
      expect(eye[2]).toBe(3);
    });
    expect(at()).toEqual([1, 2, 3]);
    expect(offsets.at(-1)).toBeUndefined();
  });

  it('moves its draws over every pixel of an eight by eight square, on a picture of its own size', () => {
    const { draw, offsets } = gate();
    draw({ first: 0, draws: 64, of: 64 }, { ...LENS, apertureMetres: 0 });
    const squares = new Set<string>();
    offsets.slice(0, 64).forEach((offset, index) => {
      const [fullWidth, fullHeight, x, y, width, height] = offset as number[];
      expect([fullWidth, fullHeight, width, height]).toEqual([640, 360, 648, 368]);
      const { pixelX, pixelY } = filmSample(index);
      squares.add(
        `${String(Math.round(pixelX - (x as number)))},${String(Math.round(pixelY - (y as number)))}`,
      );
    });
    expect(squares.size).toBe(64);
  });

  it('lets the lens’s own light in, and leaves the ride’s exposure as it was', () => {
    const { draw, exposures, plain } = gate();
    draw({ first: 0, draws: 2, of: 2 }, { ...LENS, light: 2 });
    expect(exposures).toEqual([1.6, 1.6]);
    expect(plain.toneMappingExposure).toBe(0.8);
  });

  it('draws once to the canvas where it is no draw of a film frame', () => {
    const { draw, calls } = gate();
    draw();
    expect(calls).toEqual(['world canvas cleared']);
  });

  it('puts back what it changed when a draw throws', () => {
    const { draw, plain, state, at, offsets } = gate();
    plain.autoClear = false;
    state.failWorld = true;
    expect(() => {
      draw({ first: 0, draws: 1, of: 1 }, { ...LENS, light: 2 });
    }).toThrow('a frame that throws');
    expect(plain.autoClear).toBe(false);
    expect(plain.toneMappingExposure).toBe(0.8);
    expect(at()).toEqual([1, 2, 3]);
    expect(offsets.at(-1)).toBeUndefined();
  });

  it('refuses an odd width, whose rows would not be whole texels', () => {
    const { draw } = gate([641, 360]);
    expect(() => {
      draw({ first: 0, draws: 1, of: 1 });
    }).toThrow(/even number of pixels wide/u);
  });
});
