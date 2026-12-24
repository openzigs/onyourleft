// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `three-renderer.ts` §`StoredWindow` and §`lightAsPlaced` — #4641: what of a
 * file reaches the textures and the shaded programs, and which programs read
 * it. A whole view drawing with it is `realistic-textures.test.ts` §"#4641";
 * what the GPU then draws is `game.browser.spec.ts` §"#4682".
 *
 * ⚠️ Nothing here names the rendering library (`three-seam.test.ts`).
 */

import { afterEach, describe, expect, it } from 'vitest';

import { LIGHT_BLOCK_SQUARES, type StoredSquare } from './light-file';
import { LIGHT_WINDOW_SQUARES, storedLightBytes } from './stored-light';
import { STORED_SUN, storedFile, storedIndex, storedSquare } from './stored-light-testing';
import {
  FootwayBelt,
  photographicRoadMaterial,
  readsStoredWith,
  StoredWindow,
} from './three-renderer';

type Follow = StoredWindow['follow'];
type WebGLRenderer = Parameters<Follow>[0];

interface Picture {
  readonly image: {
    readonly width: number;
    readonly height: number;
    readonly data: ArrayLike<number> & { BYTES_PER_ELEMENT: number };
  };
  readonly generateMipmaps: boolean;
}

/** One square handed to the GPU: into which texture, where, and its first texel as it was then. */
interface Copy {
  readonly into: Picture;
  readonly at: readonly [number, number];
  readonly texel: readonly number[];
}

function recorded(): { readonly renderer: WebGLRenderer; readonly copies: Copy[] } {
  const copies: Copy[] = [];
  const renderer = {
    copyTextureToTexture: (from: Picture, into: Picture, _: null, at: { x: number; y: number }) => {
      copies.push({ into, at: [at.x, at.y], texel: Array.from(from.image.data).slice(0, 4) });
    },
  };
  return { renderer: renderer as unknown as WebGLRenderer, copies };
}

const RIDER = { x: 256, y: 0, z: 256 };
const whole = (): readonly StoredSquare[] =>
  Array.from({ length: LIGHT_BLOCK_SQUARES ** 2 }, (_, at) =>
    storedSquare(at % 8, Math.floor(at / 8), { sun: 15, air1: 15, coverHigh: 31, bounce: 31 }, 20),
  );

const FRAGMENT =
  '#include <common>\n#include <fog_pars_fragment>\nvoid main() {\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_fragment_end>\n#include <fog_fragment>\n}';
const VERTEX =
  '#include <common>\n#include <fog_pars_vertex>\nvoid main() {\n#include <begin_vertex>\n#include <defaultnormal_vertex>\n#include <uv_vertex>\n#include <fog_vertex>\n}';

function compiled(material: unknown, vertexShader = VERTEX, fragmentShader = FRAGMENT) {
  const shader = {
    vertexShader,
    fragmentShader,
    uniforms: {} as Record<string, { value: unknown }>,
    defines: {},
  };
  (material as { onBeforeCompile: (s: typeof shader) => void }).onBeforeCompile(shader);
  return {
    ...shader,
    key: (material as { customProgramCacheKey: () => string }).customProgramCacheKey(),
  };
}

/** What the ground's programs are handed. */
const uniforms = () => compiled(new FootwayBelt().mesh.material).uniforms;
const share = (): readonly number[] =>
  (uniforms()['oylStoredShare']?.value as { toArray: () => number[] }).toArray();

/** With open ground written everywhere, waits for the file to come and be let out. Takes the first square itself. */
const arrived = async (window: StoredWindow): Promise<void> => {
  for (let turn = 0; turn < 200 && window.plan.toWrite(RIDER) === undefined; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
};

afterEach(() => readsStoredWith());

describe('a route’s stored light in the textures — #4641', () => {
  it('writes a square a frame at most, in all three textures, each to its own place', async () => {
    readsStoredWith(() => Promise.resolve(storedFile(0, 0, whole())));
    const window = new StoredWindow(storedIndex([0, 0]));
    const { renderer, copies } = recorded();
    window.follow(renderer, RIDER);
    // The file is not here yet: open ground.
    expect(copies).toHaveLength(3);
    expect(copies.map(({ texel }) => texel.every((each) => each === 0))).toEqual([
      true,
      true,
      true,
    ]);
    for (let frame = 1; frame < LIGHT_WINDOW_SQUARES ** 2; frame += 1)
      window.follow(renderer, RIDER);
    expect(copies).toHaveLength(3 * LIGHT_WINDOW_SQUARES ** 2);
    window.follow(renderer, RIDER);
    expect(copies).toHaveLength(3 * LIGHT_WINDOW_SQUARES ** 2);
    copies.length = 0;
    // `arrived` takes one square itself; what it leaves is written a square a frame.
    await arrived(window);
    window.follow(renderer, RIDER);
    const [ground, air, cover] = copies as [Copy, Copy, Copy];
    expect(ground.texel).toEqual([255, 0, 0, 255]);
    expect(air.texel).toEqual([0, 255, 0, 0]);
    // Half floats: two metres up, no cover low down, all of it higher, no light lost.
    expect(cover.texel).toEqual([0x4000, 0, 0x3c00, 0]);
    // One place on the ground, in each texture's own texels.
    expect(ground.at.map((each) => each / 64)).toEqual(air.at.map((each) => each / 16));
    expect(cover.at).toEqual(air.at);
    window.dispose();
  });

  it('holds the textures the budget counts, and no mipmaps of them', () => {
    const window = new StoredWindow(storedIndex([0, 0]));
    readsStoredWith(() => new Promise(() => undefined));
    const { renderer, copies } = recorded();
    window.follow(renderer, RIDER);
    const bytes = copies.reduce((sum, { into }) => {
      expect(into.generateMipmaps).toBe(false);
      return sum + into.image.width * into.image.height * 4 * into.image.data.BYTES_PER_ELEMENT;
    }, 0);
    expect(bytes).toBe(storedLightBytes());
    window.dispose();
  });

  it.each([
    ['does not come', () => Promise.reject(new Error('offline'))],
    ['is not one', () => Promise.resolve(new Uint8Array([1, 2, 3]))],
  ])('draws none of it, and throws nothing, where a file %s', async (_, read) => {
    readsStoredWith(read);
    const window = new StoredWindow(storedIndex([0, 0]));
    const { renderer } = recorded();
    for (let frame = 0; frame < 70; frame += 1) {
      window.follow(renderer, RIDER);
      await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(window.plan.covers(RIDER)).toBe(false);
    window.plan.step(RIDER, STORED_SUN, true, 10);
    window.apply(1);
    expect(share()).toEqual([0, 0]);
    window.dispose();
  });

  it('asks once for a file, by its route and entry', () => {
    const asked: string[] = [];
    readsStoredWith((route, entry) => {
      asked.push(`${route} ${String(entry.bx)},${String(entry.bz)}`);
      return new Promise(() => undefined);
    });
    const window = new StoredWindow(storedIndex([0, 0], [5, 5]));
    const { renderer } = recorded();
    for (let frame = 0; frame < 5; frame += 1) window.follow(renderer, RIDER);
    expect(asked).toEqual(['somewhere 0,0']);
    window.dispose();
  });

  it('hands the programs its share, the rider and the depth of the weather’s shade, and nothing once it is gone', async () => {
    readsStoredWith(() => Promise.resolve(storedFile(0, 0, whole())));
    const window = new StoredWindow(storedIndex([0, 0]));
    const { renderer } = recorded();
    for (let frame = 0; frame < 64; frame += 1) window.follow(renderer, RIDER);
    await arrived(window);
    for (let frame = 0; frame < 70; frame += 1) window.follow(renderer, RIDER);
    window.plan.step(RIDER, STORED_SUN, true, 1);
    window.apply(0.4);
    const handed = uniforms();
    expect(share()).toEqual([0.5, 0.5]);
    expect((handed['oylStoredRider']?.value as { toArray: () => number[] }).toArray()).toEqual([
      256, 256,
    ]);
    expect(handed['oylShadeShare']?.value).toBe(0.4);
    const ground = handed['oylStoredGround']?.value;
    window.dispose();
    expect(uniforms()['oylStoredGround']?.value).not.toBe(ground);
    expect(share()).toEqual([0, 0]);
  });
});

describe('the programs that read it — #4641', () => {
  type RoadTexture = Parameters<typeof photographicRoadMaterial>[0];
  const texture = (): RoadTexture => ({}) as RoadTexture;
  /** A surface that breathes the air and is not the shaded ground: lit as what stands on it is. */
  const standing = () =>
    photographicRoadMaterial(texture(), texture(), true, true, true, true, false);

  it('lights a thing by its place, after three has summed its light', () => {
    const { vertexShader, fragmentShader, key, uniforms: handed } = compiled(standing());
    expect(key).toContain('|oyl-place');
    expect(vertexShader).toContain('vec2 oylStoredAt( vec3 world, float upward )');
    expect(vertexShader).toMatch(/vOylPlace = oylStoredAt\(/);
    const summed = fragmentShader.indexOf('#include <lights_fragment_end>');
    expect(summed).toBeGreaterThan(0);
    expect(fragmentShader.indexOf('reflectedLight.directDiffuse *= vOylPlace.x')).toBeGreaterThan(
      summed,
    );
    expect(fragmentShader.indexOf('reflectedLight.indirectDiffuse *= vOylPlace.y')).toBeGreaterThan(
      summed,
    );
    for (const name of ['oylStoredAir', 'oylStoredCover', 'oylStoredShare', 'oylStoredRider']) {
      // The one set every program reads, so that a ride turns no program into another.
      expect(handed[name], name).toBe(uniforms()[name]);
    }
  });

  it('is one program whatever is drawn of it: the share is a number, not a key', () => {
    const material = standing();
    const before = compiled(material).key;
    const window = new StoredWindow(storedIndex([0, 0]));
    window.apply(1);
    expect(compiled(material).key).toBe(before);
    expect(compiled(standing()).key).toBe(before);
    window.dispose();
  });

  it('leaves a program with no lights of its own alone', () => {
    const unlit = FRAGMENT.replace('#include <lights_fragment_end>\n', '');
    const { vertexShader } = compiled(standing(), VERTEX, unlit);
    expect(vertexShader).not.toContain('oylStoredAt');
  });
});
