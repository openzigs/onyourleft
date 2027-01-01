// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The picture of the rider in Settings, without its files — #5170. What it is
 * asked for, the standard world's rider, what a missing file does, and when it
 * draws. That the realistic rider in it is the one a ride draws is held over
 * the committed files in `realistic-textures.test.ts` §"the rider in Settings".
 */

import { statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TRANSCODER_FILES, transcoderSource } from '../../tools/basis/transcoder-plugin';
import { KIT_PALETTE, riderKitFor } from './bicycle';
import { blindCanvas, blindWebGl2, losableCanvas } from './blind-webgl-testing';
import { REALISTIC_RIDER_DOWNLOAD_SIZE_TEXT } from './realistic-assets';
import {
  PREVIEW_FIRST_TURN,
  pictureStays,
  previewMarker,
  previewWorld,
  type RiderPreviewChoice,
} from './rider-preview';
import {
  createRiderPreview,
  RiderBelt,
  RiderPreviewModels,
  RiderPreviewScene,
  type RealisticLoaders,
} from './three-renderer';

const HOUSE: RiderPreviewChoice = { body: undefined, kit: undefined, paint: undefined };
const PURPLE: RiderPreviewChoice = { ...HOUSE, kit: 'purple' };

/** Loaders of a device whose files are missing, and what each was asked for. */
function missing(): { readonly loaders: RealisticLoaders; readonly asked: string[] } {
  const asked: string[] = [];
  const refused = (url: string): Promise<never> => {
    asked.push(url);
    return Promise.reject(new Error('not here'));
  };
  return { loaders: { model: refused, texture: refused, sky: refused }, asked };
}

/** Everything a drawn mesh is, as text: its place, its size and each instance's colour and matrix. */
function drawnOf(belt: RiderBelt): string {
  const said: unknown[] = [];
  belt.group.updateWorldMatrix(true, true);
  belt.group.traverseVisible((node) => {
    const mesh = node as unknown as {
      readonly isInstancedMesh?: boolean;
      readonly count: number;
      readonly geometry: {
        readonly attributes: Record<
          string,
          {
            readonly count: number;
            readonly itemSize: number;
            readonly array: ArrayLike<number>;
            readonly isInstancedBufferAttribute?: boolean;
          }
        >;
      };
      readonly instanceMatrix: { readonly array: ArrayLike<number> };
      readonly instanceColor: { readonly array: ArrayLike<number> } | null;
    };
    if (mesh.isInstancedMesh !== true) return;
    said.push([
      mesh.geometry.attributes['position']?.count,
      // What each rider wears is an attribute per instance (#623).
      Object.entries(mesh.geometry.attributes)
        .filter(([, each]) => each.isInstancedBufferAttribute === true)
        .map(([name, each]) => [name, Array.from(each.array).slice(0, mesh.count * each.itemSize)]),
      Array.from(mesh.instanceMatrix.array).slice(0, mesh.count * 16),
      Array.from(mesh.instanceColor?.array ?? []).slice(0, mesh.count * 3),
    ]);
  });
  return JSON.stringify(said);
}

describe('which world the picture is in — #5170, #5305', () => {
  it.each([
    { inShell: true, realisticChosen: true, riding: false, world: 'realistic' },
    // Its files are inside it, so a ride is no reason to wait.
    { inShell: true, realisticChosen: true, riding: true, world: 'realistic' },
    { inShell: false, realisticChosen: true, riding: false, world: 'realistic' },
    { inShell: false, realisticChosen: true, riding: true, world: 'stylised' },
    { inShell: true, realisticChosen: false, riding: false, world: 'stylised' },
    { inShell: false, realisticChosen: false, riding: false, world: 'stylised' },
  ] as const)('is $world: app $inShell, chosen $realisticChosen, riding $riding', (each) => {
    expect(previewWorld(each)).toBe(each.world);
  });

  it('stands the rider on the ground, upright and still, turned as asked', () => {
    const marker = previewMarker(Math.PI / 2, { ...HOUSE, body: 'female' });
    expect(marker).toMatchObject({ kind: 'rider', x: 0, y: 0, z: 0, lean: 0, body: 'female' });
    expect(marker.headingX).toBeCloseTo(1);
    expect(marker.headingZ).toBeCloseTo(0);
  });
});

describe('whether the picture stays in view — #5170', () => {
  const phone = { port: 760, picture: 313, beside: false, text: 16 };
  it('does where the choices under it keep fourteen lines of the page’s own text', () => {
    expect(pictureStays(phone)).toBe(true);
    expect(pictureStays({ ...phone, port: 313 + 14 * 16 })).toBe(true);
    expect(pictureStays({ ...phone, port: 313 + 14 * 16 - 1 })).toBe(false);
  });
  it('does not where larger text has taken that room, in the same window', () => {
    expect(pictureStays({ ...phone, picture: 500, text: 32 })).toBe(false);
    // The picture no taller, and the text alone larger.
    expect(pictureStays({ ...phone, text: 32 })).toBe(false);
  });
  it('does beside the choices wherever it fits in the window itself', () => {
    expect(pictureStays({ ...phone, beside: true, picture: 760, text: 32 })).toBe(true);
    expect(pictureStays({ ...phone, beside: true, picture: 761 })).toBe(false);
  });
});

describe('the standard world’s rider in the picture — #5170', () => {
  it('is what the game’s own belt draws of the same rider in the same kit', async () => {
    const stage = new RiderPreviewScene(undefined);
    const game = new RiderBelt();
    await expect(stage.show(PURPLE)).resolves.toBe('stylised');
    game.setRiderKit(riderKitFor('purple'));
    game.place([previewMarker(PREVIEW_FIRST_TURN, PURPLE)]);
    const drawn = drawnOf(stage.belt as RiderBelt);
    // Non-vacuity: a rider is in it.
    expect(drawn.length).toBeGreaterThan(1_000);
    expect(drawn).toBe(drawnOf(game));
    await stage.show(HOUSE);
    expect((stage.belt as RiderBelt).riderKit).toEqual(KIT_PALETTE.house.kit);
    expect(drawnOf(stage.belt as RiderBelt)).not.toBe(drawn);
    game.dispose();
    stage.dispose();
  });

  it('is turned where it stands', async () => {
    const stage = new RiderPreviewScene(undefined);
    await stage.show(HOUSE);
    const before = drawnOf(stage.belt as RiderBelt);
    stage.turnTo(PREVIEW_FIRST_TURN + 1);
    expect(drawnOf(stage.belt as RiderBelt)).not.toBe(before);
    stage.turnTo(PREVIEW_FIRST_TURN);
    expect(drawnOf(stage.belt as RiderBelt)).toBe(before);
    stage.dispose();
  });

  it('is what is drawn, and shown, where the realistic rider’s files are missing', async () => {
    const { loaders, asked } = missing();
    const stage = new RiderPreviewScene(new RiderPreviewModels(loaders, false));
    await expect(stage.show(PURPLE)).resolves.toBe('stylised');
    expect(asked.length).toBeGreaterThan(0);
    expect(stage.belt).toBeInstanceOf(RiderBelt);
    expect(stage.belt.group.visible).toBe(true);
    // No file of the world round the rider was asked for: no sky, no road, no tree.
    expect(asked.every((url) => /\/(rider|aero_bike)[^/]*$/.test(url))).toBe(true);
    stage.dispose();
  });

  it('draws the last of two choices made at once', async () => {
    const stage = new RiderPreviewScene(new RiderPreviewModels(missing().loaders, false));
    const [first, second] = await Promise.all([stage.show(PURPLE), stage.show(HOUSE)]);
    expect([first, second]).toEqual([undefined, 'stylised']);
    expect((stage.belt as RiderBelt).riderKit).toEqual(KIT_PALETTE.house.kit);
    stage.dispose();
  });
});

describe('what a browser’s host is asked for — #5305, ADR 0123 D-8', () => {
  afterEach(() => vi.unstubAllGlobals());

  const named = (url: string): string => url.slice(url.lastIndexOf('/') + 1);
  const isBody = (file: string): boolean => /^rider[^/]*\.glb$/.test(file);
  const BOTH = ['rider.glb', 'rider_female.glb'];
  const RIDERS = ['male', 'female', undefined] as const;

  /** Loaders that give every model but those `refused`, and no map. */
  function partly(refused: readonly string[]): ReturnType<typeof missing> {
    const without = missing();
    return {
      asked: without.asked,
      loaders: {
        ...without.loaders,
        model: (url) => {
          if (refused.includes(named(url))) return without.loaders.model(url);
          without.asked.push(url);
          return Promise.resolve({ traverse: () => undefined } as never);
        },
      },
    };
  }

  it.each([
    { refused: [] },
    { refused: ['rider.glb'] },
    { refused: ['rider_female.glb'] },
    { refused: BOTH },
  ])('is the same whoever is chosen, with $refused refused', async ({ refused }) => {
    const first: string[][] = [];
    for (const body of RIDERS) {
      const { loaders, asked } = partly(refused);
      const stage = new RiderPreviewScene(new RiderPreviewModels(loaders, true));
      await stage.show({ ...HOUSE, body });
      first.push(asked.map(named));
      expect(first.at(-1)?.filter(isBody), 'both, together and in one order').toEqual(BOTH);
      // Whoever is chosen next, held or refused, nobody is asked for again.
      asked.length = 0;
      for (const next of [...RIDERS, ...RIDERS]) await stage.show({ ...HOUSE, body: next });
      expect(asked, String(body)).toEqual([]);
      // And another paint is that paint's maps, and no body.
      await stage.show({ ...HOUSE, body, paint: 'black-green' });
      expect(asked.length).toBeGreaterThan(0);
      expect(asked.map(named).every((file) => file.startsWith('aero_bike_paint'))).toBe(true);
      stage.dispose();
    }
    expect(first[1]).toEqual(first[0]);
    expect(first[2]).toEqual(first[0]);
  });

  it('comes to the size Settings says', async () => {
    const { loaders, asked } = partly([]);
    const stage = new RiderPreviewScene(new RiderPreviewModels(loaders, true));
    await stage.show(HOUSE);
    stage.dispose();
    // Two riders, the bicycle and nine maps, and what reads the maps.
    expect(new Set(asked).size).toBe(12);
    const web = fileURLToPath(new URL('../../', import.meta.url));
    const bytes = [
      ...[...new Set(asked)].map((url) => join(web, 'public/realistic', named(url))),
      ...TRANSCODER_FILES.map((file) => transcoderSource(web, file)),
    ].reduce((sum, path) => sum + statSync(path).size, 0);
    expect(REALISTIC_RIDER_DOWNLOAD_SIZE_TEXT).toBe(
      `About ${String(Math.round(bytes / 1_000_000))} MB`,
    );
  });

  it('is both bodies in a browser, and in an installed app only what the rider chosen needs', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const bodiesOf = async (): Promise<string[]> => {
      const { loaders, asked } = missing();
      const picture = createRiderPreview(blindCanvas(), 'realistic', loaders);
      await picture?.show({ ...HOUSE, body: 'male' });
      picture?.destroy();
      return asked.map(named).filter(isBody);
    };
    expect(await bodiesOf()).toEqual(BOTH);
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    expect(await bodiesOf()).toEqual(['rider.glb']);
  });
});

describe('when the picture draws — #5170', () => {
  let frames: (() => void)[] = [];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frames.push(frame));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames[id - 1] = () => undefined;
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Runs what was asked for, and says how many frames that was. */
  function run(): number {
    const due = frames;
    frames = [];
    for (const frame of due) frame();
    return due.length;
  }

  it('is once for each change, and never otherwise', async () => {
    const picture = createRiderPreview(blindCanvas(), 'stylised');
    if (picture === undefined) throw new Error('no picture on a canvas that has a context');
    picture.resize(300, 200, 1);
    expect(run(), 'before there is a rider to draw').toBe(0);
    await picture.show(HOUSE);
    expect(run()).toBe(1);
    expect(run(), 'with nothing changed').toBe(0);
    picture.turnTo(1);
    picture.turnTo(2);
    expect(run(), 'two turns before one frame').toBe(1);
    await picture.show(PURPLE);
    expect(run()).toBe(1);
    expect(run()).toBe(0);
    picture.destroy();
  });

  it('draws in the open whatever a ride left behind, and puts that back', async () => {
    // What the ride's shaders are handed is module state: read off a rider's own material.
    const game = new RiderBelt();
    const chunks = (stage: 'vertex' | 'fragment'): string =>
      [
        ...['common', `fog_pars_${stage}`, 'beginnormal_vertex', 'defaultnormal_vertex'],
        ...['begin_vertex', 'project_vertex', 'color_vertex', 'uv_vertex', `fog_${stage}`],
        ...['clipping_planes_fragment', 'map_fragment', 'color_fragment', 'lights_fragment_maps'],
        ...['lights_lambert_fragment', 'lights_fragment_end', 'opaque_fragment'],
      ]
        .map((name) => `#include <${name}>`)
        .join('\n');
    const shader = {
      uniforms: {},
      vertexShader: chunks('vertex'),
      fragmentShader: chunks('fragment'),
    };
    game.material.onBeforeCompile(shader as never, undefined as never);
    const glow = (shader.uniforms as Record<string, { value: { toArray(): number[] } }>)[
      'oylTailLampGlow'
    ];
    if (glow === undefined) throw new Error('the bicycle’s tail lamp reads no glow');
    const held = glow.value;
    const dusk = { toArray: () => [3, 1, 1] };
    glow.value = dusk;
    const during: unknown[] = [];
    const blind = blindWebGl2() as Record<string, (...args: unknown[]) => unknown>;
    const context = new Proxy(blind, {
      get(target, property): unknown {
        if (typeof property === 'string' && property.startsWith('draw')) {
          return () => void during.push(glow.value.toArray());
        }
        return Reflect.get(target, property, target);
      },
    });
    const canvas = { ...blindCanvas(), getContext: () => context } as unknown as HTMLCanvasElement;
    const picture = createRiderPreview(canvas, 'stylised');
    picture?.resize(300, 200, 1);
    await picture?.show(HOUSE);
    run();
    expect(during.length).toBeGreaterThan(0);
    for (const each of during) expect(each).toEqual([0, 0, 0]);
    expect(glow.value).toBe(dusk);
    glow.value = held;
    picture?.destroy();
    game.dispose();
  });

  it('gives its context back when it is left, and draws nothing more', async () => {
    const { canvas, lost } = losableCanvas();
    const picture = createRiderPreview(canvas, 'stylised');
    picture?.resize(300, 200, 1);
    await picture?.show(HOUSE);
    expect(lost()).toBe(0);
    picture?.destroy();
    expect(lost()).toBe(1);
    run();
    picture?.turnTo(2);
    await picture?.show(PURPLE);
    expect(run()).toBe(0);
    picture?.destroy();
    expect(lost()).toBe(1);
  });

  it('says nothing about a choice another was made over while its files were loading', async () => {
    const { canvas } = losableCanvas();
    const picture = createRiderPreview(canvas, 'realistic', missing().loaders);
    if (picture === undefined) throw new Error('no picture');
    const [first, second] = await Promise.all([picture.show(PURPLE), picture.show(HOUSE)]);
    expect([first, second]).toEqual([undefined, 'stylised']);
    picture.destroy();
  });

  it('says nothing about a choice another was made over, however late it is ready', async () => {
    // A device that links beside the page, and has not linked yet.
    let linked = false;
    const parallel = { COMPLETION_STATUS_KHR: 'linked yet' };
    const blind = blindWebGl2() as Record<string, (...args: unknown[]) => unknown>;
    const context = new Proxy(blind, {
      get(target, property): unknown {
        const answer: unknown = Reflect.get(target, property, target);
        if (property === 'getExtension') {
          return (name: string) => (name === 'KHR_parallel_shader_compile' ? parallel : null);
        }
        if (property === 'isContextLost') return () => false;
        if (property === 'getProgramParameter') {
          return (program: unknown, asked: unknown) =>
            asked === parallel.COMPLETION_STATUS_KHR
              ? linked
              : (answer as (...args: unknown[]) => unknown)(program, asked);
        }
        return answer;
      },
    });
    const canvas = { ...blindCanvas(), getContext: () => context } as unknown as HTMLCanvasElement;
    const picture = createRiderPreview(canvas, 'stylised');
    if (picture === undefined) throw new Error('no picture');
    picture.resize(300, 200, 1);
    const answers: unknown[] = [];
    const first = picture.show(HOUSE).then((world) => answers.push(['first', world]));
    await new Promise((later) => setTimeout(later, 60));
    // Not said to be drawn, and not drawn, before its shaders are there.
    expect(answers).toEqual([]);
    expect(run()).toBe(0);
    const second = picture.show(PURPLE).then((world) => answers.push(['second', world]));
    linked = true;
    await Promise.all([first, second]);
    expect(answers).toContainEqual(['first', undefined]);
    expect(answers).toContainEqual(['second', 'stylised']);
    picture.destroy();
  });

  it('lets go of the realistic rider’s files and their loaders when it is left', async () => {
    let released = 0;
    const loaders = (): RealisticLoaders => ({
      ...missing().loaders,
      dispose: () => {
        released += 1;
      },
    });
    const { canvas } = losableCanvas();
    const picture = createRiderPreview(canvas, 'realistic', loaders());
    await picture?.show(HOUSE);
    expect(released).toBe(0);
    picture?.destroy();
    await vi.waitFor(() => {
      expect(released).toBe(1);
    });
  });

  it('is not to be had without a context, and says so rather than throwing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const canvas = { ...blindCanvas(), getContext: () => null } as unknown as HTMLCanvasElement;
    expect(createRiderPreview(canvas, 'realistic')).toBeUndefined();
    vi.restoreAllMocks();
  });
});
