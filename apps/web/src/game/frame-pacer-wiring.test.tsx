// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Which clock a ride's frames are paced by — #4955.
 *
 * The real `GameView` on the clocks a production build gives it: nothing is
 * injected. The animation frames' timestamps are even, as a display's are, and
 * `performance.now()` read inside a callback wobbles by several milliseconds,
 * as a tablet's does. What is read back is the refreshes the renderer was asked
 * to draw on, once the ladder is on its rung of 30 a second.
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

import { mount, queryAll, settle, type Mounted } from '../testing/mount';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer } from './port';
import { FRAME_MS_REDUCE_ABOVE, SUSTAINED_SAMPLES, type QualitySettings } from './quality';
import { writeRealisticWorldChoice } from './world-preference';

const REFRESH_MS = 1000 / 60;

function straightRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 300; index += 1) {
    points.push({
      position: geographicPosition(degreesLatitude((index * 10) / 111_320), degreesLongitude(0)),
      elevation: altitudeMetres(10),
    });
  }
  return { id: 'route-own', name: 'Straight', profile: routeProfile(points), attempts: 0 };
}

const ROUTE = straightRoute();

const PORT: GamePort = {
  listRoutes: () => Promise.resolve([ROUTE]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(200), live: true, paired: true },
    cadence: { value: 88, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;
/** The animation frame's timestamp, and what `performance.now()` answers. */
let frameAt = 0;
let callbackAt = 0;
let rendered = 0;
let rung: QualitySettings | undefined;

const RENDERER: GameRenderer = {
  loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
  create: (_canvas, settings) => {
    rung = settings;
    return {
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: () => {
        rendered += 1;
      },
      setQuality: (next) => {
        rung = next;
      },
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    };
  },
};

beforeEach(() => {
  pending = [];
  rendered = 0;
  rung = undefined;
  frameAt = 10_000;
  callbackAt = frameAt;
  localStorage.clear();
  writeRealisticWorldChoice(localStorage, false);
  vi.spyOn(performance, 'now').mockImplementation(() => callbackAt);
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
  vi.restoreAllMocks();
  localStorage.clear();
  globalThis.location.hash = '';
});

/** One animation frame `ms` after the last, its callback run `late` ms into it. */
async function frame(ms: number, late: number): Promise<void> {
  frameAt += ms;
  callbackAt = frameAt + late;
  await act(async () => {
    pending.shift()?.(frameAt);
    await Promise.resolve();
  });
}

async function startRide(): Promise<void> {
  mounted = await mount(<GameView port={PORT} renderer={() => Promise.resolve(RENDERER)} />);
  await settle();
  const button = queryAll<HTMLButtonElement>(mounted.container, 'button').find((each) =>
    (each.textContent ?? '').startsWith('Ride '),
  );
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
  await settle();
}

describe('a capped ride is paced by the animation frame’s timestamp — #4955', () => {
  it.each([
    ['a ride', ''],
    ['a simulated ride', '#/game?simulate=200'],
  ])(
    'draws %s every second refresh at 30, while the callback’s clock wobbles',
    async (_name, hash) => {
      globalThis.location.hash = hash;
      await startRide();
      // Slow frames until the ladder is on the rung capped at 30.
      for (let count = 0; rung?.frameCap !== 30 && count < 4 * SUSTAINED_SAMPLES; count += 1) {
        await frame(FRAME_MS_REDUCE_ABOVE + 10, 0);
      }
      expect(rung?.frameCap).toBe(30);

      const drawnOn: number[] = [];
      for (let refresh = 0; refresh < 50; refresh += 1) {
        const before = rendered;
        await frame(REFRESH_MS, (refresh * 7) % 9);
        if (rendered > before) drawnOn.push(refresh);
      }
      // Still that rung: these frames were not enough to climb from it.
      expect(rung?.frameCap).toBe(30);
      const gaps = drawnOn.slice(1).map((refresh, index) => refresh - (drawnOn[index] ?? 0));
      expect(gaps.length).toBeGreaterThan(20);
      expect(new Set(gaps)).toEqual(new Set([2]));
    },
  );
});
