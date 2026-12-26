// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { glslFunction, type GlslValue } from './glsl-testing';
import {
  GRASS_PIECES,
  GROUND_PIECE_METRES,
  GROUND_PIECES_GLSL,
  groundPiece,
  STONE_PIECES,
  STONE_SEAM,
} from './ground-pieces';
import { noiseCorner } from './noise-corners';
import { REALISTIC_SURFACES } from './realistic-assets';
import { photographicGroundMaterial } from './three-renderer';

type Photograph = Parameters<typeof photographicGroundMaterial>[0];
/** A photograph as far as a material's constructor reads one. */
const photograph = (): Photograph => ({}) as unknown as Photograph;
const maps = () => ({ colour: photograph(), normal: photograph() });

const CHUNKS = [
  '#include <common>',
  '#include <normalmap_pars_fragment>',
  '#include <fog_pars_fragment>',
  'void main() {',
  '#include <map_fragment>',
  '#include <color_fragment>',
  '#include <alphamap_fragment>',
  '#include <normal_fragment_maps>',
  '#include <fog_fragment>',
  '}',
].join('\n');

const VERTEX = [
  '#include <common>',
  '#include <fog_pars_vertex>',
  'void main() {',
  '#include <begin_vertex>',
  '#include <uv_vertex>',
  '#include <fog_vertex>',
  '}',
].join('\n');

/** The ground's fragment program: what three is handed. */
function ground(varied = true, bounded = true): string {
  const material = photographicGroundMaterial(
    photograph(),
    photograph(),
    { value: 90 },
    { value: 1 },
    { verge: maps(), rock: maps(), crag: maps(), treeLine: { value: 123 } },
    bounded,
    varied,
  );
  const shader = { fragmentShader: CHUNKS, vertexShader: VERTEX, uniforms: {}, defines: {} };
  (material.onBeforeCompile as unknown as (s: typeof shader) => void)(shader);
  material.dispose();
  return shader.fragmentShader;
}

/** The text of a function of the program, from its name to its closing brace. */
function bodyOf(name: string): string {
  const from = GROUND_PIECES_GLSL.indexOf(` ${name}(`);
  expect(from).toBeGreaterThan(-1);
  return GROUND_PIECES_GLSL.slice(from, GROUND_PIECES_GLSL.indexOf('\n}', from));
}

type Pair = readonly [number, number];
const flat = ([x, y]: Pair): readonly [number, number, number] => [x, y, 0];

/** A `vec2` function whose body is one `return vec2( a, b );`, evaluated a component at a time. */
function pairFunction(name: string, parameters: string) {
  const [, x, y] = /return vec2\( (.+), (.+) \);/.exec(bodyOf(name)) ?? [];
  const part = (text: string | undefined) =>
    glslFunction(`float part( ${parameters} ) { return ${String(text)}; }`, 'part');
  const [first, second] = [part(x), part(y)];
  return (...given: readonly GlslValue[]): Pair => [
    first(...given) as number,
    second(...given) as number,
  ];
}

const shaderPiece = pairFunction('oylGroundPiece', 'float piece');
const shaderTurned = pairFunction('oylTurned', 'vec3 v, vec3 turn');

/** The noise the pieces follow, as the table answers for it. */
function noise(x: number, y: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const ease = (f: number): number => f * f * (3 - 2 * f);
  const [u, v] = [ease(x - i), ease(y - j)];
  const row = (at: number): number => noiseCorner(i, at) * (1 - u) + noiseCorner(i + 1, at) * u;
  return row(j) * (1 - v) + row(j + 1) * v;
}

/** Which piece a place is on, of ground cut at `contours`. */
const pieceAt = (x: number, z: number, contours: number): number =>
  Math.floor(noise(x / GROUND_PIECE_METRES, z / GROUND_PIECE_METRES) * contours);

/** Places all over a square kilometre, at no regular step. */
const PLACES: readonly Pair[] = Array.from({ length: 6_000 }, (_, at) => [
  ((at * 0.7548777) % 1) * 1_000 - 500,
  ((at * 0.5698403) % 1) * 1_000 - 500,
]);

describe('the ground laid in pieces — #4740', () => {
  it('has the ground a photograph away look different on most of the ground, whichever way it lies', () => {
    for (const { tile, contours } of [
      { tile: REALISTIC_SURFACES.ground.tileMetres, contours: GRASS_PIECES },
      { tile: REALISTIC_SURFACES.crag.tileMetres, contours: STONE_PIECES },
      { tile: REALISTIC_SURFACES.rock.tileMetres, contours: STONE_PIECES },
    ]) {
      /** The share of the ground on which the photograph comes round again, laid as it was, `across` and `along` photographs away. */
      const repeats = (across: number, along: number): number =>
        PLACES.filter(
          ([x, z]) =>
            pieceAt(x, z, contours) === pieceAt(x + across * tile, z + along * tile, contours),
        ).length / PLACES.length;
      // Edge to edge every one of these is 1.
      for (const [across, along] of [
        [1, 0],
        [0, 1],
        [1, 1],
        [1, -1],
      ] as const)
        expect(repeats(across, along)).toBeLessThan(0.4);
      for (const far of [2, 3, 5, 8]) {
        expect(repeats(far, 0)).toBeLessThan(0.25);
        expect(repeats(0, far)).toBeLessThan(0.25);
      }
    }
  });

  it('lays no two pieces that meet, or nearly meet, alike', () => {
    for (let piece = 0; piece <= STONE_PIECES; piece += 1) {
      const { moved, turn } = groundPiece(piece);
      expect(Math.hypot(...turn)).toBeCloseTo(1, 12);
      // Its turn is worked out from the middle of the photograph, and it is not at it.
      expect(Math.hypot(moved[0] - 0.5, moved[1] - 0.5)).toBeGreaterThan(0.05);
      for (const next of [1, 2, 3]) {
        const other = groundPiece(piece + next).moved;
        const apart = [0, 1].map((axis) => {
          const by = Math.abs((moved[axis] as number) - (other[axis] as number));
          return Math.min(by, 1 - by);
        });
        expect(Math.hypot(...apart)).toBeGreaterThan(0.2);
      }
    }
    // The turns are spread round the compass: no gap of a third of it.
    const turns = Array.from({ length: STONE_PIECES + 1 }, (_, piece) => {
      const [cos, sin] = groundPiece(piece).turn;
      return Math.atan2(sin, cos);
    }).sort((a, b) => a - b);
    const gaps = turns.map((turn, at) =>
      at === 0 ? turn - (turns.at(-1) as number) + 2 * Math.PI : turn - (turns[at - 1] as number),
    );
    expect(Math.max(...gaps)).toBeLessThan((2 * Math.PI) / 3);
  });

  it('is the piece the ground’s program works out', () => {
    for (const piece of [0, 1, 2, 7, 11, 18]) {
      const drawn = shaderPiece(piece);
      const { moved } = groundPiece(piece);
      expect(drawn[0]).toBeCloseTo(moved[0], 12);
      expect(drawn[1]).toBeCloseTo(moved[1], 12);
    }
    expect(bodyOf('oylStonePiece')).toContain('vec2 turn = normalize( moved - 0.5 );');
  });

  it('turns the coordinate and both its slopes together, and turns a normal back by as much', () => {
    const { turn } = groundPiece(5);
    const back = shaderTurned(flat(shaderTurned(flat([0.3, -0.8]), flat(turn))), [
      turn[0],
      -turn[1],
      0,
    ]);
    expect(back[0]).toBeCloseTo(0.3, 12);
    expect(back[1]).toBeCloseTo(-0.8, 12);
    // A quarter turn takes along to across: a turn, and not a mirror.
    expect(shaderTurned([1, 0, 0], [0, 1, 0])).toEqual([0, 1]);
    const stone = bodyOf('oylStonePiece');
    expect(stone).toContain(
      'textureGrad( photograph, oylTurned( uv, turn ) + moved, oylTurned( dx, turn ), oylTurned( dy, turn ) ).xyz',
    );
    expect(stone).toContain(
      'return leans ? vec3( oylTurned( texel.xy - 0.5, vec2( turn.x, -turn.y ) ) + 0.5, texel.z ) : texel;',
    );
  });

  it('blends stone from one piece to the next with no step, reading the second in the seam alone', () => {
    const body = bodyOf('oylStone');
    const [, worked] = /\{\n([\s\S]*?)\n {2}vec3 texel/.exec(body) ?? [];
    const [, first] =
      /vec3 texel = oylStonePiece\( photograph, uv, dx, dy, (.+?), leans/.exec(body) ?? [];
    const [, second] =
      /mix\( texel, oylStonePiece\( photograph, uv, dx, dy, (.+?), leans \), seam \)/.exec(body) ??
      [];
    expect(body).toContain('if ( seam > 0.0 ) {');
    // Two of GLSL's own that the evaluator does not know, in words it does.
    expect(worked).toContain('step( 0.5, next )');
    expect(worked).toContain('abs( next - 0.5 )');
    const known = String(worked)
      .replace('step( 0.5, next )', 'floor( min( next + 0.5, 1.0 ) )')
      .replace('abs( next - 0.5 )', 'max( next - 0.5, 0.5 - next )');
    const evaluated = (what: string) =>
      glslFunction(`float it( float at ) { ${known} return ${what}; }`, 'it');
    const [near, other, seam] = [String(first), String(second), 'seam'].map(evaluated);
    /** How much of each piece is drawn. */
    const drawn = (at: number): Map<number, number> => {
      const share = seam?.(at) as number;
      return new Map([
        [near?.(at) as number, 1 - share],
        [other?.(at) as number, share],
      ]);
    };
    let read = 0;
    const steps = 4_000;
    for (let step = 0; step < steps; step += 1) {
      const at = 3 + (step / steps) * 2;
      const [here, next] = [drawn(at), drawn(at + 2 / steps)];
      if ((seam?.(at) as number) > 0) read += 1;
      for (const piece of [3, 4, 5, 6])
        expect(Math.abs((here.get(piece) ?? 0) - (next.get(piece) ?? 0))).toBeLessThan(0.01);
    }
    // In the middle of a piece it is that piece whole, and at the cut half of each.
    expect(drawn(3.1).get(3)).toBe(1);
    expect(drawn(3.9).get(4)).toBe(1);
    expect(drawn(3.5).get(3)).toBeCloseTo(0.5, 12);
    expect(read / steps).toBeCloseTo(STONE_SEAM[1] - STONE_SEAM[0], 2);
  });
});

describe('the ground’s program — #4740', () => {
  it('finds a fragment’s piece by one read of the noise, once the snow on it is known', () => {
    const fragment = ground();
    const contour = `float oylContour = oylNoise(vOylGround.xz / ${String(GROUND_PIECE_METRES)}.0);`;
    expect(fragment.split(contour)).toHaveLength(2);
    expect(fragment).toContain(
      `if (oylSnowHere < 0.5) oylGrassMoved = oylGroundPiece(floor(oylContour * ${String(GRASS_PIECES)}.0));`,
    );
    expect(fragment).toContain(`oylStoneAt = oylContour * ${String(STONE_PIECES)}.0;`);
    expect(fragment.indexOf(contour)).toBeGreaterThan(
      fragment.indexOf('oylSnowShare = oylSnowHere'),
    );
    // Before anything reads by it.
    for (const reader of ['oylStone(rockMap', 'oylStone(cragMap', 'textureGrad(map'])
      expect(fragment.indexOf(reader)).toBeGreaterThan(fragment.indexOf(contour));
  });

  it('moves the grass’s colour and its normal alike, and reads the colour by the coordinate’s own slopes at a cut', () => {
    const fragment = ground();
    expect(fragment).toContain('texture2D(normalMap, grassUv + oylGrassMoved).xyz');
    expect(fragment).toContain(
      'if (oylByOwnSlope) oylNear = textureGrad(map, vMapUv + oylGrassMoved, oylGrassDx, oylGrassDy).rgb;',
    );
    // …as many levels down as the biased read is: the rung's own bias, and the snow's.
    expect(fragment).toContain(
      'float oylGrassScale = exp2(oylTextureLodBias + oylSnowGrainLevels * oylSnowHere);',
    );
    // The slopes are the coordinate's, not the moved one's, and taken outside the branch.
    expect(fragment).toContain('vec2 oylGrassDx = dFdx(vMapUv) * oylGrassScale;');
    expect(fragment).toContain('vec2 oylGrassDy = dFdy(vMapUv) * oylGrassScale;');
    const [, patches = '', even = ''] =
      /#ifdef SNOW_PATCHES\n(\s*vec3 oylNear[\s\S]*?)#else\n([\s\S]*?)#endif/.exec(fragment) ?? [];
    // Snow in patches: every fragment reads, and those at a cut read again.
    expect(patches).toContain('vec3 oylNear = texture(map, vMapUv + oylGrassMoved,');
    expect(patches).toContain('oylByOwnSlope = dot(fwidth(oylGrassMoved), vec2(1.0)) > 0.0;');
    // No snow, or even snow: one read or the other, the first under a uniform.
    expect(even).toContain('if (oylGroundSnow > 0.0) oylNear = texture(map, vMapUv,');
    expect(even).toContain('oylByOwnSlope = oylSnowHere < 0.5;');
  });

  it('lays the scree and the crag in pieces, colour and normal, and turns the normals alone back', () => {
    const fragment = ground();
    for (const stone of ['rock', 'crag'])
      for (const [map, leans] of [
        ['Map', 'false'],
        ['NormalMap', 'true'],
      ] as const) {
        const read = `${stone}${map}, ${stone}Uv, ${stone}Dx, ${stone}Dy`;
        expect(fragment.split(`oylStone(${read}, oylStoneAt, ${leans})`)).toHaveLength(2);
        expect(fragment).not.toContain(`textureGrad(${read})`);
      }
  });

  it('adds no texture, and lays every photograph edge to edge without the surfaces’ variation', () => {
    const samplers = (fragment: string): number =>
      fragment.match(/^uniform sampler2D /gm)?.length ?? 0;
    for (const bounded of [true, false]) {
      const [pieces, plain] = [ground(true, bounded), ground(false, bounded)];
      expect(pieces).toContain('oylGrassMoved');
      expect(samplers(pieces)).toBe(samplers(plain));
      for (const word of ['oylGrassMoved', 'oylStone(', 'oylContour'])
        expect(plain).not.toContain(word);
      expect(plain).toContain('texture2D(normalMap, grassUv).xyz');
      expect(plain).toContain('textureGrad(cragMap, cragUv, cragDx, cragDy).rgb');
    }
  });
});
