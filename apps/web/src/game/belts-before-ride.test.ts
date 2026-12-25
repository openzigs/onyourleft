// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The cars', the park dressing's and the traffic lights' belts are in a
 * view's scene on the frame `ThreeGameView.prepare` is handed, whatever that
 * frame carries — #4779. `prepare` builds a program for what is in the scene
 * when it runs, so a belt the view first builds on the frame that carries its
 * first piece has its program built inside that frame of the ride.
 *
 * The three `…BeltFor` functions have their own suites, which hold what each
 * answers. This file holds what the VIEW does with them: a condition put in
 * front of the call in `#updateParkedCars`, `#updateParkDressing` or
 * `#updateSignalPosts` is not seen by those.
 *
 * And what else a view hands its materials on every frame: the far air's ease
 * (#4643), the light a rider takes off the ground and which of the two
 * pictures their shadow is cast from (both #4877).
 *
 * ⚠️ **In the REQUIRED run, and so not on the whole loaded world.**
 * `realistic-textures.test.ts` §"#4779" asks the same of the committed world,
 * nightly. Here the rider and the cars are the committed files, through the
 * product's own `GLTFLoader`, because a view cannot be built without the one
 * and the belt under test is built from the other. Every other file is a
 * stand-in of the shape the load reads, answered from memory.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { metres } from '@onyourleft/domain';

import { programCountingCanvas } from './blind-webgl-testing';
import { farAirEase } from './far-air';
import { retainedFrame } from './frame-testing';
import { REALISTIC_LADDER } from './quality';
import { REALISTIC_DELIVERY_CAR, REALISTIC_RIDER, realisticUrl } from './realistic-assets';
import { northRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame } from './terrain';
import {
  airOf,
  compressedRealisticLoaders,
  drawnWorldOf,
  loadRealisticWorld,
  parkDressingMeshOf,
  parkedCarStatsOf,
  realisticRidersOfLoadedWorld,
  realisticSilhouetteOf,
  ScatterBelt,
  signalPostMeshOf,
  takesRiderShade,
  threeGameRenderer,
  type RealisticLoaders,
} from './three-renderer';
import { DAY_RIM, DUSK_RIM } from './rider-silhouette';
import { groundColourIn } from './world';

const PUBLIC = fileURLToPath(new URL('../../public', import.meta.url));
const ORIGIN = 'http://oyl.test';
/** The two models read from the committed files. */
const COMMITTED = [REALISTIC_RIDER, REALISTIC_DELIVERY_CAR].map((file) => realisticUrl(file));

const IDENTITY = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };

/** A texture as three binds one: no picture, and a transform that moves nothing. */
function texture(): unknown {
  return {
    matrix: { elements: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
    image: { width: 64, height: 64 },
    colorSpace: '',
    addEventListener: () => undefined,
    dispose: () => undefined,
  };
}

/** A sky of one radiance with a sun in it, as `realistic-second-ride.test.tsx` makes it. */
function sky(): unknown {
  const data = new Float32Array(16 * 8 * 4).fill(1);
  data[(1 * 16 + 5) * 4] = 50;
  return {
    image: { width: 16, height: 8, data },
    type: 'float',
    colorSpace: 'srgb-linear',
    addEventListener: () => undefined,
    dispose: () => undefined,
  };
}

/** A loaded scene of one mesh, a rock the renderer built: this file may not import three (`three-seam.test.ts`). */
function model(): unknown {
  const rock = new ScatterBelt(new Map()).meshesOf('rock')[0];
  if (rock === undefined) throw new Error('no rock primitive');
  const userData = {
    oyl_scan_height: 8,
    oyl_scan_width: 4,
    oyl_impostor_scale: 8,
    oyl_impostor_frames: 8,
  };
  const mesh = {
    isMesh: true,
    name: 'a stand-in',
    geometry: rock.geometry.clone(),
    material: {
      transparent: false,
      alphaTest: 0,
      alphaHash: false,
      map: texture(),
      normalMap: null,
      dispose: () => undefined,
    },
    matrixWorld: IDENTITY,
    userData: {},
  };
  return {
    userData,
    updateWorldMatrix: () => undefined,
    updateMatrixWorld: () => undefined,
    traverse: (visit: (node: unknown) => void) => {
      visit({ isMesh: false, userData });
      visit(mesh);
    },
  };
}

/** The product's loader for the two committed models, and memory for the rest. */
function loaders(): RealisticLoaders {
  vi.stubGlobal('fetch', (input: Request) =>
    Promise.resolve(
      new Response(new Uint8Array(readFileSync(PUBLIC + input.url.slice(ORIGIN.length)))),
    ),
  );
  // What three's `FileLoader` reports a download with, which Node lacks.
  vi.stubGlobal('ProgressEvent', Event);
  const committed = compressedRealisticLoaders({ has: () => false, get: () => null });
  return {
    model: (url) =>
      COMMITTED.includes(url)
        ? committed.model(`${ORIGIN}${url}`)
        : Promise.resolve(model() as never),
    texture: () => Promise.resolve(texture() as never),
    sky: () => Promise.resolve(sky() as never),
    dispose: committed.dispose,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a view holds the first-piece belts before the ride — #4779', () => {
  it('has the cars’, the park dressing’s and the traffic lights’ belts in the scene once prepared with none in view, and builds no program on the frame that carries the first of each', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');

    // Open farmland with no corridor: nothing of the three belts' on any frame.
    const route = northRoute(3_000, () => 10);
    const origin = corridorOrigin(route);
    const start = atStartLine(route);
    const bare = retainedFrame(
      sceneFrame({
        profile: route,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
      }),
    );
    expect(bare.parkedCars).toBeUndefined();
    expect(bare.movingCars ?? []).toEqual([]);
    expect(bare.parkDressing?.pieces ?? []).toEqual([]);
    expect(bare.signalPosts ?? []).toEqual([]);

    // The first of each, made up and stood beside the road ahead.
    const ahead = drawnRoadFrame(route, origin, 1_020);
    if (ahead === undefined) throw new Error('no road');
    const beside = (across: number): { x: number; y: number; z: number } => ({
      x: ahead.x + ahead.normalX * across,
      y: 10,
      z: ahead.z + ahead.normalZ * across,
    });
    const arrival: typeof bare = {
      ...bare,
      movingCars: [
        {
          kind: 'oncoming',
          ...beside(-2),
          heading: Math.PI,
          pitch: 0,
          look: 0,
          travelled: 0,
          speed: 8,
          curvature: 0,
        },
      ],
      parkDressing: {
        pieces: [
          {
            kind: 'headstone',
            ...beside(6),
            lift: 0,
            yaw: 0,
            width: 0.6,
            height: 0.9,
            depth: 0.2,
            colour: 0x8a8d90,
          },
        ],
        ground: undefined,
      },
      signalPosts: [{ ...beside(4.5), rotation: 0, along: 1_020 }],
    };

    const { canvas, programs } = programCountingCanvas();
    const view = threeGameRenderer.create(canvas, top);
    try {
      expect(drawnWorldOf(view)).toBe('realistic');
      // The product's order: prepared with the ride's first frame.
      await view.prepare(bare);
      expect(programs()).toBeGreaterThan(20);
      // Each belt is there, and hidden: `undefined` is a belt not built yet.
      expect(parkedCarStatsOf(view)).toMatchObject({ cars: 0, moving: 0 });
      expect(parkDressingMeshOf(view)?.visible).toBe(false);
      expect(signalPostMeshOf(view)?.visible).toBe(false);

      view.render(bare);
      const before = programs();
      view.render(arrival);
      // Non-vacuity: every one of the three drew its piece in that frame.
      expect(parkedCarStatsOf(view)).toMatchObject({ cars: 1, moving: 1 });
      expect(parkDressingMeshOf(view)).toMatchObject({ visible: true, count: 1 });
      expect(signalPostMeshOf(view)).toMatchObject({ visible: true, count: 1 });
      expect(programs() - before).toBe(0);
    } finally {
      view.destroy();
    }
  });
});

describe('a view writes the far air’s ease on every frame — #4643', () => {
  it('as the frame’s own fog has it, thin or thick', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10);
    const state = atStartLine(route);
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state }),
    );
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    try {
      const eased = [1, 3, 1].map((times) => {
        view.render({
          ...frame,
          world: { ...frame.world, fogDensity: frame.world.fogDensity * times },
        });
        const air = airOf(view);
        if (air === undefined) throw new Error('no air');
        expect(air.farAirEase).toBe(farAirEase(air.density));
        return air.farAirEase;
      });
      // Not vacuous: the thicker fog's is another number, and the first comes back.
      expect(eased[1]).toBeLessThan(eased[0] as number);
      expect(eased[2]).toBe(eased[0]);
    } finally {
      view.destroy();
    }
  });
});

describe('a view lights a rider with the ground it draws — #4877', () => {
  /** What the ground gives back at a rider, read through a rider's own program as three binds it. */
  function lightOffTheGround(): readonly (readonly number[])[] {
    const riders = realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    let taught: { onBeforeCompile(shader: unknown, renderer: unknown): void } | undefined;
    riders.group.traverse((node) => {
      const { material } = node as { material?: Parameters<typeof takesRiderShade>[0] };
      if (material !== undefined && takesRiderShade(material)) taught ??= material as never;
    });
    if (taught === undefined) throw new Error('no part of a rider takes the ground’s light');
    const chunks = (names: readonly string[]): string =>
      names.map((name) => `#include <${name}>`).join('\n');
    const shader = {
      vertexShader: chunks([
        'common',
        'fog_pars_vertex',
        'beginnormal_vertex',
        'begin_vertex',
        'project_vertex',
        'fog_vertex',
      ]),
      fragmentShader: chunks([
        'common',
        'fog_pars_fragment',
        'clipping_planes_fragment',
        'map_fragment',
        'roughnessmap_fragment',
        'lights_physical_fragment',
        'lights_fragment_maps',
        'lights_fragment_end',
        'fog_fragment',
      ]),
      uniforms: {} as Record<string, { value: { toArray(): number[] } } | undefined>,
    };
    taught.onBeforeCompile(shader, undefined);
    return ['oylBounceSun', 'oylBounceSky'].map((name) => {
      const uniform = shader.uniforms[name];
      if (uniform === undefined) throw new Error(`no ${name}`);
      return uniform.value.toArray();
    });
  }

  it('in the snow’s colour where the winter has whitened it, and in the bare ground’s where it has not', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10, { latitude: 61 });
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
    );
    const snowed = groundColourIn(frame.world, 1);
    // Not vacuous: a full winter here whitens this ground.
    expect(snowed).not.toBe(frame.world.groundColour);
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const lit = (winter: number, groundColour: number): readonly (readonly number[])[] => {
      view.setSeason({ holiday: undefined, nature: { autumn: 0, winter } });
      view.render({ ...frame, world: { ...frame.world, groundColour } });
      return lightOffTheGround();
    };
    try {
      const bare = lit(0, frame.world.groundColour);
      const winter = lit(1, frame.world.groundColour);
      // The sun's light off it and the sky's, each what a ground of the snow's own colour gives.
      expect(winter).toEqual(lit(0, snowed));
      for (const light of [0, 1]) {
        for (const channel of [0, 1, 2]) {
          expect(winter[light]?.[channel]).toBeGreaterThan(bare[light]?.[channel] as number);
        }
      }
      // And the thaw gives it back.
      expect(lit(0, frame.world.groundColour)).toEqual(bare);
    } finally {
      view.destroy();
    }
  });
});

describe('a view casts dusk’s firm shadow at dusk and no other time — #4877', () => {
  it('under an open sky at dusk, and the day’s by day, in cloud and in rain', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10);
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
    );
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const cast = (weather: NonNullable<typeof frame.weather> | undefined): unknown => {
      view.render({ ...frame, weather });
      return realisticSilhouetteOf(view)?.rim;
    };
    try {
      expect(cast(undefined)).toBe(DAY_RIM);
      expect(cast({ rain: false, dusk: true })).toBe(DUSK_RIM);
      expect(cast({ rain: true, dusk: true })).toBe(DAY_RIM);
      expect(cast({ rain: false, dusk: true })).toBe(DUSK_RIM);
      expect(cast({ rain: false, dusk: false, overcast: true })).toBe(DAY_RIM);
      expect(cast({ rain: false, dusk: false })).toBe(DAY_RIM);
    } finally {
      view.destroy();
    }
  });
});
