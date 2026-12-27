// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4937's wiring: a film shot, left on the page as the capture tool leaves one
 * (`tools/capture/render-film.ts`), and ridden through the real `GameView` on
 * the capture's own clock, as `capture-wiring.test.tsx` rides a capture. Read
 * back from the frames the view was handed and from what the page published:
 * the two ends the tool has hold of.
 *
 * ⚠️ The route is synthetic: a straight line north from 0° 0°.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  kilograms,
  routeProfile,
  type RoutePoint,
} from '@onyourleft/domain';

import { installCaptureClock, type CaptureClockControl } from '../../tools/capture/capture-clock';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';

import { cameraRig } from './camera';
import {
  CAPTURE_SHOT_KEY,
  FILM_STANDS_SECONDS,
  type CaptureFilmTarget,
  type FilmShot,
} from './capture-film';
import { CAPTURE_MODE, type CaptureTarget } from './capture-scene';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer, SceneFrame } from './port';
import { NO_SENSORS } from './sensors';

/** Three kilometres north from 0° 0°, climbing 1 %. */
function straightRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 300; index += 1) {
    points.push({
      position: geographicPosition(degreesLatitude((index * 10) / 111_320), degreesLongitude(0)),
      elevation: altitudeMetres(index * 0.1),
    });
  }
  return { id: 'route-own', name: 'Capture loop', profile: routeProfile(points), attempts: 0 };
}

const ROUTE = straightRoute();
const RIDER_KG = 72;
const FPS = 30;
const STEP_MS = 1000 / FPS;

/** When {@link SHOT} opens: its camera stands ready from the ride's first second. */
const OPENS_MS = (FILM_STANDS_SECONDS + 1) * 1000;

/** A camera three metres to the rider's right, looking back a long way. */
const SHOT: FilmShot = {
  from: OPENS_MS / 1000,
  seconds: 1,
  keys: [
    {
      share: 0,
      eye: { from: 'rider', along: 0, across: 3, up: 1.2 },
      target: { from: 'rider', along: 0, across: 0, up: 1 },
    },
  ],
  ease: 'linear',
  millimetres: 35,
  aperture: 2,
  behindMetres: 200,
};

const page = globalThis as CaptureFilmTarget & CaptureTarget;

function gamePort(): GamePort {
  return {
    listRoutes: () => Promise.resolve([ROUTE]),
    loadGhost: () => Promise.resolve(undefined),
    // What a rider with nothing paired reads: capture mode must replace it.
    readSensors: () => NO_SENSORS,
  };
}

/** Every frame the view was asked to draw. */
const drawn: SceneFrame[] = [];
/** What the view hands over as its finished film frame. */
const NEGATIVE = new Uint8Array(6);

function renderer(): GameRenderer {
  return {
    loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: (frame) => {
        drawn.push(frame);
      },
      filmCut: 2,
      negative: () => NEGATIVE,
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

/**
 * A stand-in for the window: its own animation frames, which nothing runs
 * until the clock holds them, a base clock standing at nought, and the test
 * runner's own timers, so `settle` still turns the event loop. The game's
 * `requestAnimationFrame` is the stand-in's, and its `now` the stand-in's
 * `performance.now`, both as the capture clock replaced them.
 */
function stage(): { readonly clock: CaptureClockControl; readonly now: () => number } {
  let nextFrame = 0;
  const target = {
    performance: { now: () => 0 },
    Date,
    requestAnimationFrame: (): number => {
      nextFrame += 1;
      return nextFrame;
    },
    cancelAnimationFrame: () => undefined,
    setTimeout: (handler: unknown, timeout?: number) =>
      setTimeout(handler as () => void, timeout) as unknown as number,
    clearTimeout: (handle?: number) => {
      clearTimeout(handle);
    },
    setInterval: (handler: unknown, timeout?: number) =>
      setInterval(handler as () => void, timeout) as unknown as number,
    clearInterval: (handle?: number) => {
      clearInterval(handle);
    },
  };
  const clock = installCaptureClock(target);
  vi.stubGlobal('requestAnimationFrame', target.requestAnimationFrame);
  vi.stubGlobal('cancelAnimationFrame', target.cancelAnimationFrame);
  return { clock, now: () => target.performance.now() };
}

/** What the game published for the capture tool on its last drawn frame. */
function published(): CaptureTarget['__oylCapture'] {
  return (globalThis as CaptureTarget).__oylCapture;
}

let mounted: Mounted | undefined;
let on: ReturnType<typeof stage>;

beforeEach(() => {
  on = stage();
  // The capture tool's build (`vite build --mode capture`): the only one that reads the switch.
  vi.stubEnv('MODE', CAPTURE_MODE);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  globalThis.location.hash = '';
  drawn.length = 0;
  delete page.__oylCapture;
  delete page[CAPTURE_SHOT_KEY];
  delete page.__oylCaptureExposure;
  delete page.__oylCaptureNegative;
});

function buttonStarting(words: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find((button) =>
    (button.textContent ?? '').startsWith(words),
  );
}

/**
 * Open the game at `hash` with the clock running, hold it, press Ride, and
 * run frames at the instant of the press until one drew the world — what
 * `render-capture.ts` does before its first counted frame.
 */
async function startCapture(hash: string, drawing: GameRenderer = renderer()): Promise<void> {
  globalThis.location.hash = hash;
  mounted = await mount(
    <GameView
      port={gamePort()}
      renderer={() => Promise.resolve(drawing)}
      now={on.now}
      riderMass={kilograms(RIDER_KG)}
    />,
  );
  await settle();
  on.clock.hold();
  await act(async () => {
    buttonStarting('Ride ')?.click();
    await Promise.resolve();
  });
  await settle();
  for (let tries = 0; tries < 20 && (published()?.drawn ?? 0) === 0; tries += 1) {
    await act(async () => {
      on.clock.frame();
      await Promise.resolve();
    });
    await settle();
  }
}

/** Move the clock on to `ms` after the press, as the film tool does. */
async function stepTo(ms: number): Promise<SceneFrame> {
  await act(async () => {
    on.clock.stepTo(ms);
    await Promise.resolve();
  });
  await settle();
  return drawn.at(-1) as SceneFrame;
}

/** How much road is built behind the rider, metres. */
const behind = (frame: SceneFrame): number =>
  (published()?.distance ?? Number.NaN) - (frame.corridor.centre[0]?.along ?? Number.NaN);

describe('a ride filmed by a camera of its own — #4937', () => {
  it('is the ride’s own picture until the camera stands ready, then the shot’s, through its lens', async () => {
    page[CAPTURE_SHOT_KEY] = SHOT;
    await startCapture('#/game?capture=route-hud');
    const before = await stepTo(1_000 - STEP_MS);
    expect(before.film).toBeUndefined();
    expect(published()?.film).toBeUndefined();
    // #4971: ready, and so drawn from there, but no draw of a film frame yet.
    const ready = await stepTo(1_000);
    expect(ready.film).toBeDefined();
    expect(ready.film?.exposure).toBeUndefined();

    page.__oylCaptureExposure = { first: 0, draws: 4, of: 64 };
    const opened = await stepTo(OPENS_MS);
    expect(opened.film?.exposure).toEqual({ first: 0, draws: 4, of: 64 });
    // On what it looks at, three metres off, through a 35 mm lens at f/2.
    expect(opened.film?.lens.focusMetres).toBeCloseTo(3, 0);
    expect(opened.film?.lens.apertureMetres).toBeCloseTo(0.00875, 9);
    const rider = opened.markers.find((marker) => marker.kind === 'rider');
    const { eye } = cameraRig(opened.camera);
    expect(Math.hypot(eye.x - (rider?.x ?? 0), eye.z - (rider?.z ?? 0))).toBeCloseTo(3, 1);
    // #4983: and what is still coming in does by the rider's place, not by the camera's.
    const follows = { x: opened.film?.rider.x ?? 0, z: opened.film?.rider.z ?? 0 };
    expect(Math.hypot(follows.x - (rider?.x ?? 0), follows.z - (rider?.z ?? 0))).toBeLessThan(1);
    // A moment later, within the same frame of film, the ride has moved on.
    // The ride's own ticks are 50 ms: what is drawn is between two (`drawnAt`).
    const next = (await stepTo(OPENS_MS + 1)).markers.find((marker) => marker.kind === 'rider');
    expect(next?.z).not.toBe(rider?.z);
  });

  it('tells the tool where the camera may not be, and hands it the finished frame', async () => {
    page[CAPTURE_SHOT_KEY] = SHOT;
    await startCapture('#/game?capture=route-hud');
    await stepTo(OPENS_MS);
    expect(published()?.film).toMatchObject({ fault: undefined, cut: 2 });
    // #4971: and how it was taken, with the rider's speed as the ride has it.
    expect(published()?.film?.measures).toMatchObject({ heightMetres: 1.2, millimetres: 35 });
    const [was, speed] = [published()?.distance ?? 0, published()?.film?.speed ?? 0];
    await stepTo(OPENS_MS + 500);
    expect(speed).toBeGreaterThan(1);
    expect(((published()?.distance ?? 0) - was) / 0.5 / speed).toBeCloseTo(1, 0);
    expect(page.__oylCaptureNegative?.()).toBe(NEGATIVE);
  });

  it('passes on that the view did not say what the camera is inside, which is not that it is clear — #4951', async () => {
    page[CAPTURE_SHOT_KEY] = SHOT;
    const silent = renderer();
    const view: GameRenderer = {
      ...silent,
      create: (...given) => ({ ...silent.create(...given), filmCut: undefined }),
    };
    await startCapture('#/game?capture=route-hud', view);
    await stepTo(OPENS_MS);
    expect(published()?.film).toMatchObject({ fault: undefined, cut: undefined });
  });

  it('hands the view nobody to draw where a shot leaves its rider out, and rides on — #4971', async () => {
    page[CAPTURE_SHOT_KEY] = { ...SHOT, riderLeftOut: true };
    await startCapture('#/game?capture=route-hud');
    const riders = (frame: SceneFrame): number =>
      frame.markers.filter((marker) => marker.kind === 'rider').length;
    expect(riders(await stepTo(1_000 - STEP_MS))).toBe(1);
    const opened = await stepTo(OPENS_MS);
    expect(opened.film).toBeDefined();
    expect(riders(opened)).toBe(0);
    const at = published()?.distance ?? Number.NaN;
    await stepTo(OPENS_MS + 500);
    expect(published()?.distance).toBeGreaterThan(at);
  });

  it('has the road built as far behind the rider as the shot asks, once there is that much', async () => {
    page[CAPTURE_SHOT_KEY] = SHOT;
    await startCapture('#/game?capture=climb');
    expect(behind(await stepTo(500))).toBeGreaterThan(190);
  });

  it('is the ride camera’s, on an ordinary capture — the control', async () => {
    await startCapture('#/game?capture=climb');
    const frame = await stepTo(OPENS_MS);
    expect(frame.film).toBeUndefined();
    expect(published()?.film).toBeUndefined();
    expect(page.__oylCaptureNegative).toBeUndefined();
    expect(behind(frame)).toBeLessThan(100);
  });

  it('is nothing in a release build, whatever the page says', async () => {
    vi.stubEnv('MODE', 'production');
    page[CAPTURE_SHOT_KEY] = SHOT;
    page.__oylCaptureExposure = { first: 0, draws: 4, of: 64 };
    await startCapture('#/game?capture=route-hud');
    const frame = await stepTo(OPENS_MS + 500);
    expect(frame.film).toBeUndefined();
    expect(page.__oylCaptureNegative).toBeUndefined();
  });
});
