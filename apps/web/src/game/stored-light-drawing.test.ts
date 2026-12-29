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

import { GlslProgram, type GlslNumbers } from './glsl-program-testing';
import { declaredTwice } from './glsl-testing';
import { blobCasters } from './ground-blob';
import { LIGHT_BLOCK_SQUARES, type StoredSquare } from './light-file';
import { PLANT_MARK } from './light-witness';
import { mappedBuildingsOf } from './mapped-buildings';
import { shadeLit, shadeSky } from './shade-window';
import {
  LIGHT_NEAR_METRES,
  LIGHT_WINDOW_SQUARES,
  lightBounce,
  storedLightBytes,
} from './stored-light';
import {
  standingPlan,
  STORED_SUN,
  storedFile,
  storedIndex,
  storedSquare,
} from './stored-light-testing';
import {
  FootwayBelt,
  photographicRoadMaterial,
  readsStoredWith,
  realisticBicycleMeshes,
  StoredWindow,
} from './three-renderer';
import * as renderer from './three-renderer';
import { committedBicycle } from './aero-bike-testing';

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
/** Four plants, a metre into each of the four squares about {@link RIDER}. */
const PLANTS = [
  [255, 255],
  [257, 255],
  [255, 257],
  [257, 257],
] as const;
const whole = (): readonly StoredSquare[] =>
  Array.from({ length: LIGHT_BLOCK_SQUARES ** 2 }, (_, at) => {
    const [ix, iz] = [at % 8, Math.floor(at / 8)];
    const levels = { sun: 15, air1: 15, coverHigh: 31, bounce: 31 };
    const square = storedSquare(ix, iz, levels, 20);
    for (const [x, z] of PLANTS) {
      if (Math.floor(x / 64) !== ix || Math.floor(z / 64) !== iz) continue;
      square.planes.witness[Math.floor((z % 64) / 2) * 32 + Math.floor((x % 64) / 2)] = PLANT_MARK;
    }
    return square;
  });

/** Has `window` compare a planting that is its light's own, as a view does once its squares are in. */
function showOwnPlants(window: StoredWindow): void {
  const plants = blobCasters(PLANTS.length);
  PLANTS.forEach(([x, z], at) => Object.assign(plants.casters[at] as object, { x, z }));
  plants.count = PLANTS.length;
  window.plan.compare(RIDER, plants, []);
}

const FRAGMENT =
  '#include <common>\n#include <fog_pars_fragment>\nvoid main() {\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_fragment_end>\n#include <aomap_fragment>\n#include <fog_fragment>\n}';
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

  it('compares the buildings it is followed among with its squares’ own — #4845', async () => {
    readsStoredWith(() => Promise.resolve(storedFile(0, 0, whole())));
    const window = new StoredWindow(storedIndex([0, 0]));
    const { renderer } = recorded();
    const among = (buildings?: Parameters<Follow>[2]): boolean => {
      for (let frame = 0; frame < 70; frame += 1) window.follow(renderer, RIDER, buildings);
      return window.plan.covers(RIDER);
    };
    among();
    await arrived(window);
    // The squares were shaded by none.
    expect(among()).toBe(true);
    expect(among(mappedBuildingsOf([]))).toBe(true);
    expect(among(mappedBuildingsOf([standingPlan(300, 300)]))).toBe(false);
    expect(among(mappedBuildingsOf([standingPlan(5_000, 300)]))).toBe(true);
    window.dispose();
  });

  it('hands the programs its share, the rider and the depth of the weather’s shade, and nothing once it is gone', async () => {
    readsStoredWith(() => Promise.resolve(storedFile(0, 0, whole())));
    const window = new StoredWindow(storedIndex([0, 0]));
    const { renderer } = recorded();
    for (let frame = 0; frame < 64; frame += 1) window.follow(renderer, RIDER);
    await arrived(window);
    for (let frame = 0; frame < 70; frame += 1) window.follow(renderer, RIDER);
    showOwnPlants(window);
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

  it('leaves a rider’s alone, which reads it itself: one that did both would not compile — #4644', async () => {
    const vertex = VERTEX.replace(
      '#include <uv_vertex>',
      '#include <uv_vertex>\n#include <beginnormal_vertex>\n#include <color_vertex>\n#include <project_vertex>',
    );
    const fragment = FRAGMENT.replace(
      '#include <map_fragment>',
      '#include <clipping_planes_fragment>\n#include <map_fragment>\n#include <color_fragment>\n#include <emissivemap_fragment>\n#include <opaque_fragment>',
    );
    const { near } = realisticBicycleMeshes(await committedBicycle(renderer), 1);
    for (const { material } of [near.paint, near.parts]) {
      const {
        vertexShader,
        fragmentShader,
        uniforms: handed,
      } = compiled(material, vertex, fragment);
      expect(vertexShader).toContain('oylHeld = oylStoredHeld( oylAt );');
      expect(`${vertexShader}${fragmentShader}`).not.toContain('vOylPlace');
      expect(declaredTwice(vertexShader)).toEqual([]);
      for (const name of ['oylStoredAir', 'oylStoredCover', 'oylStoredShare', 'oylShadeSun']) {
        expect(handed[name], name).toBe(uniforms()[name]);
      }
    }
  });

  it('leaves a program with no lights of its own alone', () => {
    const unlit = FRAGMENT.replace(
      '#include <lights_fragment_end>\n#include <aomap_fragment>\n',
      '',
    );
    const { vertexShader } = compiled(standing(), VERTEX, unlit);
    expect(vertexShader).not.toContain('oylStoredAt');
  });
});

describe('what the ground does with it — #4641', () => {
  /** The text of `source` from `from` to the brace that closes the first one after it. */
  const braced = (source: string, from: number): string => {
    let depth = 0;
    for (let at = source.indexOf('{', from); at < source.length; at += 1) {
      if (source[at] === '{') depth += 1;
      if (source[at] === '}') depth -= 1;
      if (depth === 0) return source.slice(from, at + 1);
    }
    throw new Error('stored-light-drawing: a brace is never closed');
  };

  const DIRECT = [0.9, 0.8, 0.6] as const;
  const SKY = [0.2, 0.3, 0.5] as const;
  /** Everything the shade's block reads: stored light alone, at the rider, over no shade of the device's. */
  const HANDED = {
    lightDirectDiffuse: DIRECT,
    lightIndirectDiffuse: SKY,
    lightDirectSpecular: [1, 1, 1],
    lightIndirectSpecular: [1, 1, 1],
    vOylShadeWorld: [300, 0, 40],
    oylShadeSun: [0, 0, 0, 0],
    oylShadeAbove: [0, 0, 0, 0],
    oylShadeSunU: [1, 0, 0],
    oylShadeSunV: [0, 0, 1],
    oylShadeSunFrame: [200, -60, 0.005, 0.005],
    oylShadeAboveFrame: [200, -60, 0.005, 0.005],
    oylShadeShare: 1,
    oylStoredGround: [0, 0, 0, 0],
    oylStoredShare: [1, 1],
    oylStoredRider: [300, 40],
  } satisfies Record<string, GlslNumbers>;

  /**
   * The ground's own program, as it is handed to the GPU, run from where three
   * has summed the light: a sampler is the texel it reads.
   */
  const ground = (() => {
    const { fragmentShader } = compiled(new FootwayBelt().mesh.material);
    const functions = [...fragmentShader.matchAll(/^(?:float|vec3) oyl(?:Shade|Stored)\w+\(/gm)];
    const lit = fragmentShader.indexOf('#include <lights_fragment_end>');
    const block = braced(fragmentShader, fragmentShader.indexOf('{', lit));
    const params = Object.keys(HANDED).map((name) => `float ${name}`);
    const run = (into: string): string =>
      `vec3 ${into}(${params.join(', ')}) {\n${block}\nreturn light${into};\n}`;
    return new GlslProgram(
      [
        'vec4 textureLod(vec4 texel, vec2 uv, float level) { return texel; }',
        ...functions.map(({ index }) => braced(fragmentShader, index)),
        run('DirectDiffuse'),
        run('IndirectDiffuse'),
      ]
        .join('\n')
        .replace(/reflectedLight\.(\w)/g, (_, first: string) => `light${first.toUpperCase()}`),
    );
  })();
  const drawn = (
    which: 'DirectDiffuse' | 'IndirectDiffuse',
    handed: Partial<Record<keyof typeof HANDED, GlslNumbers>>,
  ): readonly number[] =>
    ground.call(which, ...Object.values({ ...HANDED, ...handed })) as readonly number[];

  /** The sky's light under `canopy` and `walls`, and `bounce` of the open ground's light. */
  const expected = (canopy: number, walls: number, bounce: number): readonly number[] => {
    const [sky, back] = [shadeSky(canopy, walls), lightBounce(bounce, canopy, walls)];
    return SKY.map(
      (each, at) =>
        each * (sky[at] as number) + ((DIRECT[at] as number) + each) * (back[at] as number),
    );
  };
  const near = (found: readonly number[], wanted: readonly number[]): void => {
    expect(found).toHaveLength(3);
    found.forEach((each, at) => expect(each).toBeCloseTo(wanted[at] as number, 9));
  };

  it('adds the bounce to the light from all round, as a share of the light in the open', () => {
    near(drawn('IndirectDiffuse', { oylStoredGround: [0, 0, 1, 0.8] }), expected(0, 1, 0.8));
    // In full shade too: what comes back is off ground the sun does reach.
    near(drawn('IndirectDiffuse', { oylStoredGround: [1, 1, 0, 0.8] }), expected(1, 0, 0.8));
    // Its own share of the light, not lost among the rest: every channel is brighter for it.
    const without = drawn('IndirectDiffuse', { oylStoredGround: [0, 0, 1, 0] });
    drawn('IndirectDiffuse', { oylStoredGround: [0, 0, 1, 0.8] }).forEach((each, at) =>
      expect(each).toBeGreaterThan((without[at] as number) + 0.01),
    );
  });

  it('takes the sky’s shade from the leaves and the walls it holds', () => {
    near(drawn('IndirectDiffuse', { oylStoredGround: [0, 0.3, 0.6, 0] }), expected(0.3, 0.6, 0));
  });

  it('fades all of it out with distance from the rider, to none', () => {
    const texel = [1, 0.4, 0.8, 0.6] as const;
    const [from, to] = LIGHT_NEAR_METRES;
    for (const [far, kept] of [
      [from, 1],
      [(from + to) / 2, 0.5],
      [to, 0],
      [to + 50, 0],
    ] as const) {
      const handed = { oylStoredGround: texel, oylStoredRider: [300 - far, 40] };
      near(drawn('IndirectDiffuse', handed), expected(0.4 * kept, 0.8 * kept, 0.6 * kept));
      if (kept === 0) near(drawn('DirectDiffuse', handed), DIRECT);
      else if (kept === 1)
        near(
          drawn('DirectDiffuse', handed),
          DIRECT.map((each) => each * shadeLit(1, 0, 1)),
        );
    }
  });

  it('draws the device’s shade for the share that is not its own, and the bounce for the share that is', () => {
    const handed = { oylShadeAbove: [0.8, 0, 0, 0], oylStoredGround: [0, 0.2, 0.4, 0.5] };
    near(drawn('IndirectDiffuse', { ...handed, oylStoredShare: [0, 0] }), expected(0.8, 0, 0));
    const back = lightBounce(0.25, 0.2, 0.4);
    const sky = shadeSky(0.5, 0.2);
    near(
      drawn('IndirectDiffuse', { ...handed, oylStoredShare: [0.5, 0] }),
      SKY.map(
        (each, at) =>
          each * (sky[at] as number) + ((DIRECT[at] as number) + each) * (back[at] as number),
      ),
    );
  });
});
