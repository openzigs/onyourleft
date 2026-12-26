// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `three-renderer.ts` §`EdgeSmoother` — #4638: what each smoothing draws, in
 * what order, and the mark on its target that keeps the picture the canvas's
 * own.
 *
 * ⚠️ Nothing here names the rendering library (`three-seam.test.ts`): the
 * world is any object, and three's two constants are written as their
 * values, `'srgb'` and 1009.
 *
 * jsdom has no WebGL, so the renderer here records what it is asked. What the
 * GPU then draws is held in the pinned Chromium by `game.browser.spec.ts`
 * §"#4638", and what it costs the test tablet is validation 0002 Part AH.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  EDGE_SMOOTHINGS,
  QUALITY_LADDER,
  REALISTIC_FLOOR,
  REALISTIC_LADDER,
  RENDER_SCALE_STORAGE_KEY,
  SMOOTHED_RENDER_SCALE,
  capRenderScale,
  deviceRung,
  smoothedRung,
  startingEdgeSmoothing,
  type EdgeSmoothing,
  type QualitySettings,
} from './quality';
import { EdgeSmoother, MSAA_SAMPLES, smoothingTarget } from './three-renderer';

type Render = EdgeSmoother['render'];
type WebGLRenderer = Parameters<Render>[0];
type Scene = Parameters<Render>[1];
type Camera = Parameters<Render>[2];
type WebGLRenderTarget = ReturnType<typeof smoothingTarget>;
type Vector2 = Parameters<WebGLRenderer['getDrawingBufferSize']>[0];
/** As much of a pass's material as is read here. */
interface PassMaterial {
  readonly name: string;
  readonly toneMapped: boolean;
  readonly uniforms: Readonly<Record<string, { value: unknown } | undefined>>;
}

/** three's `SRGBColorSpace` and `UnsignedByteType`, by value. */
const SRGB = 'srgb';
const UNSIGNED_BYTE = 1009;

const aWorld = (): Scene => ({}) as Scene;

interface Recorded {
  readonly renderer: WebGLRenderer;
  readonly calls: string[];
  readonly passes: { material: PassMaterial; into: WebGLRenderTarget | null }[];
  readonly info: { autoReset: boolean };
  size: [number, number];
  failWorld: boolean;
}

function recorded(world: Scene): Recorded {
  const calls: string[] = [];
  const passes: Recorded['passes'] = [];
  const info = {
    autoReset: true,
    reset: () => {
      calls.push('reset');
    },
  };
  let bound: WebGLRenderTarget | null = null;
  const state: Recorded = {
    calls,
    passes,
    info,
    size: [2560, 1600],
    failWorld: false,
    renderer: {
      info,
      getDrawingBufferSize: (into: Vector2) => into.set(state.size[0], state.size[1]),
      setRenderTarget: (target: WebGLRenderTarget | null) => {
        bound = target;
        calls.push(target === null ? 'canvas' : 'target');
      },
      render: (scene: Scene) => {
        if (scene === world) {
          calls.push(`world:${info.autoReset ? 'resetting' : 'counting'}`);
          if (state.failWorld) throw new Error('a frame that throws');
          return;
        }
        calls.push('pass');
        passes.push({
          material: (scene.children[0] as unknown as { material: PassMaterial }).material,
          into: bound,
        });
      },
    } as unknown as WebGLRenderer,
  };
  return state;
}

const camera = {} as Camera;

describe('the target a smoothed frame is drawn into — #4638', () => {
  it('is marked so that three draws into it exactly as into the canvas — #703’s fog table', () => {
    for (const mode of ['fxaa', 'msaa'] as const) {
      const target = smoothingTarget(mode, 640, 400);
      // three's three sites ask this flag and this colour space
      // (`three-renderer.ts` §`EdgeSmoother`): tone mapping kept, the output space
      // written, `fogColor` converted to it.
      expect((target as { isXRRenderTarget?: boolean }).isXRRenderTarget, mode).toBe(true);
      expect(target.texture.colorSpace, mode).toBe(SRGB);
      // One format for the multisampled buffer and what it resolves into.
      expect(target.texture.internalFormat, mode).toBe('RGBA8');
      expect(target.texture.type, mode).toBe(UNSIGNED_BYTE);
      expect(target.texture.generateMipmaps, mode).toBe(false);
      expect(target.depthBuffer, mode).toBe(true);
      expect([target.width, target.height], mode).toEqual([640, 400]);
      target.dispose();
    }
  });

  it('holds two samples a pixel for msaa and one for fxaa', () => {
    expect(MSAA_SAMPLES).toBe(2);
    const msaa = smoothingTarget('msaa', 8, 8);
    const fxaa = smoothingTarget('fxaa', 8, 8);
    expect(msaa.samples).toBe(2);
    expect(fxaa.samples).toBe(0);
    msaa.dispose();
    fxaa.dispose();
  });
});

describe('EdgeSmoother.render — #4638', () => {
  it('draws the world straight to the canvas with none: no target, no pass, three’s counters its own', () => {
    const world = aWorld();
    const gl = recorded(world);
    const smoother = new EdgeSmoother();
    smoother.render(gl.renderer, world, camera, 'none');
    expect(gl.calls).toEqual(['world:resetting']);
    expect(smoother.target).toBeUndefined();
    smoother.dispose();
  });

  it('draws the world into a target the drawing buffer’s size, then one FXAA pass to the canvas', () => {
    const world = aWorld();
    const gl = recorded(world);
    const smoother = new EdgeSmoother();
    smoother.render(gl.renderer, world, camera, 'fxaa');
    // The world and the pass are counted together, and the canvas is bound
    // again before the pass.
    expect(gl.calls).toEqual(['reset', 'target', 'world:counting', 'canvas', 'pass']);
    expect(gl.info.autoReset).toBe(true);
    const target = smoother.target as WebGLRenderTarget;
    expect([target.width, target.height, target.samples]).toEqual([2560, 1600, 0]);
    const [pass] = gl.passes;
    expect(pass?.into).toBeNull();
    expect(pass?.material.name).toBe('oyl-edge-fxaa');
    expect(pass?.material.uniforms.tDiffuse?.value).toBe(target.texture);
    // One texel of the frame it filters.
    const texel = pass?.material.uniforms.resolution?.value as Vector2;
    expect([texel.x, texel.y]).toEqual([1 / 2560, 1 / 1600]);
    expect(pass?.material.toneMapped).toBe(false);
    smoother.dispose();
  });

  it('draws msaa into two samples a pixel and copies what they resolve to', () => {
    const world = aWorld();
    const gl = recorded(world);
    const smoother = new EdgeSmoother();
    smoother.render(gl.renderer, world, camera, 'msaa');
    expect(gl.calls).toEqual(['reset', 'target', 'world:counting', 'canvas', 'pass']);
    expect(smoother.target?.samples).toBe(MSAA_SAMPLES);
    expect(gl.passes[0]?.material.name).toBe('oyl-edge-copy');
    expect(gl.passes[0]?.material.uniforms.tDiffuse?.value).toBe(smoother.target?.texture);
    smoother.dispose();
  });

  it('keeps one target while the frame’s size holds, resizes it with the drawing buffer, and remakes it for another mode', () => {
    const world = aWorld();
    const gl = recorded(world);
    const smoother = new EdgeSmoother();
    smoother.render(gl.renderer, world, camera, 'fxaa');
    const first = smoother.target as WebGLRenderTarget;
    smoother.render(gl.renderer, world, camera, 'fxaa');
    expect(smoother.target).toBe(first);
    // The ladder's reduced rung: 0.83 of each side.
    gl.size = [2124, 1328];
    smoother.render(gl.renderer, world, camera, 'fxaa');
    expect(smoother.target).toBe(first);
    expect([first.width, first.height]).toEqual([2124, 1328]);
    const texel = gl.passes.at(-1)?.material.uniforms.resolution?.value as Vector2;
    expect([texel.x, texel.y]).toEqual([1 / 2124, 1 / 1328]);
    // Samples are fixed when a target's buffers are made.
    let disposed = 0;
    first.addEventListener('dispose', () => {
      disposed += 1;
    });
    smoother.render(gl.renderer, world, camera, 'msaa');
    expect(smoother.target).not.toBe(first);
    expect(smoother.target?.samples).toBe(MSAA_SAMPLES);
    expect(disposed).toBe(1);
    smoother.dispose();
  });

  it('lets its target go when the rung goes back to none', () => {
    const world = aWorld();
    const gl = recorded(world);
    const smoother = new EdgeSmoother();
    smoother.render(gl.renderer, world, camera, 'msaa');
    const target = smoother.target as WebGLRenderTarget;
    let disposed = 0;
    target.addEventListener('dispose', () => {
      disposed += 1;
    });
    smoother.render(gl.renderer, world, camera, 'none');
    expect(disposed).toBe(1);
    expect(smoother.target).toBeUndefined();
    expect(gl.calls.at(-1)).toBe('world:resetting');
    smoother.dispose();
  });

  it('binds the canvas again and hands three its counters back when the world’s frame throws', () => {
    const world = aWorld();
    const gl = recorded(world);
    gl.failWorld = true;
    const smoother = new EdgeSmoother();
    expect(() => {
      smoother.render(gl.renderer, world, camera, 'fxaa');
    }).toThrow('a frame that throws');
    expect(gl.calls).toEqual(['reset', 'target', 'world:counting', 'canvas']);
    expect(gl.info.autoReset).toBe(true);
    smoother.dispose();
  });
});

describe('the rungs and the view — #4638', () => {
  it('asks for no smoothing on any rung of either ladder: it is the device’s to start with', () => {
    expect(EDGE_SMOOTHINGS).toEqual(['none', 'fxaa', 'msaa']);
    const rungs = [...REALISTIC_LADDER, ...QUALITY_LADDER];
    expect(rungs.length).toBeGreaterThanOrEqual(10);
    for (const rung of rungs) expect(rung.edgeSmoothing, rung.label).toBe('none');
  });

  it('has the view draw every frame through the smoother, with its rung’s setting', () => {
    const view = readFileSync(new URL('./three-renderer.ts', import.meta.url), 'utf8');
    expect(view).toContain(
      'this.#edges.render(this.#renderer, this.#scene, this.#camera, this.#quality.edgeSmoothing);',
    );
    expect(view).toContain('this.#edges.dispose();');
  });
});

const nothing = { getItem: () => null };
const storing = (value: string) => ({
  getItem: (key: string) => (key === RENDER_SCALE_STORAGE_KEY ? value : null),
});

describe('the smoothing a ride starts with — #4638', () => {
  it('is fxaa in the Android app from two pixels a CSS pixel, and none everywhere else', () => {
    expect(startingEdgeSmoothing(nothing, { shell: 'android', devicePixelRatio: 2 })).toBe('fxaa');
    expect(startingEdgeSmoothing(nothing, { shell: 'android', devicePixelRatio: 2.625 })).toBe(
      'fxaa',
    );
    expect(startingEdgeSmoothing(undefined, { shell: 'android', devicePixelRatio: 3 })).toBe(
      'fxaa',
    );
    // A screen of fewer pixels, where 0.83 of them is a softer picture.
    expect(startingEdgeSmoothing(nothing, { shell: 'android', devicePixelRatio: 1.5 })).toBe(
      'none',
    );
    // The iOS app starts at 0.67, and nobody timed the pass there; nor in a browser.
    expect(startingEdgeSmoothing(nothing, { shell: 'ios', devicePixelRatio: 2 })).toBe('none');
    expect(startingEdgeSmoothing(nothing, { shell: undefined, devicePixelRatio: 2 })).toBe('none');
  });

  it('is none on a device that stored a render-scale ceiling, which is how the ladder’s own frame is drawn again', () => {
    const tablet = { shell: 'android', devicePixelRatio: 2 } as const;
    expect(startingEdgeSmoothing(storing('1'), tablet)).toBe('none');
    expect(startingEdgeSmoothing(storing('0.67'), tablet)).toBe('none');
    // A stray value is no ceiling, and takes nothing away.
    for (const stray of ['', 'abc', '0', '-1', '1.5']) {
      expect(startingEdgeSmoothing(storing(stray), tablet), stray).toBe('fxaa');
    }
  });

  it('draws the realistic top at 0.83 with the smoothing, the rungs below it at 0.83 of their own scale, and nothing else of any moves', () => {
    expect(SMOOTHED_RENDER_SCALE).toBe(0.83);
    expect(smoothedRung(REALISTIC_LADDER[0] as QualitySettings, 'fxaa').renderScale).toBe(0.83);
    const above = REALISTIC_LADDER.slice(0, -1);
    expect(above).toHaveLength(5);
    for (const rung of above) {
      const smoothed = smoothedRung(rung, 'fxaa');
      expect(smoothed.edgeSmoothing, rung.label).toBe('fxaa');
      expect(smoothed.renderScale, rung.label).toBeCloseTo(0.83 * rung.renderScale, 10);
      expect(
        { ...smoothed, edgeSmoothing: 'none', renderScale: rung.renderScale },
        rung.label,
      ).toEqual(rung);
    }
  });

  it('is switched off by the ladder: the realistic floor keeps the pixels and drops the pass, and every stylised rung is itself', () => {
    const above = smoothedRung(REALISTIC_LADDER.at(-2) as QualitySettings, 'fxaa');
    expect(smoothedRung(REALISTIC_FLOOR, 'fxaa')).toEqual({
      ...REALISTIC_FLOOR,
      renderScale: above.renderScale,
    });
    expect(REALISTIC_FLOOR.edgeSmoothing).toBe('none');
    for (const rung of QUALITY_LADDER) expect(smoothedRung(rung, 'fxaa'), rung.label).toBe(rung);
    // And with nothing to start with, every rung is itself.
    for (const rung of REALISTIC_LADDER) expect(smoothedRung(rung, 'none'), rung.label).toBe(rung);
  });

  it('sits under a render-scale ceiling: a lower one still binds, and a higher one adds no pixels', () => {
    const top = REALISTIC_LADDER[0] as QualitySettings;
    const smoothed = smoothedRung(top, 'fxaa');
    expect(capRenderScale(smoothed, 0.67)).toEqual({ ...smoothed, renderScale: 0.67 });
    expect(capRenderScale(smoothed, 1)).toBe(smoothed);
  });

  it('gives sharpness up on the first step down on every device, whatever scale its ride starts at — #4933', () => {
    // An Android tablet, an iPad, a browser, and a device that stored a ceiling.
    const devices: readonly (readonly [EdgeSmoothing, number | undefined, number])[] = [
      ['fxaa', undefined, 0.83],
      ['none', 0.67, 0.67],
      ['none', undefined, 1],
      ['none', 0.9, 0.9],
      ['none', 1, 1],
    ];
    for (const [smoothing, cap, starts] of devices) {
      const drawn = REALISTIC_LADDER.map((rung) => deviceRung(rung, smoothing, cap));
      const name = `${smoothing} under ${String(cap)}`;
      expect(drawn[0]?.renderScale, name).toBe(starts);
      expect(drawn[1]?.renderScale, name).toBeCloseTo(0.83 * starts, 10);
      // And no rung below draws a pixel more than the one above it.
      drawn.slice(1).forEach((rung, at) => {
        expect(rung.renderScale, `${name}, rung ${String(at + 1)}`).toBeLessThanOrEqual(
          drawn[at]?.renderScale ?? 0,
        );
      });
      // The first step takes the pixels and the camera's work, and leaves the smoothing.
      expect({
        ...drawn[1],
        renderScale: starts,
        capture: true,
        presence: true,
        label: '',
      }).toEqual({ ...drawn[0], label: '' });
    }
  });

  it('hands a device with neither its rung itself, and draws a stylised rung under the ceiling as before — #4933', () => {
    for (const rung of [...REALISTIC_LADDER, ...QUALITY_LADDER]) {
      expect(deviceRung(rung, 'none', undefined), rung.label).toBe(rung);
      expect(deviceRung(rung, 'none', 1), rung.label).toBe(rung);
    }
    for (const rung of QUALITY_LADDER) {
      expect(deviceRung(rung, 'fxaa', 0.67), rung.label).toEqual(capRenderScale(rung, 0.67));
    }
  });
});
