// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `three-renderer.ts` §`ShadeWindow` and §`withShade` — #4682, ADR 0117 D-5:
 * the passes a bake makes and into what, one piece a frame; what stands in the
 * cast; what the shaded programs are handed; and the surfaces built with the
 * shade's code and without it.
 *
 * ⚠️ Nothing here names the rendering library (`three-seam.test.ts`): three's
 * constants are written as their values.
 *
 * jsdom has no WebGL, so the renderer here records what it is asked. What the
 * GPU then draws is held in the pinned Chromium by `game.browser.spec.ts`
 * §"#4682".
 */

import { describe, expect, it } from 'vitest';

import { glslFunction } from './glsl-testing';
import type { BlobCaster, BlobCasters } from './ground-blob';
import { blobCasters } from './ground-blob';
import {
  BOX_SUNK_METRES,
  CROWN_MIDDLE_SHARE,
  SHADE_ABOVE,
  SHADE_PIECES,
  SHADE_REBAKE_METRES,
  SHADE_RECEIVER_SAMPLES,
  SHADE_SUN,
  shadeLit,
  shadeSpan,
  shadeWindowAt,
  softenStep,
  sunAxes,
  type ShadeFile,
  type ShadePiece,
  type ShadeVector,
} from './shade-window';
import {
  FootwayBelt,
  PavementBelt,
  photographicGroundMaterial,
  photographicRoadMaterial,
  receivesShade,
  shadeBakedWhole,
  shadeTarget,
  ShadeWindow,
} from './three-renderer';

type Step = ShadeWindow['step'];
type WebGLRenderer = Parameters<Step>[0];
type WebGLRenderTarget = ReturnType<typeof shadeTarget>;
type Texture = WebGLRenderTarget['texture'];

/** three's `LinearFilter`, `UnsignedByteType`, `RGBAFormat`, `AdditiveBlending` and `NoBlending`, by value. */
const LINEAR_FILTER = 1006;
const UNSIGNED_BYTE = 1009;
const RGBA = 1023;
const ADDITIVE = 2;
const NO_BLENDING = 0;

const SUN: ShadeVector = ((): ShadeVector => {
  const raw = { x: -0.5, y: 0.62, z: -0.6 };
  const length = Math.hypot(raw.x, raw.y, raw.z);
  return { x: raw.x / length, y: raw.y / length, z: raw.z / length };
})();
const RIDER: ShadeVector = { x: 200, y: 30, z: -600 };

/** As much of a drawn mesh as is read here. */
interface DrawnMesh {
  readonly count?: number;
  readonly renderOrder: number;
  readonly frustumCulled: boolean;
  readonly instanceMatrix?: { readonly array: Float32Array };
  readonly material: {
    readonly name: string;
    readonly blending: number;
    readonly depthTest: boolean;
    readonly toneMapped: boolean;
    readonly uniforms: Readonly<Record<string, { value: unknown } | undefined>>;
  };
}

interface Pass {
  readonly into: WebGLRenderTarget | null;
  readonly meshes: readonly DrawnMesh[];
  /** What the pass read, copied when it was drawn: the uniforms are written again by the next. */
  readonly source: Texture | null | undefined;
  readonly step: readonly [number, number] | undefined;
  readonly boxInk: readonly number[] | undefined;
  readonly crownInk: readonly number[] | undefined;
  readonly frame: readonly number[] | undefined;
  readonly u: readonly number[] | undefined;
  readonly counts: readonly (number | undefined)[];
}

interface Recorded {
  readonly renderer: WebGLRenderer;
  readonly calls: string[];
  readonly passes: Pass[];
  /** What is bound when a frame's world would be drawn. */
  bound: WebGLRenderTarget | null;
  fail: boolean;
}

const numbers = (value: unknown): number[] | undefined => {
  const vector = value as { toArray?: () => number[] } | undefined;
  return vector?.toArray?.();
};

function recorded(startBound: WebGLRenderTarget | null = null): Recorded {
  const calls: string[] = [];
  const passes: Pass[] = [];
  const state: Recorded = {
    calls,
    passes,
    bound: startBound,
    fail: false,
    renderer: {
      getRenderTarget: () => state.bound,
      setRenderTarget: (target: WebGLRenderTarget | null) => {
        state.bound = target;
        calls.push(target === startBound ? 'back' : 'target');
      },
      render: (scene: { children: readonly DrawnMesh[] }) => {
        calls.push('pass');
        if (state.fail) throw new Error('a pass that throws');
        const meshes = scene.children;
        const uniformsOf = (at: number) => meshes[at]?.material.uniforms ?? {};
        const soften = meshes.length === 1 ? uniformsOf(0) : {};
        passes.push({
          into: state.bound,
          meshes,
          source: soften['oylSource']?.value as Texture | null | undefined,
          step: numbers(soften['oylStep']?.value) as [number, number] | undefined,
          crownInk: numbers(uniformsOf(1)['oylShadeInk']?.value),
          boxInk: numbers(uniformsOf(2)['oylShadeInk']?.value),
          frame: numbers(uniformsOf(1)['oylShadeFrame']?.value),
          u: numbers(uniformsOf(1)['oylShadeU']?.value),
          counts: meshes.map((mesh) => mesh.count),
        });
      },
    } as unknown as WebGLRenderer,
  };
  return state;
}

const NO_BOXES = (): readonly BlobCasters[] => [];

/** Frames of a ride standing at `rider`: the pieces each did. */
function ride(
  window: ShadeWindow,
  to: Recorded,
  frames: number,
  rider: ShadeVector = RIDER,
  boxes: () => readonly BlobCasters[] = NO_BOXES,
): (ShadePiece | undefined)[] {
  return Array.from({ length: frames }, () => window.step(to.renderer, rider, SUN, boxes));
}

/** What the shaded programs are handed: the one set of uniforms `withShade` gives every program. */
function programUniforms(): Readonly<Record<string, { value: unknown }>> {
  const shader = {
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {} as Record<string, { value: unknown }>,
    defines: {},
  };
  const material = new FootwayBelt().mesh.material as unknown as {
    onBeforeCompile: (s: typeof shader) => void;
  };
  material.onBeforeCompile(shader);
  return shader.uniforms;
}

const FRAGMENT = [
  '#include <common>',
  '#include <normalmap_pars_fragment>',
  '#include <fog_pars_fragment>',
  'void main() {',
  '#include <map_fragment>',
  '#include <color_fragment>',
  '#include <alphamap_fragment>',
  '#include <roughnessmap_fragment>',
  '#include <normal_fragment_begin>',
  '#include <normal_fragment_maps>',
  '#include <lights_physical_fragment>',
  '#include <lights_fragment_end>',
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

interface Compiled {
  readonly vertex: string;
  readonly fragment: string;
  readonly key: string;
  readonly uniforms: Readonly<Record<string, { value: unknown }>>;
}

function compiled(
  material: { onBeforeCompile: unknown; customProgramCacheKey: () => string },
  vertex = VERTEX,
  fragment = FRAGMENT,
): Compiled {
  const shader = {
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {} as Record<string, { value: unknown }>,
    defines: {},
  };
  (material.onBeforeCompile as (s: typeof shader) => void)(shader);
  return {
    vertex: shader.vertexShader,
    fragment: shader.fragmentShader,
    key: material.customProgramCacheKey(),
    uniforms: shader.uniforms,
  };
}

type RoadTexture = Parameters<typeof photographicRoadMaterial>[0];
const texture = (): RoadTexture => ({}) as RoadTexture;
const road = (shaded?: boolean) =>
  photographicRoadMaterial(texture(), texture(), true, true, true, true, shaded);
const ground = (shaded?: boolean) =>
  photographicGroundMaterial(
    texture(),
    texture(),
    { value: 90 },
    { value: 1 },
    {
      verge: { colour: texture(), normal: texture() },
      rock: { colour: texture(), normal: texture() },
      crag: { colour: texture(), normal: texture() },
      treeLine: { value: 123 },
    },
    true,
    true,
    shaded,
  );

describe('a target the shade is drawn into — #4682', () => {
  it('is square, a byte a channel, with no depth buffer and no mipmaps', () => {
    const target = shadeTarget(SHADE_SUN.texels);
    expect([target.width, target.height]).toEqual([512, 512]);
    expect(target.texture.type).toBe(UNSIGNED_BYTE);
    expect(target.texture.format).toBe(RGBA);
    expect(target.depthBuffer).toBe(false);
    expect(target.stencilBuffer).toBe(false);
    expect(target.texture.generateMipmaps).toBe(false);
    expect(target.texture.minFilter).toBe(LINEAR_FILTER);
    expect(target.texture.magFilter).toBe(LINEAR_FILTER);
    // Linear values, and NOT marked as the edge smoothing's is: nothing fogged or toned is drawn into it.
    expect(target.texture.colorSpace).toBe('');
    expect((target as { isXRRenderTarget?: boolean }).isXRRenderTarget).toBeUndefined();
    target.dispose();
  });
});

describe('a bake’s passes, one piece a frame — #4682', () => {
  it('draws nothing on the frame that gathers, then one pass a frame, and shows only the whole window', () => {
    const window = new ShadeWindow();
    const to = recorded();
    const perFrame: number[] = [];
    const pieces: (ShadePiece | undefined)[] = [];
    for (let frame = 0; frame < SHADE_PIECES.length; frame += 1) {
      const before = to.passes.length;
      // Nothing is shown until the last piece: the programs read no half-drawn texture.
      expect(window.schedule.shown, String(frame)).toBeUndefined();
      pieces.push(window.step(to.renderer, RIDER, SUN, NO_BOXES));
      perFrame.push(to.passes.length - before);
    }
    expect(pieces).toEqual([...SHADE_PIECES]);
    // gather and show draw nothing; every other piece is exactly one pass.
    expect(perFrame).toEqual([0, 1, 1, 1, 1, 1, 1, 0]);
    expect(window.pieces).toBe(SHADE_PIECES.length);
    // Each pass binds its target and puts back what was bound, so the world is drawn to the canvas.
    expect(to.calls).toEqual(Array.from({ length: 6 }, () => ['target', 'pass', 'back']).flat());
    expect(to.bound).toBeNull();
    window.dispose();
  });

  it('casts into the texture to be shown, softens across into a third and down into it again', () => {
    const window = new ShadeWindow();
    const to = recorded();
    ride(window, to, SHADE_PIECES.length);
    const [castSun, sunAcross, sunDown, castAbove, aboveAcross, aboveDown] = to.passes as [
      Pass,
      Pass,
      Pass,
      Pass,
      Pass,
      Pass,
    ];
    const sun = window.sunTarget;
    const above = window.aboveTarget;
    expect(sun?.width).toBe(SHADE_SUN.texels);
    expect(above?.width).toBe(SHADE_ABOVE.texels);
    // The sun's: cast into what is shown at the end, through a scratch and back.
    expect(castSun.into).toBe(sun);
    expect(sunAcross.into).not.toBe(sun);
    expect(sunAcross.into?.width).toBe(SHADE_SUN.texels);
    expect(sunAcross.source).toBe(sun?.texture);
    expect(sunDown.into).toBe(sun);
    expect(sunDown.source).toBe(sunAcross.into?.texture);
    // Across, then down, each by the texture's own softening.
    expect(sunAcross.step).toEqual([softenStep(SHADE_SUN), 0]);
    expect(sunDown.step).toEqual([0, softenStep(SHADE_SUN)]);
    // And the one from above the same, in its own three targets.
    expect(castAbove.into).toBe(above);
    expect(aboveAcross.source).toBe(above?.texture);
    expect(aboveAcross.into?.width).toBe(SHADE_ABOVE.texels);
    expect(aboveDown.into).toBe(above);
    expect(aboveDown.source).toBe(aboveAcross.into?.texture);
    expect(aboveAcross.step).toEqual([softenStep(SHADE_ABOVE), 0]);
    expect(aboveDown.step).toEqual([0, softenStep(SHADE_ABOVE)]);
    window.dispose();
  });

  it('casts with its own flat programs: a wipe first, then the stand-ins added, nothing toned or depth-tested', () => {
    const window = new ShadeWindow();
    const to = recorded();
    ride(window, to, 2);
    const cast = to.passes[0] as Pass;
    expect(cast.meshes.map((mesh) => mesh.material.name)).toEqual([
      'oyl-shade-wipe',
      'oyl-shade-cast',
      'oyl-shade-cast',
    ]);
    const [wipe, crowns, boxes] = cast.meshes as [DrawnMesh, DrawnMesh, DrawnMesh];
    // The wipe before the casters, whatever three sorts by: three clears to the WORLD's colour.
    expect(wipe.renderOrder).toBeLessThan(crowns.renderOrder);
    expect(wipe.material.blending).toBe(NO_BLENDING);
    for (const mesh of [crowns, boxes]) expect(mesh.material.blending).toBe(ADDITIVE);
    for (const mesh of cast.meshes) {
      expect(mesh.frustumCulled).toBe(false);
      expect(mesh.material.depthTest).toBe(false);
      expect(mesh.material.toneMapped).toBe(false);
    }
    window.dispose();
  });

  it('casts along the window’s own axes, and a building as shade from the sun and as walls from above', () => {
    const window = new ShadeWindow();
    const to = recorded();
    ride(window, to, SHADE_PIECES.length);
    const place = shadeWindowAt(RIDER, SUN);
    const castSun = to.passes[0] as Pass;
    const castAbove = to.passes[3] as Pass;
    const span = shadeSpan(SHADE_SUN);
    expect(castSun.frame).toEqual([place.sun.minU, place.sun.minV, 1 / span, 1 / span]);
    const axes = sunAxes(SUN);
    expect(castSun.u?.[0]).toBeCloseTo(axes.u.x, 6);
    expect(castSun.u?.[2]).toBeCloseTo(axes.u.z, 6);
    expect(castAbove.frame).toEqual([
      place.above.minU,
      place.above.minV,
      1 / shadeSpan(SHADE_ABOVE),
      1 / shadeSpan(SHADE_ABOVE),
    ]);
    expect(castAbove.u).toEqual([1, 0, 0]);
    // From the sun every caster is shade, red. From above a crown is canopy and a building walls.
    expect(castSun.crownInk).toEqual([1, 0, 0, 1]);
    expect(castSun.boxInk).toEqual([1, 0, 0, 1]);
    expect(castAbove.crownInk).toEqual([1, 0, 0, 1]);
    expect(castAbove.boxInk).toEqual([0, 1, 0, 1]);
    window.dispose();
  });

  it('stands a crown in for each plant and a box for each building, and nothing for what is not there', () => {
    const window = new ShadeWindow();
    const to = recorded();
    const plant = (x: number, z: number, radius: number, height: number): void => {
      const caster = window.crowns.casters[window.crowns.count] as BlobCaster;
      Object.assign(caster, { x, y: 30, z, round: true, halfAcross: radius, height });
      window.crowns.count += 1;
    };
    const buildings = blobCasters(4);
    Object.assign(buildings.casters[0] as BlobCaster, {
      x: 230,
      y: 30,
      z: -580,
      yaw: 0,
      round: false,
      halfAlong: 6,
      halfAcross: 4,
      centreAlong: 0,
      height: 9,
    });
    // A plant the blobs drew, in a buildings' list: the crowns already hold it.
    Object.assign(buildings.casters[1] as BlobCaster, { x: 1, z: 1, round: true, height: 4 });
    buildings.count = 2;
    let asked = 0;
    const gather = (): readonly BlobCasters[] => {
      asked += 1;
      window.crowns.count = 0;
      plant(210, -590, 2.5, 12);
      plant(190, -640, 1, 3);
      return [buildings, blobCasters(2)];
    };
    ride(window, to, SHADE_PIECES.length, RIDER, gather);
    // Asked once a bake, on its first frame, never on the others.
    expect(asked).toBe(1);
    const cast = to.passes[0] as Pass;
    // The wipe is the first mesh; the stand-ins are the two after it.
    expect(cast.counts.slice(1)).toEqual([2, 1]);
    const [, crowns, boxes] = cast.meshes as [DrawnMesh, DrawnMesh, DrawnMesh];
    const crown = crowns.instanceMatrix?.array ?? new Float32Array(16);
    // Its place: where it stands, its middle 0.6 of its height up.
    expect([crown[12], crown[14]]).toEqual([210, -590]);
    expect(crown[13]).toBeCloseTo(30 + 12 * CROWN_MIDDLE_SHARE, 4);
    // As wide as its footprint: the first column's length is its radius.
    expect(Math.hypot(crown[0] ?? 0, crown[1] ?? 0, crown[2] ?? 0)).toBeCloseTo(2.5, 5);
    const box = boxes.instanceMatrix?.array ?? new Float32Array(16);
    expect([box[12], box[14]]).toEqual([230, -580]);
    expect(box[13]).toBeCloseTo(30 + (9 - BOX_SUNK_METRES) / 2, 5);
    expect([box[0], box[5], box[10]]).toEqual([8, 9 + BOX_SUNK_METRES, 12]);
    // The cast from above draws the same stand-ins: they are gathered once.
    expect((to.passes[3] as Pass).counts.slice(1)).toEqual([2, 1]);
    // A bake with nothing standing casts nothing but the wipe's clean texture.
    const empty = new ShadeWindow();
    const bare = recorded();
    ride(empty, bare, 2);
    expect((bare.passes[0] as Pass).counts.slice(1)).toEqual([0, 0]);
    window.dispose();
    empty.dispose();
  });

  it('draws nothing on a frame with no bake due, and bakes again after 24 m into the other pair', () => {
    const window = new ShadeWindow();
    const to = recorded();
    ride(window, to, SHADE_PIECES.length);
    const first = window.sunTarget;
    const calls = to.calls.length;
    expect(ride(window, to, 30)).toEqual(Array.from({ length: 30 }, () => undefined));
    expect(to.calls).toHaveLength(calls);
    const on = { ...RIDER, x: RIDER.x + SHADE_REBAKE_METRES };
    const pieces = ride(window, to, SHADE_PIECES.length - 1, on);
    expect(pieces).toEqual(SHADE_PIECES.slice(0, -1));
    // Still showing the first while the second is drawn, and never drawing into what is shown.
    expect(window.sunTarget).toBe(first);
    for (const pass of to.passes.slice(6)) expect(pass.into).not.toBe(first);
    expect(ride(window, to, 1, on)).toEqual(['show']);
    expect(window.sunTarget).not.toBe(first);
    expect(window.sunTarget).toBe((to.passes[6] as Pass).into);
    window.dispose();
  });

  it('puts the bound target back when a pass throws, so the world is not drawn into a texture', () => {
    const window = new ShadeWindow();
    const to = recorded();
    ride(window, to, 1);
    to.fail = true;
    expect(() => window.step(to.renderer, RIDER, SUN, NO_BOXES)).toThrow('a pass that throws');
    expect(to.bound).toBeNull();
    expect(to.calls.at(-1)).toBe('back');
    window.dispose();
  });

  it('puts back the target that WAS bound, not the canvas', () => {
    // An edge smoothing's frame binds its own target around the world; a bake must not unbind it.
    const outer = shadeTarget(8);
    const window = new ShadeWindow();
    const to = recorded(outer);
    ride(window, to, 3);
    expect(to.bound).toBe(outer);
    window.dispose();
    outer.dispose();
  });

  /** `to`'s renderer with a `compile` that writes down what it was handed, and into what. */
  function writing(to: Recorded): { into: WebGLRenderTarget | null; meshes: number }[] {
    const written: { into: WebGLRenderTarget | null; meshes: number }[] = [];
    (
      to.renderer as unknown as { compile: (scene: { children: readonly unknown[] }) => void }
    ).compile = (scene) => {
      if (to.fail) throw new Error('a program that throws');
      written.push({ into: to.bound, meshes: scene.children.length });
    };
    return written;
  }

  it('writes its programs ahead of the first bake: both scenes, into a target, with nothing drawn and none kept — #4761', () => {
    // An edge smoothing's target is bound around the world: it is put back.
    const outer = shadeTarget(8);
    const window = new ShadeWindow();
    const to = recorded(outer);
    const written = writing(to);
    window.written(to.renderer);
    // The cast's three meshes, then the softening's one.
    expect(written.map((each) => each.meshes)).toEqual([3, 1]);
    // Into a target, as every pass is drawn: three keys a program on the
    // colour space it writes, which is the canvas's with none bound.
    for (const each of written) {
      expect(each.into).not.toBeNull();
      expect(each.into).not.toBe(outer);
    }
    expect(to.bound).toBe(outer);
    expect(to.calls).toEqual(['target', 'back']);
    expect(to.passes).toEqual([]);
    // The shade's own targets are made at its first bake, as before.
    expect(window.sunTarget).toBeUndefined();
    expect(window.aboveTarget).toBeUndefined();
    window.dispose();
    outer.dispose();
  });

  it('puts the bound target back when writing a program throws', () => {
    const window = new ShadeWindow();
    const to = recorded();
    writing(to);
    to.fail = true;
    expect(() => {
      window.written(to.renderer);
    }).toThrow('a program that throws');
    expect(to.bound).toBeNull();
    expect(to.calls.at(-1)).toBe('back');
    window.dispose();
  });

  it('writes no program ahead where the shade is off', () => {
    const window = new ShadeWindow();
    const to = recorded();
    const written = writing(to);
    window.setOn(false);
    window.written(to.renderer);
    expect(written).toEqual([]);
    expect(to.calls).toEqual([]);
    window.dispose();
  });

  it('bakes a window whole on one frame for the browser gate, when told to, and a piece a frame again after', () => {
    const window = new ShadeWindow();
    const to = recorded();
    shadeBakedWhole(true);
    try {
      expect(window.step(to.renderer, RIDER, SUN, NO_BOXES)).toBe('show');
      // Every pass of the bake, in the one call.
      expect(to.passes).toHaveLength(6);
      expect(window.pieces).toBe(SHADE_PIECES.length);
      expect(window.schedule.shown?.centre).toEqual(RIDER);
      // And nothing on a frame with no bake due.
      expect(window.step(to.renderer, RIDER, SUN, NO_BOXES)).toBeUndefined();
      expect(to.passes).toHaveLength(6);
    } finally {
      shadeBakedWhole(false);
    }
    const on = { ...RIDER, x: RIDER.x + SHADE_REBAKE_METRES };
    expect(window.step(to.renderer, on, SUN, NO_BOXES)).toBe('gather');
    expect(to.passes).toHaveLength(6);
    window.dispose();
  });

  it('bakes nothing under a sun at or below the horizon', () => {
    const window = new ShadeWindow();
    const to = recorded();
    for (const sun of [
      { x: 1, y: 0, z: 0 },
      { x: 0.8, y: -0.6, z: 0 },
    ]) {
      expect(window.step(to.renderer, RIDER, sun, NO_BOXES)).toBeUndefined();
    }
    expect(to.calls).toEqual([]);
    expect(window.pieces).toBe(0);
    window.dispose();
  });
});

describe('what the shaded programs are handed — #4682', () => {
  it('reads no shade before the first bake is whole, then the window’s two textures and where they lie', () => {
    const window = new ShadeWindow();
    const to = recorded();
    const uniforms = programUniforms();
    const blank = (name: string): boolean => {
      const image = (uniforms[name]?.value as { image: { width: number; data: Uint8Array } }).image;
      return image.width === 1 && [...image.data].every((byte) => byte === 0);
    };
    ride(window, to, SHADE_PIECES.length - 1);
    window.apply(1);
    // A texel that covers nothing, and no share of a shadow.
    expect(blank('oylShadeSun')).toBe(true);
    expect(blank('oylShadeAbove')).toBe(true);
    expect(uniforms['oylShadeShare']?.value).toBe(0);
    ride(window, to, 1);
    window.apply(0.35);
    expect(uniforms['oylShadeSun']?.value).toBe(window.sunTarget?.texture);
    expect(uniforms['oylShadeAbove']?.value).toBe(window.aboveTarget?.texture);
    // The weather's share of a sun shadow.
    expect(uniforms['oylShadeShare']?.value).toBe(0.35);
    const place = shadeWindowAt(RIDER, SUN);
    expect(numbers(uniforms['oylShadeSunFrame']?.value)).toEqual([
      place.sun.minU,
      place.sun.minV,
      1 / place.sun.span,
      1 / place.sun.span,
    ]);
    expect(numbers(uniforms['oylShadeAboveFrame']?.value)).toEqual([
      place.above.minU,
      place.above.minV,
      1 / place.above.span,
      1 / place.above.span,
    ]);
    const u = numbers(uniforms['oylShadeSunU']?.value) ?? [];
    const v = numbers(uniforms['oylShadeSunV']?.value) ?? [];
    expect(u[0]).toBeCloseTo(place.sun.u.x, 6);
    expect(u[2]).toBeCloseTo(place.sun.u.z, 6);
    expect(v[1]).toBeCloseTo(place.sun.v.y, 6);
    window.dispose();
  });

  it('reads what the bake was cast with: the frame the cast wrote is the frame the ground reads', () => {
    const window = new ShadeWindow();
    const to = recorded();
    const uniforms = programUniforms();
    ride(window, to, SHADE_PIECES.length);
    window.apply(1);
    expect(numbers(uniforms['oylShadeSunFrame']?.value)).toEqual((to.passes[0] as Pass).frame);
    expect(numbers(uniforms['oylShadeAboveFrame']?.value)).toEqual((to.passes[3] as Pass).frame);
    // And it goes on reading the first window's place while the second is being drawn.
    const on = { ...RIDER, x: RIDER.x + SHADE_REBAKE_METRES + 3 };
    ride(window, to, 4, on);
    window.apply(1);
    expect(numbers(uniforms['oylShadeSunFrame']?.value)).toEqual((to.passes[0] as Pass).frame);
    window.dispose();
  });

  it('holds no target and bakes nothing on a rung without the shade, and starts again on one with it', () => {
    const window = new ShadeWindow();
    const to = recorded();
    const uniforms = programUniforms();
    ride(window, to, SHADE_PIECES.length);
    window.apply(1);
    const sun = window.sunTarget;
    let disposed = 0;
    sun?.addEventListener('dispose', () => {
      disposed += 1;
    });
    window.setOn(false);
    expect(window.on).toBe(false);
    expect(disposed).toBe(1);
    expect(window.sunTarget).toBeUndefined();
    expect(window.aboveTarget).toBeUndefined();
    const calls = to.calls.length;
    expect(ride(window, to, 12)).toEqual(Array.from({ length: 12 }, () => undefined));
    expect(to.calls).toHaveLength(calls);
    window.apply(1);
    expect(uniforms['oylShadeSun']?.value).not.toBe(sun?.texture);
    expect(uniforms['oylShadeShare']?.value).toBe(0);
    // A rung above it again: a bake from its first piece, into new targets.
    window.setOn(true);
    expect(ride(window, to, SHADE_PIECES.length)).toEqual([...SHADE_PIECES]);
    expect(window.sunTarget).toBeDefined();
    expect(window.sunTarget).not.toBe(sun);
    window.dispose();
  });

  it('leaves no program reading its textures once it is disposed of', () => {
    const window = new ShadeWindow();
    const to = recorded();
    const uniforms = programUniforms();
    ride(window, to, SHADE_PIECES.length);
    window.apply(1);
    const sun = window.sunTarget?.texture;
    expect(uniforms['oylShadeSun']?.value).toBe(sun);
    window.dispose();
    expect(uniforms['oylShadeSun']?.value).not.toBe(sun);
    expect(uniforms['oylShadeShare']?.value).toBe(0);
  });
});

describe('the same two textures from a file — #4682, ADR 0117 D-5.6', () => {
  const axes = sunAxes(SUN);
  const dot = (a: ShadeVector, b: ShadeVector): number => a.x * b.x + a.y * b.y + a.z * b.z;
  const file: ShadeFile = {
    toward: [axes.toward.x, axes.toward.y, axes.toward.z],
    sun: {
      u: [axes.u.x, axes.u.y, axes.u.z],
      v: [axes.v.x, axes.v.y, axes.v.z],
      minU: dot(RIDER, axes.u) - 1500,
      minV: dot(RIDER, axes.v) - 1500,
      span: 3000,
    },
    above: { minX: RIDER.x - 1000, minZ: RIDER.z - 1000, span: 2000 },
  };
  const pictures = { sun: { name: 'sun' } as unknown as Texture, above: {} as Texture };

  it('hands the programs the file’s two textures and place, and draws no pass where it covers the rider', () => {
    const window = new ShadeWindow();
    const to = recorded();
    const uniforms = programUniforms();
    window.setFile(file, pictures);
    expect(ride(window, to, 20)).toEqual(['show', ...Array.from({ length: 19 }, () => undefined)]);
    expect(to.calls).toEqual([]);
    window.apply(1);
    expect(uniforms['oylShadeSun']?.value).toBe(pictures.sun);
    expect(uniforms['oylShadeAbove']?.value).toBe(pictures.above);
    expect(numbers(uniforms['oylShadeSunFrame']?.value)).toEqual([
      file.sun.minU,
      file.sun.minV,
      1 / 3000,
      1 / 3000,
    ]);
    expect(numbers(uniforms['oylShadeAboveFrame']?.value)).toEqual([
      file.above.minX,
      file.above.minZ,
      1 / 2000,
      1 / 2000,
    ]);
    expect(uniforms['oylShadeShare']?.value).toBe(1);
    window.dispose();
  });

  it('bakes on the device where the file does not reach, and lets go of a file', () => {
    const window = new ShadeWindow();
    const to = recorded();
    const uniforms = programUniforms();
    window.setFile(file, pictures);
    ride(window, to, 1);
    const outside = { ...RIDER, x: RIDER.x + 1200 };
    expect(ride(window, to, SHADE_PIECES.length, outside)).toEqual([...SHADE_PIECES]);
    window.apply(1);
    expect(uniforms['oylShadeSun']?.value).toBe(window.sunTarget?.texture);
    // Back inside: the file's again, with no pass.
    const passes = to.passes.length;
    expect(ride(window, to, 2)).toEqual(['show', undefined]);
    expect(to.passes).toHaveLength(passes);
    window.apply(1);
    expect(uniforms['oylShadeSun']?.value).toBe(pictures.sun);
    // Let go of: the device's from the next frame, and the file's pictures are not this window's to free.
    window.setFile(undefined);
    expect(ride(window, to, 1)).toEqual(['gather']);
    window.apply(1);
    expect(uniforms['oylShadeSun']?.value).not.toBe(pictures.sun);
    window.dispose();
  });
});

describe('the surfaces built with the shade’s code, and without it — #4682', () => {
  it('builds the road and the ground without it unless asked, as every surface was before', () => {
    for (const material of [road(), ground(), road(false), ground(false)]) {
      expect(receivesShade(material)).toBe(false);
      const { fragment, key, uniforms } = compiled(material);
      expect(key).not.toContain('oyl-shade');
      expect(fragment).not.toContain('oylShade');
      expect(uniforms['oylShadeSun']).toBeUndefined();
    }
  });

  it('builds both with it when asked, keyed apart, after three has summed the light', () => {
    for (const [name, plain, shaded] of [
      ['road', road(false), road(true)],
      ['ground', ground(false), ground(true)],
    ] as const) {
      expect(receivesShade(shaded), name).toBe(true);
      const { vertex, fragment, key, uniforms } = compiled(shaded);
      // A program of its own: the last rung's is not this one with a switch in it.
      expect(key, name).toBe(`${compiled(plain).key}|oyl-shade`);
      const summed = fragment.indexOf('#include <lights_fragment_end>');
      expect(summed).toBeGreaterThan(0);
      expect(fragment.indexOf(SHADE_RECEIVER_SAMPLES)).toBeGreaterThan(summed);
      // The sun's light by the sun's texture and the sky's by the one from above.
      expect(fragment).toContain('reflectedLight.directDiffuse *= oylLit;');
      expect(fragment).toContain(
        'reflectedLight.indirectDiffuse *= oylShadeSky( oylCover.r, oylCover.g );',
      );
      // Where the fragment is in the world, from the vertex.
      expect(vertex).toContain('varying vec3 vOylShadeWorld;');
      expect(vertex.indexOf('vOylShadeWorld = ( modelMatrix')).toBeGreaterThan(
        vertex.indexOf('#include <begin_vertex>'),
      );
      for (const uniform of [
        'oylShadeSun',
        'oylShadeAbove',
        'oylShadeSunU',
        'oylShadeSunV',
        'oylShadeSunFrame',
        'oylShadeAboveFrame',
        'oylShadeShare',
      ]) {
        expect(uniforms[uniform], `${name} ${uniform}`).toBeDefined();
        expect(fragment, `${name} ${uniform}`).toContain(`${uniform};`);
      }
    }
  });

  it('shades with the function this file’s twin matches', () => {
    const lit = glslFunction(compiled(ground(true)).fragment, 'oylShadeLit');
    for (const [shade, fleck, share] of [
      [0, 0.5, 1],
      [0.4, 0.2, 1],
      [0.4, 0.9, 0.35],
      [1, 1, 1],
    ] as const) {
      expect(lit(shade, fleck, share)).toBeCloseTo(shadeLit(shade, fleck, share), 12);
    }
  });

  it('shades the pavements and the footways, which lie on the ground', () => {
    const paving = { colour: texture(), normal: texture() };
    const pavement = new PavementBelt('realistic', paving).mesh.material as never;
    const footway = new FootwayBelt().mesh.material as never;
    for (const material of [pavement, footway]) {
      expect(receivesShade(material)).toBe(true);
      expect(compiled(material).fragment).toContain(SHADE_RECEIVER_SAMPLES);
    }
    // And no stylised pavement: the stylised world draws no shade.
    expect(receivesShade(new PavementBelt('stylised').mesh.material as never)).toBe(false);
  });

  it('throws, naming #4682, where three’s program no longer holds an include it is spliced at', () => {
    for (const [stage, include] of [
      ['vertex', '#include <begin_vertex>'],
      ['fragment', '#include <lights_fragment_end>'],
    ] as const) {
      expect(() =>
        compiled(
          road(true),
          stage === 'vertex' ? VERTEX.replace(include, '') : VERTEX,
          stage === 'fragment' ? FRAGMENT.replace(include, '') : FRAGMENT,
        ),
      ).toThrow(
        `three's ${stage} shader no longer holds ${include}, where #4682's shade is spliced in`,
      );
    }
  });
});
