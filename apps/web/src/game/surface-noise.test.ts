// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { glslFunction } from './glsl-testing';
import { TERRAIN_COLUMN_OFFSETS } from './landform';
import {
  EDGE_FADE_METRES,
  EDGE_NOISE_SCALES,
  GRASS_TONE_FADE_METRES,
  GRASS_TONE_SCALES,
  GRASS_TONE_SHARES,
  TARMAC_TONE_FADE_METRES,
  TARMAC_TONE_SCALES,
  TARMAC_TONE_SHARES,
} from './realistic-look';
import {
  GRASS_TONE_TEXELS,
  SURFACE_NOISE_BYTES,
  SURFACE_NOISE_CELLS,
  SURFACE_NOISE_GLSL,
  surfaceNoiseTable,
  TARMAC_TONE_TEXELS,
  tonePeriod,
} from './surface-noise';
import {
  photographicGroundMaterial,
  photographicRoadMaterial,
  TerrainBelt,
} from './three-renderer';

/** A shader as far as a material's splices need one. */
interface Compiled {
  fragmentShader: string;
  vertexShader: string;
  uniforms: Record<string, { value: unknown } | undefined>;
  defines: Record<string, string>;
}

const CHUNKS = [
  'common',
  'fog_pars_fragment',
  'normalmap_pars_fragment',
  'map_fragment',
  'color_fragment',
  'alphamap_fragment',
  'roughnessmap_fragment',
  'normal_fragment_begin',
  'normal_fragment_maps',
  'lights_physical_fragment',
  'lights_fragment_end',
  'fog_fragment',
  'fog_pars_vertex',
  'begin_vertex',
  'uv_vertex',
  'fog_vertex',
]
  .map((chunk) => `#include <${chunk}>`)
  .join('\n');

function compiled(material: { onBeforeCompile: unknown }): Compiled {
  const shader: Compiled = {
    fragmentShader: CHUNKS,
    vertexShader: CHUNKS,
    uniforms: {},
    defines: {},
  };
  (material.onBeforeCompile as (s: Compiled) => void)(shader);
  return shader;
}

type Photograph = Parameters<typeof photographicRoadMaterial>[0];
/** A photograph as far as a material's constructor reads one: `three-seam.test.ts` has one importer of three. */
const photograph = (): Photograph => ({}) as unknown as Photograph;

const maps = () => ({ colour: photograph(), normal: photograph() });
const road = (worn = true) =>
  photographicRoadMaterial(photograph(), photograph(), worn, true, true, true, true);
const ground = (varied = true) =>
  photographicGroundMaterial(
    photograph(),
    photograph(),
    { value: 90 },
    { value: 1 },
    { verge: maps(), rock: maps(), crag: maps(), treeLine: { value: 123 } },
    true,
    varied,
    true,
  );

/** The shader's own hash of a corner, at 32 bits a step, as `three-renderer.ts` §`DETAIL_HASH` writes it. */
function hashed(x: number, y: number): number {
  const at = new Float32Array(8);
  at[0] = x * (new Float32Array([123.34])[0] as number);
  at[1] = y * (new Float32Array([456.21])[0] as number);
  at[0] = at[0] - Math.floor(at[0]);
  at[1] = at[1] - Math.floor(at[1]);
  const add = new Float32Array([45.32])[0] as number;
  at[2] = at[0] + add;
  at[3] = at[1] + add;
  at[2] = at[0] * at[2];
  at[3] = at[1] * at[3];
  at[4] = at[2] + at[3];
  at[5] = at[0] + at[4];
  at[6] = at[1] + at[4];
  at[7] = at[5] * at[6];
  return at[7] - Math.floor(at[7]);
}

const ease = (f: number): number => f * f * (3 - 2 * f);

/** The noise worked out at a place, as the program did before the table. */
function workedOut(x: number, y: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [ease(x - i), ease(y - j)];
  const row = (at: number): number => hashed(i, at) * (1 - u) + hashed(i + 1, at) * u;
  return row(j) * (1 - v) + row(j + 1) * v;
}

/**
 * Where a function of {@link SURFACE_NOISE_GLSL} reads the texture for a
 * place, 0 to 1 across it, along one axis: the program's own text, evaluated.
 * Its two axes are alike, so a `vec2` is read as a `float` and the read as
 * its coordinate.
 */
function coordinateOf(name: string): (at: number) => number {
  const text = SURFACE_NOISE_GLSL.replaceAll('vec2 ', 'float ').replace(
    /textureLod\(oylNoiseTable, (.+), 0\.0\)\.[rgb];/g,
    '$1;',
  );
  const evaluated = glslFunction(text, name);
  return (at) => evaluated(at) as number;
}

/** What the texture unit answers for a place: linear between texels' middles, repeating. */
function readOff(table: Uint8Array, channel: number, name: string, x: number, y: number): number {
  const cells = SURFACE_NOISE_CELLS;
  const coordinate = coordinateOf(name);
  const [s, t] = [coordinate(x) * cells - 0.5, coordinate(y) * cells - 0.5];
  const wrap = (n: number): number => ((n % cells) + cells) % cells;
  const texel = (column: number, line: number): number =>
    (table[(wrap(line) * cells + wrap(column)) * 4 + channel] as number) / 255;
  const [i, j] = [Math.floor(s), Math.floor(t)];
  const row = (line: number): number =>
    texel(i, line) * (1 - (s - i)) + texel(i + 1, line) * (s - i);
  return row(j) * (1 - (t - j)) + row(j + 1) * (t - j);
}

/** Places spread evenly over a square from `from` to `to`, the same every run. */
const places = (count: number, from: number, to: number): (readonly [number, number])[] =>
  Array.from({ length: count }, (_, at) => [
    from + ((at * 0.6180339) % 1) * (to - from),
    from + ((at * 0.7548776) % 1) * (to - from),
  ]);

describe('the realistic surfaces’ noise, read off a table — #4688', () => {
  const table = surfaceNoiseTable();
  const channel = (which: number): number[] =>
    Array.from({ length: SURFACE_NOISE_CELLS ** 2 }, (_, at) => table[at * 4 + which] as number);

  it('is the noise the program worked out, to a byte’s rounding, wherever a corner is within half a table of the origin', () => {
    // Both signs, and never past the last corner the table has once.
    for (const [x, y] of places(3000, -127.5, 126.5)) {
      expect(Math.abs(readOff(table, 0, 'oylNoise', x, y) - workedOut(x, y))).toBeLessThanOrEqual(
        0.5 / 255 + 1e-6,
      );
    }
  });

  it.each([
    ['grass', 1, 'oylGrassMacro', GRASS_TONE_SCALES, GRASS_TONE_SHARES, 620, 0.012],
    ['tarmac', 2, 'oylRoadMacro', TARMAC_TONE_SCALES, TARMAC_TONE_SHARES, 540, 0.05],
  ] as const)(
    'reads the %s’s tone once, as the sum of its two scales of that noise at their shares',
    (_, which, name, scales, shares, metres, tolerance) => {
      let furthest = 0;
      for (const [x, y] of places(1500, 5, metres)) {
        // Short of the last patch, which is blended into the first.
        const summed =
          shares[0] * workedOut(x * scales[0], y * scales[0]) +
          shares[1] * workedOut(x * scales[1] + 64, y * scales[1] + 64);
        furthest = Math.max(furthest, Math.abs(readOff(table, which, name, x, y) - summed));
      }
      expect(furthest).toBeLessThan(tolerance);
      expect(shares[0] + shares[1]).toBeCloseTo(1, 12);
    },
  );

  it('joins its own repeat: each scale of a tone fits the table a whole number of times, and no edge steps', () => {
    for (const [scales, texels, which] of [
      [GRASS_TONE_SCALES, GRASS_TONE_TEXELS, 1],
      [TARMAC_TONE_SCALES, TARMAC_TONE_TEXELS, 2],
    ] as const) {
      const metres = SURFACE_NOISE_CELLS / texels / scales[0];
      for (const scale of scales) {
        expect(metres * scale).toBeCloseTo(tonePeriod(scale, scales[0], texels), 9);
      }
      const bytes = channel(which);
      const step = (one: number, other: number): number =>
        Math.abs((bytes[one] as number) - (bytes[other] as number));
      const cells = SURFACE_NOISE_CELLS;
      let inside = 0;
      let across = 0;
      for (let at = 0; at < cells; at += 1) {
        for (let along = 0; along + 1 < cells; along += 1) {
          inside = Math.max(inside, step(at * cells + along, at * cells + along + 1));
          inside = Math.max(inside, step(along * cells + at, (along + 1) * cells + at));
        }
        across = Math.max(across, step(at * cells, at * cells + cells - 1));
        across = Math.max(across, step(at, (cells - 1) * cells + at));
      }
      expect(across).toBeGreaterThan(0);
      expect(across).toBeLessThanOrEqual(inside);
    }
  });

  it('keeps every noise’s range and its mean, so no surface is lighter, darker or flatter for it', () => {
    expect(table).toHaveLength(SURFACE_NOISE_BYTES);
    const spread = (values: readonly number[]) => {
      const sorted = [...values].sort((one, other) => one - other);
      const mean = values.reduce((sum, each) => sum + each, 0) / values.length / 255;
      return { mean, least: (sorted[0] as number) / 255, most: (sorted.at(-1) as number) / 255 };
    };
    const noise = spread(channel(0));
    expect(noise.least).toBe(0);
    expect(noise.most).toBe(1);
    expect(Math.abs(noise.mean - 0.5)).toBeLessThan(0.01);
    for (const which of [1, 2]) {
      const tone = spread(channel(which));
      expect(Math.abs(tone.mean - 0.5)).toBeLessThan(0.03);
      expect(tone.least).toBeLessThan(0.15);
      expect(tone.most).toBeGreaterThan(0.85);
    }
  });

  it('comes round again only past where each of its readers has faded out', () => {
    // A rider sees a fade's length ahead and to either side, so a repeat
    // twice that long is never in one picture.
    for (const [scale, texels, fade] of [
      [GRASS_TONE_SCALES[0], GRASS_TONE_TEXELS, GRASS_TONE_FADE_METRES],
      [TARMAC_TONE_SCALES[0], TARMAC_TONE_TEXELS, TARMAC_TONE_FADE_METRES],
      [EDGE_NOISE_SCALES[0], 1, EDGE_FADE_METRES],
    ] as const) {
      expect(SURFACE_NOISE_CELLS / texels / scale).toBeGreaterThan(2 * fade[1]);
    }
    // The worn edge's ragged line is the finest read there is, in a band
    // 1.4 m wide seen ahead alone.
    expect(SURFACE_NOISE_CELLS / EDGE_NOISE_SCALES[1]).toBeGreaterThan(0.9 * EDGE_FADE_METRES[1]);
    expect(Number.isInteger(Math.log2(SURFACE_NOISE_CELLS))).toBe(true);
  });

  it('is not interpolated between the ground’s vertices, which stand too far apart to carry a patch', () => {
    // What #4688 asked to be checked first. A patch is one cell of the noise.
    const patch = 1 / GRASS_TONE_SCALES[0];
    const gaps = TERRAIN_COLUMN_OFFSETS.slice(1)
      .map((offset, at) => ({
        from: TERRAIN_COLUMN_OFFSETS[at] as number,
        metres: offset - (TERRAIN_COLUMN_OFFSETS[at] as number),
      }))
      .filter(({ from }) => from < GRASS_TONE_FADE_METRES[0]);
    // Under two vertices a patch from 40 m off the road, and under one from 60 m:
    // a tone hung on them is the triangles' picture and not the noise's.
    expect(gaps.find(({ from }) => from === 40)?.metres).toBeGreaterThan(patch / 2);
    expect(gaps.find(({ from }) => from === 60)?.metres).toBeGreaterThan(patch);
  });
});

describe('the programs that read it — #4688', () => {
  const ARITHMETIC = 'mix(oylHash(i), oylHash(i + vec2(1.0, 0.0)), u.x)';

  it('every worn road and every photographic ground reads the one table, and works no noise out', () => {
    const tables = new Set<unknown>();
    for (const material of [road(), ground(), ground(false)]) {
      const { fragmentShader, uniforms } = compiled(material);
      expect(fragmentShader.split(SURFACE_NOISE_GLSL)).toHaveLength(2);
      expect(fragmentShader.split('float oylNoise(vec2 p) {')).toHaveLength(2);
      expect(fragmentShader).not.toContain(ARITHMETIC);
      // Defined before anything reads it.
      expect(fragmentShader.indexOf('float oylNoise(vec2 p) {')).toBeLessThan(
        fragmentShader.search(/oyl(?:Noise|GrassMacro|RoadMacro)\((?!vec2 )/),
      );
      expect(material.customProgramCacheKey()).toContain('|oyl-noise-table');
      tables.add(uniforms['oylNoiseTable']?.value);
      material.dispose();
    }
    expect(tables.size).toBe(1);
  });

  it('tones the tarmac by its own channel of it, in one read, and the grass by its own', () => {
    const [tarmac, grass] = [road(), ground()];
    const reads = (fragment: string) =>
      ['oylRoadMacro(vRoadWorld)', 'oylGrassMacro(vOylGround.xz)'].map(
        (read) => fragment.split(read).length - 1,
      );
    expect(reads(compiled(tarmac).fragmentShader)).toEqual([1, 0]);
    expect(reads(compiled(grass).fragmentShader)).toEqual([0, 1]);
    tarmac.dispose();
    grass.dispose();
  });

  it('hands the program the table as a repeating, linearly filtered texture, marked to be uploaded', () => {
    const material = ground();
    const texture: unknown = compiled(material).uniforms['oylNoiseTable']?.value;
    material.dispose();
    const table = texture as Photograph & { isDataTexture?: boolean; image: ImageData };
    expect(table.isDataTexture).toBe(true);
    expect(table.image.width).toBe(SURFACE_NOISE_CELLS);
    expect(table.image.height).toBe(SURFACE_NOISE_CELLS);
    expect(table.image.data).toEqual(surfaceNoiseTable());
    // three's RGBAFormat and UnsignedByteType, RepeatWrapping, and LinearFilter.
    expect([table.format, table.type]).toEqual([1023, 1009]);
    expect([table.wrapS, table.wrapT]).toEqual([1000, 1000]);
    expect([table.magFilter, table.minFilter]).toEqual([1006, 1006]);
    expect(table.generateMipmaps).toBe(false);
    expect(table.version).toBeGreaterThan(0);
  });

  it('leaves a road with no wear, and the stylised ground, the programs they were', () => {
    const plain = road(false);
    expect(compiled(plain).fragmentShader).not.toContain('oylNoise');
    expect(plain.customProgramCacheKey()).not.toContain('oyl-noise-table');
    plain.dispose();
    const stylised = new TerrainBelt().mesh.material as unknown as { onBeforeCompile: unknown };
    const { fragmentShader, uniforms } = compiled(stylised);
    expect(fragmentShader).toContain(ARITHMETIC);
    expect(uniforms['oylNoiseTable']).toBeUndefined();
  });

  it('leaves the ground’s program inside the sixteen textures WebGL 2 promises', () => {
    const material = ground();
    const spliced = new Set(
      [...compiled(material).fragmentShader.matchAll(/uniform sampler2D (\w+);/g)].map(
        ([, name]) => name,
      ),
    );
    material.dispose();
    expect(spliced).toContain('oylNoiseTable');
    expect(spliced).toContain('oylShadeSun');
    // #4641: a built-in route's stored light, the fifteenth.
    expect(spliced).toContain('oylStoredGround');
    // Three's own four: the photograph, its normals, the sky and the split-sum table.
    expect(spliced.size + 4).toBe(15);
  });
});
