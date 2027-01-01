// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Autumn colour by the route's real season, in the realistic world — #1623.
 *
 * What is held here is the renderer's half: that `ThreeGameView.setSeason`
 * writes the route's autumn into the uniform a broadleaf's OWN program reads
 * (read off the material, by compiling it, not off `natureOn`), that a fir,
 * a shrub and a rock are never taught it, and what the shader does with it,
 * evaluated from the GLSL three is handed (`glsl-testing.ts`). The ground's
 * snow is `world.test.ts` §"#1623"; the roofs' is
 * `mapped-building-belt.test.ts` §"#1623".
 *
 * jsdom, for `threeGameRenderer.create`'s canvas; no WebGL, so nothing here
 * renders a frame — the realistic browser spec draws the dates.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  altitudeMetres,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

import { picturedTree } from './impostor-testing';
import { BARE_SHADE, TWIG_CARDS } from './bare-trees';
import { CAMERA_TARGET_AHEAD_METRES } from './camera';
import { glslFunction, type GlslValue } from './glsl-testing';
import { blobCasters } from './ground-blob';
import { qualitySettings } from './quality';
import type { ScatterItem } from './scatter';
import { seasonOn, type CalendarDay } from './season';
import {
  AUTUMN_HUE_DEGREES,
  goesBare,
  mergeShapeMaterials,
  prepareRealisticShape,
  MappedBuildingBelt,
  RealisticStructureBelts,
  RealisticVegetationBelt,
  ScatterBelt,
  shadedByWeather,
  FOLIAGE_RENDER_ORDER,
  threeGameRenderer,
  turnsInAutumn,
  VillageHouseBelt,
  type RealisticShape,
} from './three-renderer';
import { mappedBuildingsOf } from './mapped-buildings';
import type { StructureSurface } from './realistic-assets';
import { writeInterval } from './tree-levels';
import { WeatherShading } from './weather-look';
import { routeHemisphere, routeLatitudeMagnitude, type WorldStyle } from './world';

/** A geometry three built, taken off a belt so this file names no `three` type. */
function aGeometry(): NonNullable<ReturnType<ScatterBelt['meshesOf']>[number]>['geometry'] {
  const mesh = new ScatterBelt(new Map()).meshesOf('rock')[0];
  if (mesh === undefined) throw new Error('no rock primitive');
  return mesh.geometry.clone();
}

/** What `GLTFLoader` leaves on a mesh: the fields `prepareRealisticShape` reads. */
function loaderMaterial(name: string, transparent = false): Record<string, unknown> {
  return {
    name,
    transparent,
    alphaTest: 0,
    alphaHash: false,
    map: { image: { width: 512, height: 512 }, dispose: () => undefined },
    normalMap: null,
    dispose: () => undefined,
  };
}

const IDENTITY = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };

/** A loaded tree, bark and leaves, with its impostor's strip. */
function aTree(name = 'tree', bare?: Parameters<typeof picturedTree>[1]): RealisticShape {
  const extras = {
    oyl_scan_height: 8,
    oyl_scan_width: 4,
    oyl_impostor_scale: 8.2,
    oyl_impostor_frames: 8,
  };
  const scene = {
    updateWorldMatrix: () => undefined,
    traverse: (visit: (node: unknown) => void) => {
      visit({ isMesh: false, userData: extras });
      for (const material of [loaderMaterial('bark'), loaderMaterial('leaves', true)]) {
        visit({
          isMesh: true,
          geometry: aGeometry(),
          material,
          matrixWorld: IDENTITY,
          userData: {},
        });
      }
    },
  } as unknown as Parameters<typeof prepareRealisticShape>[0];
  return picturedTree(prepareRealisticShape(scene, name), bare);
}

/** A shrub or a rock: one part, no impostor. */
function aPlant(name = 'plant'): RealisticShape {
  const scene = {
    updateWorldMatrix: () => undefined,
    traverse: (visit: (node: unknown) => void) => {
      visit({ isMesh: false, userData: { oyl_scan_height: 1, oyl_scan_width: 1 } });
      visit({
        isMesh: true,
        geometry: aGeometry(),
        material: loaderMaterial('plant'),
        matrixWorld: IDENTITY,
        userData: {},
      });
    },
  } as unknown as Parameters<typeof prepareRealisticShape>[0];
  return prepareRealisticShape(scene, name);
}

/** A broadleaf, a fir, a shrub and a rock, each its own shape, in one belt. */
function aWood(): Record<'broadleaf' | 'conifer' | 'shrub' | 'rock', RealisticShape> {
  const wood = { broadleaf: aTree(), conifer: aTree(), shrub: aPlant(), rock: aPlant() };
  new RealisticVegetationBelt(
    new Map([
      ['tree-broadleaf', [wood.broadleaf]],
      ['tree-conifer', [wood.conifer]],
      ['shrub', [wood.shrub]],
      ['rock', [wood.rock]],
    ] as const),
  );
  return wood;
}

/** A material's program after its `onBeforeCompile`, and the uniforms it binds. */
function compiled(material: unknown): {
  readonly fragment: string;
  readonly vertex: string;
  readonly uniforms: Record<string, { value: unknown } | undefined>;
} {
  const shader = {
    uniforms: {} as Record<string, { value: unknown } | undefined>,
    vertexShader:
      '#include <common>\n#include <begin_vertex>\n#include <color_vertex>\n#include <fog_pars_vertex>\n#include <fog_vertex>',
    fragmentShader:
      '#include <common>\n#include <map_pars_fragment>\n#include <normalmap_pars_fragment>\n#include <clipping_planes_fragment>\n#include <map_fragment>\n#include <normal_fragment_maps>\n#include <color_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <fog_pars_fragment>\n#include <fog_fragment>',
  };
  (material as { onBeforeCompile: (shader: unknown, renderer: unknown) => void }).onBeforeCompile(
    shader,
    undefined,
  );
  return {
    fragment: shader.fragmentShader,
    vertex: shader.vertexShader,
    uniforms: shader.uniforms,
  };
}

/** Every surface a realistic structure wears. */
const STRUCTURE_SURFACES: readonly StructureSurface[] = [
  'brick',
  'roof-tiles',
  'slate',
  'stone',
  'planks',
  'corrugated',
  'hedge',
  'paving',
  'render',
  'concrete',
  'flat-roof',
  'painted',
  'glass',
];

/** A route's world in daylight, its ground green. */
const GREEN_WORLD: WorldStyle = {
  skyColour: 0x6fa8dc,
  groundColour: 0x6a8f4a,
  horizonColour: 0xc9dbe8,
  fogDensity: 0.002,
  sun: { x: -0.5, y: 0.64, z: 0.58, ambient: 0.55, direct: 1.1 },
  snow: {
    bareColour: 0x6a8f4a,
    aboveSnowMetres: -2000,
    winterLoweringMetres: 0,
    summerRaisingMetres: 0,
  },
};

/** One of three's own lit program stages, includes unresolved, read as text (the seam admits one importer of three). */
function threeStage(which: 'vertex' | 'fragment'): string {
  const source = readFileSync(
    join(
      import.meta.dirname,
      '../../node_modules/three/src/renderers/shaders/ShaderLib/meshphysical.glsl.js',
    ),
    'utf8',
  );
  const found = new RegExp(`export const ${which} = /\\* glsl \\*/\`([\\s\\S]*?)\`;`).exec(source);
  if (found?.[1] === undefined) throw new Error(`three’s meshphysical has no ${which} stage`);
  return found[1];
}

/** A lit material's whole program after its `onBeforeCompile`, and the uniforms it binds. */
function compiledProgram(material: unknown): {
  readonly fragment: string;
  readonly uniforms: Record<string, unknown>;
} {
  const shader = {
    uniforms: {} as Record<string, unknown>,
    vertexShader: threeStage('vertex'),
    fragmentShader: threeStage('fragment'),
  };
  (material as { onBeforeCompile: (shader: unknown, renderer: unknown) => void }).onBeforeCompile(
    shader,
    undefined,
  );
  return { fragment: shader.fragmentShader, uniforms: shader.uniforms };
}

/** An impostor's own `ShaderMaterial`, as this file reads it. */
function impostorOf(shape: RealisticShape): {
  readonly fragmentShader: string;
  readonly uniforms: Record<string, { value: unknown } | undefined>;
} {
  const material = shape.impostor?.material as unknown as
    | {
        vertexShader: string;
        fragmentShader: string;
        uniforms: Record<string, { value: unknown } | undefined>;
        onBeforeCompile: (shader: unknown, renderer: unknown) => void;
      }
    | undefined;
  if (material === undefined) throw new Error('the tree has no impostor');
  // As three compiles a `ShaderMaterial`: its own text and its own uniforms.
  const shader = {
    vertexShader: material.vertexShader,
    fragmentShader: material.fragmentShader,
    uniforms: material.uniforms,
  };
  material.onBeforeCompile(shader, undefined);
  return shader;
}

/** A route at a latitude, at sea level. */
function routeAt(latitude: number): RouteProfile {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 20; index += 1) {
    points.push({
      position: geographicPosition(degreesLatitude(latitude), degreesLongitude(index * 0.0002)),
      elevation: altitudeMetres(10),
    });
  }
  return routeProfile(points);
}

/** What `GameView` tells a view on a day, for a route — decorations on. */
const seasonFor = (profile: RouteProfile, day: CalendarDay) =>
  seasonOn(day, routeHemisphere(profile), routeLatitudeMagnitude(profile), true);

const OCTOBER_20: CalendarDay = { year: 2026, month: 10, day: 20 };
const NORTH = routeAt(51.5);
const SOUTH = routeAt(-51.5);

/** A linear colour's hue, degrees 0 to 360. */
function hueOf([r, g, b]: readonly [number, number, number]): number {
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  if (most === least) return 0;
  const span = most - least;
  const hue =
    most === r ? ((g - b) / span) % 6 : most === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return (hue * 60 + 360) % 360;
}

function rgb(value: GlslValue): readonly [number, number, number] {
  if (typeof value === 'number') throw new Error('wanted a vec3');
  return value;
}

describe('a bush that sheds its leaves turns with the broadleaves — #4669', () => {
  /** A belt of shrubs by the names the plan draws, each its own shape. */
  const bushes = (names: readonly string[]): readonly RealisticShape[] => {
    const shapes = names.map((name) => aPlant(name));
    new RealisticVegetationBelt(new Map([['shrub', shapes]] as const));
    return shapes;
  };

  it('teaches the fern, the flowering bush and the hawthorn their autumn, after their tint', () => {
    for (const shape of bushes(['fern_02_b', 'didelta_spinosa_small', 'grown_thorn'])) {
      for (const part of shape.parts) {
        expect(turnsInAutumn(part.material), shape.name).toBe(true);
        const { fragment, uniforms } = compiled(part.material);
        expect(fragment, shape.name).toContain(
          'diffuseColor.rgb = oylTinted(diffuseColor.rgb, vOylTint);\ndiffuseColor.rgb = oylAutumnOf(diffuseColor.rgb, oylAutumn);',
        );
        expect(uniforms['oylAutumn'], shape.name).toBeDefined();
      }
    }
  });

  it('CONTROL: leaves the evergreens — the upright bush, the scrub and the laurel — green', () => {
    for (const shape of bushes([
      'othonna_cerarioides_d',
      'shrub_02_a',
      'shrub_02_c',
      'grown_laurel',
    ])) {
      for (const part of shape.parts) {
        expect(turnsInAutumn(part.material), shape.name).toBe(false);
        expect(compiled(part.material).fragment, shape.name).not.toContain('oylAutumn');
      }
    }
  });
});

describe('autumn turns the broadleaves and leaves the firs green — #1623', () => {
  it('teaches a broadleaf its autumn at every level, and a fir, a shrub and a rock never', () => {
    const wood = aWood();
    for (const part of wood.broadleaf.parts) {
      expect(turnsInAutumn(part.material)).toBe(true);
      expect(compiled(part.material).fragment).toContain(
        'diffuseColor.rgb = oylTinted(diffuseColor.rgb, vOylTint);\ndiffuseColor.rgb = oylAutumnOf(diffuseColor.rgb, oylAutumn);',
      );
    }
    expect(impostorOf(wood.broadleaf).fragmentShader).toContain(
      'gl_FragColor = vec4(oylAutumnOf(oylTinted(texel.rgb, vOylTint), oylAutumn), 1.0);',
    );
    for (const shape of [wood.conifer, wood.shrub, wood.rock]) {
      for (const part of shape.parts) {
        expect(turnsInAutumn(part.material)).toBe(false);
        const { fragment, uniforms } = compiled(part.material);
        // Still tinted by #621, and never turned.
        expect(fragment).toContain('oylTinted(diffuseColor.rgb, vOylTint)');
        expect(fragment).not.toContain('oylAutumn');
        expect(uniforms['oylAutumn']).toBeUndefined();
      }
    }
    expect(impostorOf(wood.conifer).fragmentShader).not.toContain('oylAutumn');
    expect(impostorOf(wood.conifer).uniforms['oylAutumn']).toBeUndefined();
  });

  it('sets the autumn of the route’s own hemisphere on the broadleaf’s own program', () => {
    const wood = aWood();
    const [leaves] = wood.broadleaf.parts;
    const program = compiled(leaves?.material);
    const impostor = impostorOf(wood.broadleaf);
    const view = threeGameRenderer.create(document.createElement('canvas'), qualitySettings(0));
    try {
      // 20 October: autumn on a northern route, spring on its southern mirror.
      view.setSeason(seasonFor(NORTH, OCTOBER_20));
      expect(program.uniforms['oylAutumn']?.value).toBeGreaterThan(0.8);
      expect(impostor.uniforms['oylAutumn']?.value).toBe(program.uniforms['oylAutumn']?.value);
      view.setSeason(seasonFor(SOUTH, OCTOBER_20));
      expect(program.uniforms['oylAutumn']?.value).toBe(0);
      expect(impostor.uniforms['oylAutumn']?.value).toBe(0);
      // A route with no positions has no hemisphere, and no season.
      view.setSeason(seasonFor({ ...NORTH, positions: [] }, OCTOBER_20));
      expect(program.uniforms['oylAutumn']?.value).toBe(0);
    } finally {
      view.destroy();
    }
  });

  describe('the autumn arithmetic, evaluated from the program three is handed', () => {
    const autumnOf = (): ((...args: readonly GlslValue[]) => GlslValue) =>
      glslFunction(compiled(aWood().broadleaf.parts[0]?.material).fragment, 'oylAutumnOf');
    const LEAF: readonly [number, number, number] = [0.08, 0.25, 0.04];
    const BARK: readonly [number, number, number] = [0.25, 0.15, 0.08];
    const GREY: readonly [number, number, number] = [0.4, 0.4, 0.4];

    it('returns every colour exactly as it came with no autumn — the season-free picture', () => {
      const autumn = autumnOf();
      for (const colour of [LEAF, BARK, GREY, [0, 0, 0], [1, 1, 1], [0.02, 0.6, 0.1]] as const) {
        expect(autumn(colour, 0)).toEqual(colour);
      }
    });

    it('turns a green leaf to the oranges in a full autumn, about the grey axis', () => {
      const turned = rgb(autumnOf()(LEAF, 1));
      const before = hueOf(LEAF);
      const after = hueOf(turned);
      expect(before).toBeGreaterThan(90);
      expect(after).toBeGreaterThan(15);
      expect(after).toBeLessThan(60);
      expect(before - after).toBeCloseTo(AUTUMN_HUE_DEGREES, -1);
      // Red leads the turned leaf, green the summer one.
      expect(turned[0]).toBeGreaterThan(turned[1]);
      // Half an autumn is half way there.
      const half = hueOf(rgb(autumnOf()(LEAF, 0.5)));
      expect(half).toBeLessThan(before);
      expect(half).toBeGreaterThan(after);
    });

    it('leaves the bark and a grey alone, so a merged tree turns its leaves only', () => {
      const autumn = autumnOf();
      expect(autumn(BARK, 1)).toEqual(BARK);
      expect(autumn(GREY, 1)).toEqual(GREY);
    });
  });
});

describe('a broadleaf with its leaves down — #4860', () => {
  /** As much of an instanced mesh as is read here. */
  interface Drawn {
    readonly count: number;
    readonly renderOrder: number;
    readonly instanceMatrix: { readonly array: Float32Array };
    readonly instanceColor: { readonly array: Float32Array } | null;
    readonly material: {
      readonly transparent: boolean;
      readonly depthWrite: boolean;
      readonly forceSinglePass: boolean;
    };
  }
  const drawn = (meshes: readonly unknown[]): readonly Drawn[] =>
    meshes.filter((mesh) => mesh !== undefined) as unknown as readonly Drawn[];

  const MESH_TINT = 'diffuseColor.rgb = oylTinted(diffuseColor.rgb, vOylTint);';

  const atlas = { dispose: () => undefined } as unknown as Parameters<typeof picturedTree>[1];

  /** An oak, a fir, a thorn and a laurel, the trees with a middle level, and their belt. */
  function aWinterWood() {
    const levelled = (tree: RealisticShape): RealisticShape => ({
      ...tree,
      middle: {
        parts: tree.parts.map((part) => ({ ...part, geometry: part.geometry.clone() })),
        triangles: tree.triangles,
      },
    });
    const oak = levelled(aTree('generated_oak_a', atlas));
    const fir = levelled(aTree('generated_fir_a', atlas));
    const [thorn, laurel] = [aPlant('grown_thorn'), aPlant('grown_laurel')];
    const belt = new RealisticVegetationBelt(
      new Map([
        ['tree-broadleaf', [oak]],
        ['tree-conifer', [fir]],
        ['shrub', [thorn, laurel]],
      ] as const),
    );
    const levels = (kind: 'tree-broadleaf' | 'tree-conifer') => {
      const { full, middle, impostor } = belt.levelsOf(kind);
      return {
        full: drawn(full.flat()),
        middle: drawn(middle.flatMap((meshes) => meshes ?? [])),
        impostor: drawn(impostor),
      };
    };
    return { oak, fir, thorn, laurel, belt, levels };
  }

  /** A line of trees ahead of the camera, five metres apart. */
  const line = (kind: ScatterItem['kind'], count: number): ScatterItem[] =>
    Array.from({ length: count }, (_, at) => ({
      kind,
      x: 3,
      y: 0,
      z: 14 + at * 5,
      rotation: 0,
      scale: 1,
      variant: 0,
    }));
  const pose: Parameters<RealisticVegetationBelt['update']>[1] = {
    x: 0,
    y: 2,
    z: 0,
    headingX: 0,
    headingZ: 1,
    eyeRoadY: 0,
    targetRoadY: 0,
    targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
  };

  it('teaches every level of a broadleaf its winter, and the thorn; a fir and a laurel never', () => {
    const { oak, fir, thorn, laurel } = aWinterWood();
    for (const shape of [oak, thorn]) {
      for (const part of shape.parts) {
        expect(goesBare(part.material), shape.name).toBe(true);
        const { fragment, uniforms } = compiled(part.material);
        // A twig is told before a map is read, and leaves past all of three's light.
        const [told, lit, blended] = [
          'if (oylTwigOn) {',
          '#include <opaque_fragment>\n#ifdef OYL_LEAVES_DOWN\n}',
          'gl_FragColor.a = oylSeen;',
        ].map((line) => fragment.indexOf(line)) as [number, number, number];
        expect(told, shape.name).toBeGreaterThan(0);
        expect(told, shape.name).toBeLessThan(fragment.indexOf('#include <map_fragment>'));
        expect(lit, shape.name).toBeGreaterThan(fragment.indexOf(MESH_TINT));
        expect(blended, shape.name).toBeGreaterThan(lit);
        expect(uniforms['oylTwigs']?.value, shape.name).toBeDefined();
      }
    }
    // The middle level wears the full one's own material.
    expect(oak.middle?.parts.map((part) => part.material)).toEqual(
      oak.parts.map((part) => part.material),
    );
    expect(goesBare(oak.impostor?.material as Parameters<typeof goesBare>[0])).toBe(true);
    expect(impostorOf(oak).uniforms['oylBareTrees']?.value).toBeDefined();
    for (const shape of [fir, laurel]) {
      for (const part of shape.parts) {
        expect(goesBare(part.material), shape.name).toBe(false);
        expect(compiled(part.material).fragment, shape.name).not.toContain('oylBare');
      }
    }
    expect(goesBare(fir.impostor?.material as Parameters<typeof goesBare>[0])).toBe(false);
    expect(impostorOf(fir).uniforms['oylBareTrees']).toBeUndefined();
  });

  /** `text` as the compiler sees it: what our own `#ifdef`s leave with `defines` defined. */
  const preprocessed = (text: string, defines: Readonly<Record<string, unknown>>): string => {
    const taken: boolean[] = [];
    return text
      .split('\n')
      .filter((line) => {
        const [, asked, name = ''] = /^\s*#(ifdef|ifndef|if|else|endif)\b\s*(\w*)/.exec(line) ?? [];
        if (asked === 'ifdef') taken.push(name in defines);
        else if (asked === 'ifndef') taken.push(!(name in defines));
        // Three's own, of what else a mesh has: kept.
        else if (asked === 'if') taken.push(true);
        else if (asked === 'else') taken.push(!(taken.pop() ?? true));
        else if (asked === 'endif') taken.pop();
        else return taken.every((each) => each);
        return false;
      })
      .join('\n');
  };

  it('compiles a broadleaf for the leaves it has: nothing of a twig in leaf, and nothing falling once all are down — #4931', () => {
    const { oak, belt } = aWinterWood();
    const [part] = oak.parts;
    const material = part?.material as unknown as {
      readonly defines: Readonly<Record<string, unknown>>;
      readonly version: number;
    };
    /** What is compiled, and how many times it was asked to be so far. */
    const program = () => {
      const { fragment, vertex } = compiled(material);
      const defines = { ...material.defines, USE_INSTANCING: '' };
      return {
        fragment: preprocessed(fragment, defines),
        vertex: preprocessed(vertex, defines),
        version: material.version,
      };
    };
    const first = program();
    belt.setBare(0);
    const summer = program();
    expect(summer).toEqual(first);
    for (const text of [summer.fragment, summer.vertex]) {
      expect(text).not.toMatch(/oylBare|oylTwig|oylSeen|vOylLeafAt/);
    }
    // The levels still hand over by the dither.
    expect(summer.fragment.match(/oylDither >= vOylKeep\.y\) discard;/g)).toHaveLength(1);

    belt.setBare(0.5);
    const autumn = program();
    expect(autumn.version).toBeGreaterThan(summer.version);
    expect(autumn.vertex).toContain('vOylBare = oylBareAt(');
    expect(autumn.fragment).toContain('oylLeafFalls(vOylLeafAt');
    expect(autumn.fragment).toContain('varying float vOylBare;');

    belt.setBare(1);
    const winter = program();
    expect(winter.version).toBeGreaterThan(autumn.version);
    expect(winter.vertex).not.toMatch(/oylBare|vOylLeafAt/);
    expect(winter.fragment).toContain('const float vOylBare = 1.0;');
    expect(winter.fragment).not.toContain('vOylLeafAt');
    // The air between the twigs goes before anything of a twig is worked out,
    // and after every difference between neighbours is taken.
    const air = winter.fragment.indexOf('oylTwig < 0.2) discard;');
    expect(air).toBeGreaterThan(winter.fragment.indexOf('dFdy(vViewPosition)'));
    expect(air).toBeGreaterThan(winter.fragment.indexOf('texture2D(oylTwigs'));
    expect(air).toBeLessThan(winter.fragment.indexOf('abs(dot(oylFace'));

    // Asked on every frame, and compiled once a season.
    belt.setBare(1);
    expect(program()).toEqual(winter);
    belt.setBare(0);
    expect({ ...program(), version: 0 }).toEqual({ ...summer, version: 0 });
  });

  it('keys a merged tree’s program by which of its layers is the leaves, read first and by themselves — #4931', () => {
    const texture = (): unknown => ({
      matrix: { elements: [1, 0, 0, 0, 1, 0, 0, 0, 1], identity: () => undefined },
      channel: 0,
      clone: texture,
      dispose: () => undefined,
    });
    /** A tree of bark and leaves in one material, its layers in the order given. */
    const merged = (order: 'bark first' | 'leaves first') => {
      const shape = aTree();
      const parts = shape.parts.map(({ geometry, material }) => {
        Object.assign(material, { map: texture(), normalMap: texture() });
        const plane = geometry.clone();
        plane.setAttribute('uv', plane.getAttribute('position').clone());
        return { geometry: plane, material };
      });
      const [part] = mergeShapeMaterials(
        { ...shape, parts: order === 'bark first' ? parts : parts.toReversed() },
        'tree',
      ).parts;
      return {
        key: part?.material.customProgramCacheKey(),
        read: /oylOfCard = texture2D\((\w+), uv\);\n\s+if \(oylAt == (\d)\)/.exec(
          compiled(part?.material).fragment,
        ),
      };
    };
    const [bark, leaves] = [merged('bark first'), merged('leaves first')];
    expect(bark.read?.slice(1)).toEqual(['oylLayerMap1', '1']);
    expect(leaves.read?.slice(1)).toEqual(['map', '0']);
    // Two texts under one key are one program to three, and one of them reads its bark as leaves.
    expect(bark.key).not.toBe(leaves.key);
  });

  describe('a hand-over between two levels, run from the programs three is handed', () => {
    /** What a program's hand-over leaves at one pixel, from one `writeInterval`. */
    interface Kept {
      readonly oylShare: number;
      readonly oylWoodShare: number;
      readonly oylWoodOther: boolean;
      readonly oylBelow: boolean;
    }
    type HandOver = (from: number, to: number, under?: boolean, pixel?: number) => Kept;

    /** The hand-over's own lines of `fragment`, run as they stand over what `writeInterval` writes. */
    function handOverOf(fragment: string): HandOver {
      const lines = /bool oylOther = false;[\s\S]*?(?=float oylSeen = 1\.0;)/.exec(fragment)?.[0];
      if (lines === undefined) throw new Error('the program has no hand-over');
      const body = lines
        .replace(/#(?:if|else|endif)[\s\S]*$/, '')
        .replace(/\b(?:float|bool) (?=oyl)/g, 'let ')
        .replace(/\bdiscard;/g, 'throw new Error("cut whole");');
      const run = runInNewContext(
        `(vOylKeep, gl_FragCoord) => {
          const oylBare = 1;
          const { min, max } = Math;
          const fract = (value) => value - Math.floor(value);
          const vec2 = (x, y) => [x, y];
          const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
          ${body}
          return { oylShare, oylWoodShare, oylWoodOther, oylBelow };
        }`,
      ) as (keep: { x: number; y: number }, at: { xy: readonly number[] }) => Kept;
      return (from, to, under = false, pixel = 0) => {
        const written = new Float32Array(3);
        writeInterval(written, 0, from, to, under);
        const [x = NaN, y = NaN] = written;
        return run({ x, y }, { xy: [pixel + 0.5, 7 * pixel + 0.5] });
      };
    }

    /** The mesh's program and the picture's. */
    function programs(): { readonly mesh: string; readonly picture: string } {
      const { oak } = aWinterWood();
      return {
        mesh: compiled(oak.parts[0]?.material).fragment,
        picture: impostorOf(oak).fragmentShader,
      };
    }
    const FADES = [0.02, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98];

    it('gives each level its part of the twigs, and the parts add up to the tree, or to what the camera’s nearness keeps', () => {
      const { mesh, picture } = programs();
      // What is worked out below is what the twigs are drawn at.
      expect(mesh).toContain('oylSeen = oylTwig * oylShare;');
      expect(picture).toContain('oylSeen = oylWood.a * oylShare;');
      const [ofMesh, ofPicture] = [handOverOf(mesh), handOverOf(picture)];
      /** The full mesh's part, the middle level's and the picture's, as the belt places them. */
      const parts = (split: readonly [number, number], keep: number): readonly number[] => {
        const [low, high] = [split[0] * keep, split[1] * keep];
        const under = high < keep && keep === 1;
        return [
          high < keep ? ofMesh(high, keep).oylShare : 0,
          high > low ? ofMesh(low, high, under).oylShare : 0,
          low > 0 ? ofPicture(0, low).oylShare : 0,
        ];
      };
      for (const keep of [1, 0.6, 0.1]) {
        for (const fade of FADES) {
          const nearer = keep * (1 - fade);
          const further = keep * fade;
          // Between two levels, the nearer with `1 - fade` of it: the full mesh and
          // the middle one, the middle one and the picture, and #5002's way
          // straight from the picture to the full mesh.
          for (const [split, wanted] of [
            [
              [0, fade],
              [nearer, further, 0],
            ],
            [
              [fade, 1],
              [0, nearer, further],
            ],
            [
              [fade, fade],
              [nearer, 0, further],
            ],
          ] as const) {
            const found = parts(split, keep);
            for (const [at, part] of wanted.entries()) {
              expect(found[at], `${String(split)} of ${String(keep)}`).toBeCloseTo(part, 5);
            }
            expect(found.reduce((sum, part) => sum + part)).toBeCloseTo(keep, 5);
          }
        }
        // And a tree at one level is all of what is kept of it.
        for (const split of [
          [0, 0],
          [0, 1],
          [1, 1],
        ] as const) {
          expect(parts(split, keep).reduce((sum, part) => sum + part)).toBeCloseTo(keep, 5);
        }
      }
    });

    it('makes only the twigs under a full crown wait until they show, and fades every other out to nothing', () => {
      const { mesh } = programs();
      expect(mesh).toContain('if ((oylBelow ? oylSeen : oylTwig) < 0.1');
      const of = handOverOf(mesh);
      for (const fade of FADES) {
        expect(of(0, fade, true).oylBelow, 'under a full crown').toBe(true);
        expect(of(fade, 1).oylBelow, 'the nearer level').toBe(false);
        expect(of(0, fade).oylBelow, 'near the camera').toBe(false);
      }
      expect(of(0, 1).oylBelow, 'one level alone').toBe(false);
    });

    it('keeps the trunk under a full one whole at every pixel, and lets the nearer one go before its level does', () => {
      const wood = handOverOf(programs().mesh);
      for (const fade of FADES) {
        for (let pixel = 0; pixel < 50; pixel += 1) {
          expect(wood(0, fade, true, pixel)).toMatchObject({
            oylWoodShare: 1,
            oylWoodOther: false,
          });
          expect(wood(fade, 1, false, pixel)).toMatchObject({
            oylWoodOther: false,
            oylBelow: false,
          });
        }
        // The full one over it, and a middle level handing over to its picture.
        expect(wood(fade, 1).oylWoodShare).toBeCloseTo(Math.min(1, 4 * (1 - fade)), 5);
      }
    });
  });

  it('writes one share of leaves down into the mesh’s program and its distant picture’s', () => {
    const { oak } = aWinterWood();
    const program = compiled(oak.parts[0]?.material);
    const picture = impostorOf(oak);
    const view = threeGameRenderer.create(document.createElement('canvas'), qualitySettings(0));
    try {
      const share = (): unknown => program.uniforms['oylBare']?.value;
      view.setSeason(seasonFor(NORTH, { year: 2026, month: 7, day: 1 }));
      expect(share()).toBe(0);
      view.setSeason(seasonFor(NORTH, { year: 2026, month: 11, day: 24 }));
      expect(share()).toBeGreaterThan(0.1);
      expect(share()).toBeLessThan(0.9);
      expect(picture.uniforms['oylBare']?.value).toBe(share());
      view.setSeason(seasonFor(NORTH, { year: 2027, month: 1, day: 15 }));
      expect(share()).toBe(1);
      view.setSeason(seasonFor(SOUTH, { year: 2027, month: 1, day: 15 }));
      expect(share()).toBe(0);
    } finally {
      view.destroy();
    }
  });

  it('blends the broadleaves after everything opaque, the furthest level first, and puts it all back in leaf', () => {
    const { belt, levels } = aWinterWood();
    const state = (kind: 'tree-broadleaf' | 'tree-conifer') =>
      Object.entries(levels(kind)).map(([level, meshes]) => ({
        level,
        meshes: meshes.map(({ renderOrder, material: { transparent, depthWrite } }) => ({
          renderOrder,
          transparent,
          depthWrite,
        })),
      }));
    const before = { broadleaf: state('tree-broadleaf'), conifer: state('tree-conifer') };
    belt.setBare(1);
    const oak = levels('tree-broadleaf');
    for (const mesh of [...oak.full, ...oak.middle, ...oak.impostor]) {
      expect(mesh.material.transparent).toBe(true);
      // One draw call each still: three draws a two-sided blended mesh twice unless told.
      expect(mesh.material.forceSinglePass).toBe(true);
    }
    const [full, middle, impostor] = [oak.full, oak.middle, oak.impostor].map(
      (meshes) => meshes[0]?.renderOrder ?? NaN,
    ) as [number, number, number];
    expect(impostor).toBeLessThan(middle);
    expect(middle).toBeLessThan(full);
    // A mesh has solid wood to be hidden by; the picture hides nothing.
    expect(oak.full[0]?.material.depthWrite).toBe(true);
    expect(oak.impostor[0]?.material.depthWrite).toBe(false);
    // While leaves are up, so does the picture.
    belt.setBare(0.5);
    expect(oak.impostor[0]?.material.depthWrite).toBe(true);
    expect(state('tree-conifer')).toEqual(before.conifer);
    belt.setBare(0);
    expect(state('tree-broadleaf')).toEqual(before.broadleaf);
    // Non-vacuity: in leaf the order is the other way about.
    expect(FOLIAGE_RENDER_ORDER.near).toBeLessThan(FOLIAGE_RENDER_ORDER.impostor);
  });

  it('draws the same trees at the same levels, the furthest first, with each its own hand-over', () => {
    const { belt, levels } = aWinterWood();
    const items = line('tree-broadleaf', 12);
    /** The trees of a level as they are drawn: how far off, and what of the hand-over is theirs. */
    const placed = (meshes: readonly Drawn[]): (readonly number[])[] => {
      const [mesh] = meshes;
      return Array.from({ length: mesh?.count ?? 0 }, (_, at) => [
        mesh?.instanceMatrix.array[at * 16 + 14] ?? NaN,
        mesh?.instanceColor?.array[at * 3] ?? NaN,
        mesh?.instanceColor?.array[at * 3 + 1] ?? NaN,
      ]);
    };
    belt.update(items, pose);
    const leafy = levels('tree-broadleaf');
    const summer = [leafy.middle, leafy.impostor].map(placed);
    belt.setBare(1);
    belt.update(items, pose);
    const bare = levels('tree-broadleaf');
    const winter = [bare.middle, bare.impostor].map(placed);
    expect(summer[0]?.length).toBeGreaterThan(2);
    expect(summer[1]?.length).toBeGreaterThan(2);
    for (const at of [0, 1]) {
      const [was, is] = [summer[at] ?? [], winter[at] ?? []];
      expect(is.map(([z]) => z)).toEqual(was.map(([z]) => z).toReversed());
      const distances = is.map(([z]) => z ?? NaN);
      expect(distances).toEqual([...distances].sort((a, b) => b - a));
    }
    // The impostors' halves of a hand-over went with their trees.
    expect(winter[1]).toEqual(summer[1]?.toReversed());
    // A conifer's order is untouched.
    const firs = line('tree-conifer', 12);
    belt.setBare(0);
    belt.update(firs, pose);
    const before = placed(levels('tree-conifer').impostor);
    belt.setBare(1);
    belt.update(firs, pose);
    expect(placed(levels('tree-conifer').impostor)).toEqual(before);
  });

  it('draws a bare crown from fewer of its cards at both mesh levels, and all of them again in leaf', () => {
    const { oak, fir, belt } = aWinterWood();
    // The committed trees are indexed; the rock these stand in for is not.
    for (const { parts, middle } of [oak, fir]) {
      for (const { geometry } of [...parts, ...(middle?.parts ?? [])]) {
        geometry.setIndex(
          Array.from({ length: geometry.getAttribute('position').count }, (_, at) => at),
        );
      }
    }
    /** The triangles drawn of each part, bark and leaves, as three is asked for them. */
    const asked = ({ parts, middle }: RealisticShape): readonly number[] =>
      [...parts, ...(middle?.parts ?? [])].map(({ geometry }) => {
        const count = geometry.getIndex()?.count ?? NaN;
        return Math.min(count, geometry.drawRange.count) / count;
      });
    expect(asked(oak)).toEqual([1, 1, 1, 1]);
    belt.setBare(1);
    const bare = asked(oak);
    expect([bare[0], bare[2]]).toEqual([1, 1]);
    for (const leaves of [bare[1], bare[3]]) expect(leaves).toBeCloseTo(TWIG_CARDS, 1);
    expect(asked(fir)).toEqual([1, 1, 1, 1]);
    belt.setBare(0);
    expect(asked(oak)).toEqual([1, 1, 1, 1]);
  });

  it('asks which meshes shed their leaves once, and not again on a frame — #4886', () => {
    const { belt } = aWinterWood();
    // Every list a frame used to build began from an array's own `flat` or `flatMap`.
    const lists = [vi.spyOn(Array.prototype, 'flat'), vi.spyOn(Array.prototype, 'flatMap')];
    try {
      for (const bare of [0, 0, 0.5, 1]) belt.setBare(bare);
      for (const list of lists) expect(list).not.toHaveBeenCalled();
    } finally {
      for (const list of lists) list.mockRestore();
    }
    expect(belt.bare).toBe(1);
  });

  it('draws the species whose nearest tree is further first, inside its level', () => {
    const [oak, plane] = [aTree('generated_oak_a', atlas), aTree('generated_plane_a', atlas)];
    const belt = new RealisticVegetationBelt(new Map([['tree-broadleaf', [oak, plane]]] as const));
    /** Each species' distant pictures: how near its nearest is, and when it is drawn. */
    const pictures = (nearest: number) => {
      // Ten of each, one species three metres nearer than the other all the way.
      const items = Array.from({ length: 20 }, (_, at) => ({
        ...(line('tree-broadleaf', 1)[0] as ScatterItem),
        variant: at % 2,
        z: 14 + Math.floor(at / 2) * 6 + (at % 2 === nearest ? 0 : 3),
      }));
      belt.setBare(1);
      belt.update(items, pose);
      return drawn(belt.levelsOf('tree-broadleaf').impostor).map(
        ({ count, instanceMatrix: { array }, renderOrder }) => ({
          nearest: Math.min(...Array.from({ length: count }, (_, at) => array[at * 16 + 14] ?? 0)),
          renderOrder,
        }),
      );
    };
    const firstDrawn = [0, 1].map((nearest) => {
      const found = pictures(nearest);
      for (const { renderOrder } of found) {
        // Behind every tree of a nearer level still.
        expect(renderOrder).toBeGreaterThanOrEqual(-FOLIAGE_RENDER_ORDER.impostor);
        expect(renderOrder).toBeLessThan(-FOLIAGE_RENDER_ORDER.middle);
      }
      const [first, last] = found.toSorted((a, b) => a.renderOrder - b.renderOrder);
      expect(first?.nearest).toBeGreaterThan(last?.nearest ?? Infinity);
      return found.findIndex((each) => each === first);
    });
    // Whichever species it is: the two lines drew them in opposite orders.
    expect(new Set(firstDrawn).size).toBe(2);
  });

  it('draws the species whose nearest tree is nearer first in leaf, inside its level — #4931', () => {
    const [oak, plane] = [aTree('generated_oak_a', atlas), aTree('generated_plane_a', atlas)];
    const belt = new RealisticVegetationBelt(new Map([['tree-broadleaf', [oak, plane]]] as const));
    /** Each species' distant pictures: how near its nearest is, and when they are drawn. */
    const pictures = (nearest: number) => {
      belt.setBare(0);
      belt.update(
        Array.from({ length: 20 }, (_, at) => ({
          ...(line('tree-broadleaf', 1)[0] as ScatterItem),
          variant: at % 2,
          z: 14 + Math.floor(at / 2) * 6 + (at % 2 === nearest ? 0 : 3),
        })),
        pose,
      );
      return drawn(belt.levelsOf('tree-broadleaf').impostor).map(
        ({ count, instanceMatrix: { array }, renderOrder }) => ({
          nearest: Math.min(...Array.from({ length: count }, (_, at) => array[at * 16 + 14] ?? 0)),
          renderOrder,
        }),
      );
    };
    const firstDrawn = [0, 1].map((nearest) => {
      const found = pictures(nearest);
      const [first, last] = found.toSorted((a, b) => a.renderOrder - b.renderOrder);
      expect(first?.nearest).toBeLessThan(last?.nearest ?? -Infinity);
      expect(first?.renderOrder).toBeGreaterThanOrEqual(FOLIAGE_RENDER_ORDER.impostor);
      // Still before whatever is drawn after its level.
      expect(last?.renderOrder).toBeLessThan(FOLIAGE_RENDER_ORDER.impostor + 1);
      return found.findIndex((each) => each === first);
    });
    // Whichever species it is: the two lines drew them in opposite orders.
    expect(new Set(firstDrawn).size).toBe(2);
    // The control, which draws by no order of ours, is left alone.
    belt.setFoliageOrdered(false);
    expect(pictures(0).map(({ renderOrder }) => renderOrder)).toEqual([0, 0]);
  });

  it('casts a thinner shade from a bare crown, and a fir’s and a laurel’s as ever', () => {
    const { belt } = aWinterWood();
    const items = [...line('tree-broadleaf', 1), ...line('tree-conifer', 1)];
    const casters = blobCasters(8);
    const strengths = (): number[] => {
      belt.castShade(items, pose, casters);
      return casters.casters.slice(0, casters.count).map(({ strength }) => strength);
    };
    expect(strengths()).toEqual([1, 1]);
    belt.setBare(1);
    const [oak, fir] = strengths();
    expect(oak).toBeCloseTo(BARE_SHADE);
    expect(fir).toBe(1);
    // And the blob at its foot.
    belt.update(items, pose);
    const blobs = belt.grounded.casters.slice(0, belt.grounded.count);
    expect(blobs.some(({ strength }) => strength > 0 && strength <= BARE_SHADE + 1e-9)).toBe(true);
    belt.setBare(0);
    expect(strengths()).toEqual([1, 1]);
  });
});

describe('the realistic plants, hedges and houses go down at dusk with the ground — PR #2522', () => {
  const SHADE = 'diffuseColor.rgb *= oylWeatherShade;';

  it('shades every plant’s surface after its tint and its autumn, and before its light', () => {
    const wood = aWood();
    const bound = new Set<unknown>();
    for (const shape of [wood.broadleaf, wood.conifer, wood.shrub, wood.rock]) {
      for (const part of shape.parts) {
        expect(shadedByWeather(part.material)).toBe(true);
        const { fragment, uniforms } = compiled(part.material);
        expect(fragment).toContain('uniform vec3 oylWeatherShade;');
        const tint = fragment.indexOf('oylTinted(diffuseColor.rgb, vOylTint)');
        const autumn = fragment.indexOf('oylAutumnOf(diffuseColor.rgb, oylAutumn)');
        const shade = fragment.indexOf(SHADE);
        expect(shade).toBeGreaterThan(tint);
        expect(shade).toBeGreaterThan(autumn);
        // Once, on the surface's colour: the light, which three's chunks add later, multiplies it.
        expect(fragment.split(SHADE)).toHaveLength(2);
        bound.add(uniforms['oylWeatherShade']);
      }
    }
    // One uniform every plant reads, which the view writes once a frame.
    expect(bound.size).toBe(1);
    // The impostors read that same uniform, the sun's share the ratio takes
    // out, and the shade their place is in (#4641).
    for (const shape of [wood.broadleaf, wood.conifer]) {
      const impostor = impostorOf(shape);
      expect(impostor.fragmentShader).toContain(
        'gl_FragColor.rgb *= oylWeatherShade * oylImpostorSun * vOylPlaceTone;',
      );
      expect(impostor.fragmentShader.indexOf('oylWeatherShade * oylImpostorSun')).toBeLessThan(
        impostor.fragmentShader.indexOf('#include <tonemapping_fragment>'),
      );
      expect(bound.has(impostor.uniforms['oylWeatherShade'])).toBe(true);
      expect(impostor.uniforms['oylImpostorSun']?.value).toBeDefined();
    }
  });

  it('shades the hedge and every house, procedural, mapped and modelled, through the plants’ one uniform', () => {
    // The plants' uniform, the one the view writes once a frame.
    const plants = compiledProgram(aWood().broadleaf.parts[0]?.material).uniforms[
      'oylWeatherShade'
    ];
    expect(plants).toBeDefined();
    const structures = new RealisticStructureBelts(new Map());
    const mapped = new MappedBuildingBelt(mappedBuildingsOf([]), new Map());
    const village = new VillageHouseBelt(undefined);
    try {
      structures.update([{ kind: 'hedge', x: 0, y: 0, z: 20, rotation: 0, scale: 1, variant: 0 }], {
        x: 0,
        y: 0,
        z: 0,
        headingX: 0,
        headingZ: 1,
        eyeRoadY: 0,
        targetRoadY: 0,
        targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
      });
      const materials: [string, unknown][] = [
        ['hedge', structures.beltOf('hedge')?.meshesOf('hedge')[0]?.material],
        ['the village houses’ models', village.mesh.material],
        ['the mapped buildings’ models', mapped.modelMesh.material],
      ];
      for (const surface of STRUCTURE_SURFACES) {
        const house = structures.beltOf(surface)?.meshesOf('building')[0]?.material;
        if (house !== undefined) materials.push([`a ${surface} house`, house]);
        const footprint = mapped.materialOf(surface);
        if (footprint !== undefined) materials.push([`a mapped ${surface} building`, footprint]);
      }
      // Non-vacuity: the walls, the roofs and the glass of both kinds of house.
      expect(materials.length).toBeGreaterThan(12);
      for (const [name, material] of materials) {
        expect(material, name).toBeDefined();
        expect(shadedByWeather(material as never), name).toBe(true);
        const { fragment, uniforms } = compiledProgram(material);
        const shade = fragment.indexOf(SHADE);
        // After the house's own tint, and once: the light, added later, multiplies it.
        expect(shade, name).toBeGreaterThan(
          fragment.indexOf('oylTinted(diffuseColor.rgb, vOylTint)'),
        );
        expect(fragment.split(SHADE), name).toHaveLength(2);
        expect(fragment.indexOf(SHADE), name).toBeLessThan(
          fragment.indexOf('#include <lights_fragment_begin>'),
        );
        expect(uniforms['oylWeatherShade'], name).toBe(plants);
      }
    } finally {
      structures.dispose();
      mapped.dispose();
      village.dispose();
    }
  });

  it('writes into that uniform a shade at dusk and none in clear weather', () => {
    // What the view writes into the one uniform every frame. @see WeatherShading
    const shading = new WeatherShading();
    for (const weather of [undefined, { dusk: false, rain: false }, { dusk: false, rain: true }]) {
      shading.update(GREEN_WORLD, weather);
      expect(shading.shade).toEqual([1, 1, 1]);
    }
    for (const weather of [
      { dusk: true, rain: false },
      { dusk: true, rain: true },
    ]) {
      shading.update(GREEN_WORLD, weather);
      for (const channel of shading.shade) expect(channel).toBeLessThan(0.7);
    }
  });
});

describe('the sun comes through a near plant’s leaves from behind them — #4981', () => {
  const THROUGH = 'reflectedLight.directDiffuse += directionalLights[ 0 ].color';

  it('is taught to the leaves at every mesh level, and to no bark, no stone and nothing uncut', () => {
    const wood = aWood();
    const bound = new Set<unknown>();
    for (const shape of [wood.broadleaf, wood.conifer]) {
      const [bark, leaves] = ['bark', 'leaves'].map((name) =>
        compiledProgram(shape.parts.find(({ material }) => material.name === name)?.material),
      );
      expect(leaves?.fragment.split(THROUGH)).toHaveLength(2);
      bound.add(leaves?.uniforms['oylLeafThrough']);
      expect(bark?.fragment).not.toContain('oylLeafThrough');
    }
    // One uniform, which the view writes once a frame.
    expect([...bound]).toEqual([{ value: expect.any(Number) as number }]);
    for (const shape of [wood.shrub, wood.rock]) {
      expect(compiledProgram(shape.parts[0]?.material).fragment).not.toContain('oylLeafThrough');
    }
  });
});
