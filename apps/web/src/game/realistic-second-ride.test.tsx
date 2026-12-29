// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A second realistic ride in one visit — #475's review.
 *
 * `three-renderer.ts` keeps the realistic world in MODULE state that outlives
 * a view, and `loadRealisticWorld` replaces a loaded world and releases the old
 * one. So a second ride that asked the raw loader again fetched and decoded the
 * whole set a second time, held two copies while it did, released the textures
 * a live view was already drawing — and, offline, fell back to the stylised
 * world and told the rider the realistic one was not kept, while it sat in
 * memory. `loadRealisticWorldOnce` is what a ride asks through, and this file
 * holds it to one load per visit: through the real `GameView`, riding twice in
 * one mount, and at the function itself for the in-flight and failure cases.
 *
 * ⚠️ **Every case imports a FRESH `three-renderer`** (`vi.resetModules`): the
 * state under test is module state, and a case that inherited a world loaded
 * by the case before it would pass for that reason alone.
 *
 * ⚠️ **No `three` is imported here**, for `three-seam.test.ts`: the geometry a
 * fixture needs is taken off a belt the renderer builds, the same posture
 * `realistic-renderer.test.ts` takes.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

import type { BicyclePaint } from '@onyourleft/store';

import { mount, queryAll, settle, settledWhen, type Mounted } from '../testing/mount';

import { committedBicycleScene } from './aero-bike-testing';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer } from './port';
import { REALISTIC_LADDER, type QualitySettings } from './quality';
import { REALISTIC_BICYCLE, REALISTIC_SKY, realisticUrl } from './realistic-assets';
import { halfToFloat, photographSkyline, type SkyPixels } from './realistic-light';
import type * as Renderer from './three-renderer';
import { REALISTIC_WORLD_STORAGE_KEY } from './world-preference';
import { endRideAnswer } from './end-ride-testing';

type RendererModule = typeof Renderer;

/** A fresh copy of the renderer module, holding no realistic world. */
async function freshRenderer(): Promise<RendererModule> {
  vi.resetModules();
  const renderer = await import('./three-renderer');
  bicycle ??= await committedBicycleScene(renderer);
  return renderer;
}

/** The road bike's own file (#5037): a load refuses one with a part missing, so no box stands in for it. */
let bicycle: Awaited<ReturnType<typeof committedBicycleScene>> | undefined;

const IDENTITY = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };

/**
 * Loaders that answer from memory, count what they were asked for, and record
 * every file released. `offline` refuses everything, as a lost network does.
 * With `hold`, every answer waits in `held` until the test lets it go, as a
 * file still downloading does; `aborted` counts the loaders' `abort` (#4375).
 */
function loadersFor(renderer: RendererModule): Renderer.RealisticLoaders & {
  asked: string[];
  released: number;
  joined: number;
  offline: boolean;
  hold: boolean;
  held: (() => void)[];
  aborted: number;
} {
  const state = {
    asked: [] as string[],
    released: 0,
    joined: 0,
    offline: false,
    hold: false,
    held: [] as (() => void)[],
    aborted: 0,
  };
  const geometry = (): unknown => {
    const mesh = new renderer.ScatterBelt(new Map()).meshesOf('rock')[0];
    if (mesh === undefined) throw new Error('no rock primitive');
    const one = mesh.geometry.clone();
    const dispose = one.dispose.bind(one);
    one.dispose = () => {
      state.released += 1;
      dispose();
    };
    return one;
  };
  const texture = (url: string): unknown => ({
    image: { width: 64, height: 64 },
    dispose: () => {
      // #5002: a tree's strip is a layer of its kind's texture, and is let go
      // of as soon as it has been put there: `joined`, and not the world's.
      if (/-impostor(-normals)?\.ktx2$/.test(url)) state.joined += 1;
      else state.released += 1;
    },
  });
  const extras = {
    oyl_scan_height: 8,
    oyl_scan_width: 4,
    oyl_impostor_scale: 8,
    oyl_impostor_frames: 8,
  };
  const scene = (): unknown => {
    const mesh = {
      isMesh: true,
      geometry: geometry(),
      material: {
        transparent: false,
        alphaTest: 0,
        alphaHash: false,
        map: { image: { width: 512, height: 512 }, dispose: () => undefined },
        normalMap: null,
        dispose: () => undefined,
      },
      matrixWorld: IDENTITY,
      userData: {},
    };
    return {
      userData: extras,
      updateWorldMatrix: () => undefined,
      traverse: (visit: (node: unknown) => void) => {
        visit({ isMesh: false, userData: extras });
        visit(mesh);
      },
    };
  };
  const sky = (): unknown => {
    const data = new Float32Array(16 * 8 * 4).fill(1);
    data[(1 * 16 + 5) * 4] = 50;
    return {
      image: { width: 16, height: 8, data },
      type: 'float',
      dispose: () => {
        state.released += 1;
      },
    };
  };
  const answer = <T,>(url: string, make: () => T): Promise<T> => {
    state.asked.push(url);
    if (state.hold) {
      return new Promise<T>((resolve, reject) => {
        state.held.push(() => {
          if (state.offline) reject(new Error(`${url}: Failed to fetch`));
          else resolve(make());
        });
      });
    }
    return state.offline
      ? Promise.reject(new Error(`${url}: Failed to fetch`))
      : Promise.resolve(make());
  };
  return Object.assign(state, {
    sky: (url: string) => answer(url, sky) as never,
    texture: (url: string) => answer(url, () => texture(url)) as never,
    model: (url: string) =>
      answer(url, () => (url === realisticUrl(REALISTIC_BICYCLE) ? bicycle : scene())) as never,
    abort: () => {
      state.aborted += 1;
    },
  });
}

/** How many times the sky — one file per load — was asked for. */
function loadsOf(loaders: { readonly asked: readonly string[] }): number {
  return loaders.asked.filter((url) => url === realisticUrl(REALISTIC_SKY)).length;
}

describe('the realistic world is loaded once per visit — #475’s review', () => {
  it('answers a loaded world at once, and releases nothing of it', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    await expect(renderer.loadRealisticWorldOnce(loaders)).resolves.toEqual({ loaded: true });
    const asked = loaders.asked.length;
    await expect(renderer.loadRealisticWorldOnce(loaders)).resolves.toEqual({ loaded: true });
    expect(loaders.asked.length).toBe(asked);
    expect(loaders.released).toBe(0);
    // Each tree's strip and its normals, once: joined, not held twice.
    expect(loaders.joined).toBe(
      loaders.asked.filter((url) => /-impostor(-normals)?\.ktx2$/.test(url)).length,
    );
    expect(loaders.joined).toBeGreaterThan(0);
    expect(renderer.realisticWorldLoaded()).toBe(true);
  });

  it('joins a load already in flight rather than starting a second', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    const [first, second] = await Promise.all([
      renderer.loadRealisticWorldOnce(loaders),
      renderer.loadRealisticWorldOnce(loaders),
    ]);
    expect(first).toEqual({ loaded: true });
    expect(second).toEqual({ loaded: true });
    expect(loadsOf(loaders)).toBe(1);
    expect(loaders.released).toBe(0);
  });

  it('tries again after a load that failed, because a failure left nothing loaded', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    loaders.offline = true;
    await expect(renderer.loadRealisticWorldOnce(loaders)).resolves.toMatchObject({
      loaded: false,
    });
    loaders.offline = false;
    await expect(renderer.loadRealisticWorldOnce(loaders)).resolves.toEqual({ loaded: true });
    expect(loadsOf(loaders)).toBe(2);
  });

  it('is what the renderer the app ships asks through', async () => {
    const renderer = await freshRenderer();
    await renderer.loadRealisticWorldOnce(loadersFor(renderer));
    // The shipped port's own loaders would reach for the network, which this
    // environment does not have: answered without them, or not at all.
    await expect(renderer.threeGameRenderer.loadRealisticWorld()).resolves.toEqual({
      loaded: true,
    });
  }, 2_000);
});

/** Lets every held answer go, as the files still downloading arrive (or fail, `offline`). */
async function letGo(loaders: { held: (() => void)[] }): Promise<void> {
  const now = loaders.held.splice(0);
  for (const each of now) each();
  // The load's own awaits, after its last file has settled.
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('a load nobody waits on any longer is aborted — #4375', () => {
  it('aborts the load when its only ride leaves, and swaps in nothing of what then arrives', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    loaders.hold = true;
    const leave = new AbortController();
    const outcome = renderer.loadRealisticWorldOnce(loaders, leave.signal);
    expect(loadsOf(loaders)).toBe(1);
    expect(loaders.aborted).toBe(0);
    leave.abort();
    expect(loaders.aborted).toBe(1);
    // Every file had arrived before the abort reached it: the load settles
    // whole, and still nothing is swapped in, and all of it is let go.
    const asked = loaders.asked.length;
    await letGo(loaders);
    await expect(outcome).resolves.toMatchObject({ loaded: false });
    expect(renderer.realisticWorldLoaded()).toBe(false);
    expect(loaders.asked.length).toBe(asked);
    expect(loaders.released).toBeGreaterThan(0);
  });

  it('does not abort a load another ride still waits on', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    loaders.hold = true;
    const first = new AbortController();
    const left = renderer.loadRealisticWorldOnce(loaders, first.signal);
    const stays = renderer.loadRealisticWorldOnce(loaders, new AbortController().signal);
    first.abort();
    expect(loaders.aborted).toBe(0);
    await letGo(loaders);
    await expect(stays).resolves.toEqual({ loaded: true });
    await expect(left).resolves.toEqual({ loaded: true });
    expect(loadsOf(loaders)).toBe(1);
    expect(loaders.released).toBe(0);
    expect(renderer.realisticWorldLoaded()).toBe(true);
  });

  it('never aborts for a caller that hands no signal', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    loaders.hold = true;
    const leave = new AbortController();
    const kept = renderer.loadRealisticWorldOnce(loaders);
    void renderer.loadRealisticWorldOnce(loaders, leave.signal);
    leave.abort();
    expect(loaders.aborted).toBe(0);
    await letGo(loaders);
    await expect(kept).resolves.toEqual({ loaded: true });
  });

  it('gives a ride that asks while an aborted load settles a fresh load, not D-7’s notice', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    loaders.hold = true;
    const leave = new AbortController();
    void renderer.loadRealisticWorldOnce(loaders, leave.signal);
    leave.abort();
    // The next ride asks before the aborted requests have come back.
    const next = renderer.loadRealisticWorldOnce(loaders, new AbortController().signal);
    // ⚠️ Not joined to the aborted requests, which fail as an abort fails:
    // the fresh load waits for them to settle, and asks again after.
    expect(loadsOf(loaders)).toBe(1);
    loaders.offline = true;
    await letGo(loaders);
    loaders.offline = false;
    expect(loadsOf(loaders)).toBe(2);
    await letGo(loaders);
    await expect(next).resolves.toEqual({ loaded: true });
    expect(renderer.realisticWorldLoaded()).toBe(true);
  });

  it('asks for nothing when the fresh load’s only ride left before the aborted one settled', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    loaders.hold = true;
    const first = new AbortController();
    void renderer.loadRealisticWorldOnce(loaders, first.signal);
    first.abort();
    // B asks while A settles, and leaves before A has: its load is already
    // aborted when it comes to start.
    const second = new AbortController();
    const outcome = renderer.loadRealisticWorldOnce(loaders, second.signal);
    second.abort();
    await letGo(loaders);
    await letGo(loaders);
    await expect(outcome).resolves.toMatchObject({ loaded: false });
    expect(loadsOf(loaders)).toBe(1);
    expect(renderer.realisticWorldLoaded()).toBe(false);
  });

  it('joins the fresh load, not a third, when a ride asks after an aborted load settles', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    loaders.hold = true;
    const first = new AbortController();
    void renderer.loadRealisticWorldOnce(loaders, first.signal);
    first.abort();
    const second = renderer.loadRealisticWorldOnce(loaders, new AbortController().signal);
    // A settles; B has started and is in flight.
    await letGo(loaders);
    // #4709: a load's own work after its files is put down between tasks, so
    // A may settle some tasks after its last file.
    await settledWhen(() => loadsOf(loaders) === 2, 'the fresh load starting');
    expect(loadsOf(loaders)).toBe(2);
    const third = renderer.loadRealisticWorldOnce(loaders, new AbortController().signal);
    expect(loadsOf(loaders)).toBe(2);
    await letGo(loaders);
    await expect(second).resolves.toEqual({ loaded: true });
    await expect(third).resolves.toEqual({ loaded: true });
    expect(loadsOf(loaders)).toBe(2);
  });

  it('lets go of a ride’s signal once the load it waits on has settled', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    loaders.hold = true;
    const leave = new AbortController();
    const added = vi.spyOn(leave.signal, 'addEventListener');
    const removed = vi.spyOn(leave.signal, 'removeEventListener');
    const outcome = renderer.loadRealisticWorldOnce(loaders, leave.signal);
    const listener = added.mock.calls.find(([type]) => type === 'abort')?.[1];
    expect(listener).toBeDefined();
    expect(removed).not.toHaveBeenCalled();
    await letGo(loaders);
    await expect(outcome).resolves.toEqual({ loaded: true });
    expect(removed).toHaveBeenCalledWith('abort', listener);
    // Leaving after the load settled aborts nothing.
    leave.abort();
    expect(loaders.aborted).toBe(0);
    expect(renderer.realisticWorldLoaded()).toBe(true);
  });

  it('starts nothing for a ride that left before it asked', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    const leave = new AbortController();
    leave.abort();
    await expect(renderer.loadRealisticWorldOnce(loaders, leave.signal)).resolves.toMatchObject({
      loaded: false,
    });
    expect(loaders.asked).toEqual([]);
    // And a ride after it loads as any first ride does.
    await expect(renderer.loadRealisticWorldOnce(loaders)).resolves.toEqual({ loaded: true });
  });
});

function flatRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 100; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return { id: 'route-flat', name: 'Flat', profile: routeProfile(points), attempts: 0 };
}

const PORT: GamePort = {
  listRoutes: () => Promise.resolve([flatRoute()]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(200), live: true, paired: true },
    cadence: { value: 88, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

describe('two realistic rides in one mount — #475’s review', () => {
  let pending: FrameRequestCallback[] = [];
  let mounted: Mounted | undefined;
  let clock = 0;

  beforeEach(() => {
    pending = [];
    clock = 0;
    localStorage.clear();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      pending.push(callback);
      return pending.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });

  afterEach(() => {
    mounted?.unmount();
    mounted = undefined;
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  const button = (label: (text: string) => boolean): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find((each) =>
      label(each.textContent ?? ''),
    );

  async function press(target: HTMLButtonElement | undefined): Promise<void> {
    expect(target).toBeDefined();
    await act(async () => {
      target?.click();
      await Promise.resolve();
    });
    await settle();
  }

  /** Starts a ride from the picker and runs its first frame, which builds the view. */
  async function ride(): Promise<void> {
    await press(button((text) => text.startsWith('Ride ')));
    // #4709: the load's own work after its files is put down between tasks.
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    await act(async () => {
      pending.shift()?.(clock);
      await Promise.resolve();
    });
    await settle();
  }

  it('loads the world for the first ride, and draws the second in it with no second load — even offline', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    const three = await freshRenderer();
    const loaders = loadersFor(three);
    /** Every rung each view was built with or told about, one list per ride. */
    const told: QualitySettings[][] = [];
    const renderer: GameRenderer = {
      create: (_canvas, settings) => {
        const mine = [settings];
        told.push(mine);
        return {
          hasContext: true,
          prepare: () => Promise.resolve(),
          render: () => undefined,
          setQuality: (next) => {
            mine.push(next);
          },
          setRiderKit: () => undefined,
          setSeason: () => undefined,
          resize: () => undefined,
          destroy: () => undefined,
        };
      },
      // The real once-per-visit load, over files from memory: the question is
      // what a second ride does to the module state the first one filled.
      loadRealisticWorld: () => three.loadRealisticWorldOnce(loaders),
    };
    mounted = await mount(
      <GameView port={PORT} renderer={() => Promise.resolve(renderer)} now={() => clock} />,
    );
    await settle();

    await ride();
    expect(loadsOf(loaders)).toBe(1);
    expect(told[0]?.at(-1)).toEqual(REALISTIC_LADDER[0]);
    await press(button((text) => text === 'End ride'));
    await press(endRideAnswer(document, 'End ride'));

    // The network is gone. The world is still in memory, and the rider was
    // told it would be used — so the second ride must not go looking for it.
    loaders.offline = true;
    await ride();
    expect(told.length).toBe(2);
    expect(loadsOf(loaders)).toBe(1);
    expect(loaders.released).toBe(0);
    expect(told[1]?.at(-1)).toEqual(REALISTIC_LADDER[0]);
    expect(mounted.container.textContent).not.toContain('not kept on this device');
  });
});

describe('the bicycle’s paint, ride by ride — #5046', () => {
  /** The paint files asked for, by their letter and what they hold, since `from`. */
  const paints = (loaders: { readonly asked: readonly string[] }, from = 0): readonly string[] =>
    loaders.asked
      .slice(from)
      .flatMap((url) => /aero_bike_paint_([a-c]_\w+?)_1024/.exec(url)?.[1] ?? [])
      .sort();

  it('fetches the chosen paint alone with the world, and only the maps that differ for a later ride', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    const ride = async (paint: BicyclePaint | undefined): Promise<readonly string[]> => {
      const from = loaders.asked.length;
      await expect(renderer.loadRealisticWorldPainted(paint, undefined, loaders)).resolves.toEqual({
        loaded: true,
      });
      return paints(loaders, from);
    };
    expect(await ride('white-green')).toEqual(['a_orm', 'c_color']);
    expect(await ride('white-green')).toEqual([]);
    expect(await ride('black-green')).toEqual(['b_color', 'b_orm']);
    // A rider whose row is erased is back in green and white.
    expect(await ride(undefined)).toEqual(['a_color', 'a_orm']);
    // The two gloss paints share a surface, which is not fetched again.
    expect(await ride('white-green')).toEqual(['c_color']);
    expect(loadsOf(loaders)).toBe(1);
    // Two maps let go of, then two, then one, and nothing else of the world.
    expect(loaders.released).toBe(5);
  });

  it('is handed on by the renderer the ride is given', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    await renderer.loadRealisticWorldPainted('black-green', undefined, loaders);
    // Already black, so the product's own loaders are asked for nothing.
    await expect(
      renderer.threeGameRenderer.loadRealisticWorld(undefined, 'black-green'),
    ).resolves.toEqual({ loaded: true });
    const from = loaders.asked.length;
    // What the last ride asked for is what a world loaded again is painted in.
    await renderer.loadRealisticWorld(loaders);
    expect(paints(loaders, from)).toEqual(['b_color', 'b_orm']);
  });

  it('is the paint of the ride that joined a load begun in another — and not of the one that left', async () => {
    const renderer = await freshRenderer();
    const loaders = loadersFor(renderer);
    loaders.hold = true;
    const first = renderer.loadRealisticWorldPainted('green-white', undefined, loaders);
    const second = renderer.loadRealisticWorldPainted('black-green', undefined, loaders);
    await letGo(loaders);
    await settledWhen(() => loaders.held.length > 0, 'the second ride’s paint being asked for');
    await letGo(loaders);
    await expect(first).resolves.toEqual({ loaded: true });
    await expect(second).resolves.toEqual({ loaded: true });
    expect(loadsOf(loaders)).toBe(1);
    expect(paints(loaders)).toEqual(['a_color', 'a_orm', 'b_color', 'b_orm']);
    // Already black: nothing is asked for.
    loaders.hold = false;
    await renderer.loadRealisticWorldPainted('black-green', undefined, loaders);
    expect(paints(loaders)).toHaveLength(4);
  });
});

describe('the loaded sky is the photograph with its own trees cut out, in every weather — #4710', () => {
  const WIDTH = 720;
  const HEIGHT = 360;
  /**
   * The two texel types a sky is loaded in, by three's own numbers (only
   * `three-renderer.ts` may import three): half floats, which `HDRLoader`
   * hands, and floats. A clear sky of 1 and leaves a sixteenth of it, in each.
   */
  const KINDS = {
    half: { type: 1016, sky: 0x3c00, leaves: 0x2c00, read: halfToFloat },
    float: { type: 1015, sky: 1, leaves: 1 / 16, read: (value: number) => value },
  } as const;
  type Kind = keyof typeof KINDS;
  /** The row whose centre is `degrees` up, in a picture half a degree a texel. */
  const rowAt = (degrees: number): number => Math.round((90 - degrees) * 2 - 0.5);

  /** A clear sky over a field, and one tree to 8.25° in columns 100 to 110. */
  function photograph(kind: Kind): {
    image: { width: number; height: number; data: Uint16Array | Float32Array };
    type: number;
    dispose: () => void;
  } {
    const { type, sky, leaves } = KINDS[kind];
    const length = WIDTH * HEIGHT * 4;
    const data = (kind === 'half' ? new Uint16Array(length) : new Float32Array(length)).fill(sky);
    for (let row = rowAt(8.25); row < HEIGHT; row += 1) {
      for (let column = 0; column < WIDTH; column += 1) {
        const tree = column >= 100 && column <= 110;
        if (!tree && row <= rowAt(3.25)) continue;
        data.fill(leaves, (row * WIDTH + column) * 4, (row * WIDTH + column) * 4 + 3);
      }
    }
    return { image: { width: WIDTH, height: HEIGHT, data }, type, dispose: () => undefined };
  }

  const landOver = (kind: Kind, texture: { image: unknown }): number => {
    const { width, height, data } = texture.image as {
      width: number;
      height: number;
      data: ArrayLike<number>;
    };
    const pixels: SkyPixels = {
      width,
      height,
      channel: (index) => KINDS[kind].read(data[index] ?? 0),
    };
    return photographSkyline(pixels).filter((top) => top >= 0).length;
  };

  it.each(['half', 'float'] as const)(
    'cuts a sky of %s texels before anything reads it, and grades each weather from the cut sky',
    async (kind) => {
      const renderer = await freshRenderer();
      const handed = photograph(kind);
      // Every other file from memory, as the rest of this file loads them.
      const loaders: Renderer.RealisticLoaders = {
        ...loadersFor(renderer),
        sky: () => Promise.resolve(handed) as never,
      };
      // Non-vacuity: the photograph has a tree over the skyline, eleven columns of it.
      expect(landOver(kind, photograph(kind))).toBe(11);

      await expect(renderer.loadRealisticWorldOnce(loaders)).resolves.toEqual({ loaded: true });
      const sky = renderer.realisticSkyOfLoadedWorld();
      if (sky === undefined) throw new Error('no world was loaded');
      // The texture a view draws and prefilters is the one handed, cut in place.
      expect(sky.texture).toBe(handed);
      expect(landOver(kind, sky.texture)).toBe(0);
      // Written as the texels it is read as: where the tree stood is the sky
      // of its own row, far from it.
      const texel = (column: number): readonly number[] => {
        const at = (rowAt(6.25) * WIDTH + column) * 4;
        return Array.from(handed.image.data.subarray(at, at + 3)).map(KINDS[kind].read);
      };
      expect(texel(105)).toEqual(texel(650));
      // A clear sky of 1 is 1 again but for the sun put back in it (#4976).
      expect(texel(105)[0]).toBeGreaterThan(0.8);
      expect(texel(105)[0]).toBeLessThan(1);
      // Cut BEFORE the bands were read: the far end converges on a sky with no tree in it.
      for (const channel of sky.skyline) expect(channel).toBeCloseTo(texel(650)[0] as number, 5);
      for (const direction of sky.directions) {
        for (const channel of direction) expect(channel).toBeCloseTo(texel(650)[0] as number, 5);
      }

      // Every weather's sky is graded from the cut one. The control is the same
      // grade of the photograph as it came, which keeps its tree.
      // Its texels above the horizon are what a weather reads (#4976).
      const uncut = {
        ...sky,
        texture: photograph(kind),
        photograph: photograph(kind).image.data,
      } as unknown as Renderer.RealisticSky;
      for (const weather of [
        { dusk: true, rain: false },
        { dusk: false, rain: true },
        { dusk: false, rain: false, overcast: true },
        { dusk: true, rain: true },
      ]) {
        expect(
          landOver(kind, renderer.weatheredSkyOf(sky, weather).texture),
          JSON.stringify(weather),
        ).toBe(0);
        expect(
          landOver(kind, renderer.weatheredSkyOf(uncut, weather).texture),
          JSON.stringify(weather),
        ).toBe(11);
      }
      renderer.releaseWeatheredSkies(uncut);
    },
  );
});

describe('a loaded clear sky is clear all the way round, and each weather keeps the photograph’s clouds — #4976', () => {
  const WIDTH = 256;
  const HEIGHT = 128;
  /** The texel types a sky is loaded in, by three's own numbers, as the describe above has them. */
  const KINDS = {
    half: { type: 1016, sky: 0x3c00, storm: 0x3400, sun: 0x5400, read: halfToFloat },
    float: { type: 1015, sky: 1, storm: 1 / 4, sun: 64, read: (value: number) => value },
  } as const;
  type Kind = keyof typeof KINDS;

  /** A sky of 1 from the picture's column 213 round to 60, a storm of a quarter the rest of the way, and a sun in it. */
  function stormy(kind: Kind): {
    image: { width: number; height: number; data: Uint16Array | Float32Array };
    type: number;
    dispose: () => void;
  } {
    const { type, sky, storm, sun } = KINDS[kind];
    const length = WIDTH * HEIGHT * 4;
    const data = kind === 'half' ? new Uint16Array(length) : new Float32Array(length);
    for (let at = 0; at < WIDTH * HEIGHT; at += 1) {
      const column = at % WIDTH;
      data.fill(column >= 213 || column < 60 ? sky : storm, at * 4, at * 4 + 4);
    }
    const sunAt = (28 * WIDTH + 154) * 4;
    data.fill(sun, sunAt, sunAt + 3);
    return { image: { width: WIDTH, height: HEIGHT, data }, type, dispose: () => undefined };
  }

  /** The darkest of a sky's sixteen directions over the brightest. @see skyHorizonTable */
  const darkest = ({ directions }: Renderer.RealisticSky): number => {
    const greens = directions.map(([, green]) => green);
    return Math.min(...greens) / Math.max(...greens);
  };
  const texelsOf = (sky: Renderer.RealisticSky): number[] =>
    Array.from((sky.texture.image as unknown as { data: ArrayLike<number> }).data);

  it.each(['half', 'float'] as const)('in a sky of %s texels', async (kind) => {
    const renderer = await freshRenderer();
    const handed = stormy(kind);
    await expect(
      renderer.loadRealisticWorldOnce({
        ...loadersFor(renderer),
        sky: () => Promise.resolve(handed) as never,
      }),
    ).resolves.toEqual({ loaded: true });
    const sky = renderer.realisticSkyOfLoadedWorld();
    if (sky === undefined) throw new Error('no world was loaded');

    // The texture a view draws and prefilters is the one handed, painted in place.
    expect(sky.texture).toBe(handed);
    const texel = (row: number, column: number): number =>
      KINDS[kind].read(handed.image.data[(row * WIDTH + column) * 4 + 1] ?? Number.NaN);
    for (const row of [50, 57, 63]) {
      const across = Array.from({ length: WIDTH }, (_, column) => texel(row, column));
      expect(Math.min(...across) / Math.max(...across), `row ${String(row)}`).toBeGreaterThan(0.85);
    }
    // Under the horizon it is the photograph's.
    expect(texel(64, 154)).toBe(1 / 4);
    // Painted BEFORE the bands were read, so the haze is clear on every side too.
    expect(darkest(sky)).toBeGreaterThan(0.95);
    expect(sky.sunU).toBe(154.5 / WIDTH);

    // Every weather is the photograph's, texel for texel: the same grade of a
    // sky nothing was painted over.
    const asPhotographed = {
      ...sky,
      texture: stormy(kind),
      photograph: [],
    } as unknown as Renderer.RealisticSky;
    for (const weather of [
      { dusk: true, rain: false },
      { dusk: false, rain: true },
      { dusk: false, rain: false, overcast: true },
      { dusk: true, rain: true },
    ]) {
      const name = JSON.stringify(weather);
      const weathered = renderer.weatheredSkyOf(sky, weather);
      expect(texelsOf(weathered), name).toEqual(
        texelsOf(renderer.weatheredSkyOf(asPhotographed, weather)),
      );
      expect(weathered.upward, name).toBe(sky.upward);
      // Its storm is still there.
      expect(darkest(weathered), name).toBeLessThan(0.5);
    }
    renderer.releaseWeatheredSkies(asPhotographed);
  });
});
