// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #3358: **a render-scale ceiling this device stored reaches the realistic
 * world the moment it arrives.** The issue's ride is a realistic lap race on a
 * high-pixel-ratio iPad at about 29 fps, and the measurement it asks for is the
 * same ride at 0.83 and 0.67. A realistic ride hands the view the realistic
 * world's rung on a path of its own once the set has arrived (`GameView.tsx`,
 * the handover's `setQuality`) — since #4362 just after the view is built,
 * before its first frame — so a ceiling that reached the view's first rung
 * and not this one would draw the realistic world at 1.
 *
 * The real `GameView`, the real lap race and the real ladder. The doubles are
 * the store behind `GamePort`, the clock and the renderer, whose view writes
 * down every rung it is handed.
 *
 * ⚠️ What this cannot say: what a frame at 0.83 costs on the iPad. That is the
 * measurement the ceiling exists for, and only the device can take it.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, watts } from '@onyourleft/domain';

import { mount, queryAll, settle, type Mounted } from '../testing/mount';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { LapRaceChoice } from './lap-race/choice';
import type { GameRenderer } from './port';
import {
  REALISTIC_LADDER,
  REALISTIC_SETTLING_SAMPLES,
  RENDER_SCALE_STORAGE_KEY,
  SUSTAINED_SAMPLES,
  smoothedRung,
  type QualitySettings,
} from './quality';
import type { RealisticWorldOutcome } from './realistic-assets';
import { circuitRoute } from './route-fixtures-testing';
import { writeRealisticWorldChoice } from './world-preference';

const CIRCUIT = circuitRoute(40, () => 0);
const ROUTE: RidableRoute = { id: 'lap-race', name: 'Race loop', profile: CIRCUIT, attempts: 0 };
const RACE: LapRaceChoice = { laps: 2, bots: 7, tier: 'hard', itemsOn: true };

let nowMs = 1_000_000;
let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;

const port: GamePort = {
  listRoutes: () => Promise.resolve([ROUTE]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(200), live: true, paired: true },
    cadence: { value: 88, live: true, paired: true },
    heartRate: { value: 142, live: true, paired: true },
  }),
};

/** A renderer whose realistic set arrives when the test says, and whose view keeps every rung. */
function recordingRenderer(rungs: QualitySettings[]): {
  readonly renderer: GameRenderer;
  readonly arrive: () => Promise<void>;
} {
  let resolveLoad: ((outcome: RealisticWorldOutcome) => void) | undefined;
  return {
    renderer: {
      loadRealisticWorld: () =>
        new Promise<RealisticWorldOutcome>((resolve) => {
          resolveLoad = resolve;
        }),
      create: (_canvas, settings) => {
        rungs.push(settings);
        return {
          hasContext: true,
          prepare: () => Promise.resolve(),
          render: () => undefined,
          setQuality: (next: QualitySettings) => {
            rungs.push(next);
          },
          setRiderKit: () => undefined,
          setSeason: () => undefined,
          resize: () => undefined,
          destroy: () => undefined,
        };
      },
    },
    arrive: async () => {
      if (resolveLoad === undefined)
        throw new Error('the ride never asked for the realistic world');
      await act(async () => {
        resolveLoad?.({ loaded: true });
        await Promise.resolve();
      });
      await settle();
    },
  };
}

beforeEach(() => {
  pending = [];
  nowMs = 1_000_000;
  localStorage.clear();
  writeRealisticWorldChoice(localStorage, true);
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

async function pump(count: number, frameMs = 1000 / 60): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    const due = pending;
    if (due.length === 0) throw new Error('the ride asked for no frame');
    pending = [];
    nowMs += frameMs;
    await act(async () => {
      for (const callback of due) callback(nowMs);
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

/** Mounts a game ride with a lap race on the realistic world, and presses *Ride*. */
async function rideARace(renderer: GameRenderer): Promise<void> {
  mounted = await mount(
    <GameView
      port={port}
      renderer={() => Promise.resolve(renderer)}
      now={() => nowMs}
      riderMass={kilograms(72)}
      lapRace={RACE}
    />,
  );
  await settle();
  const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  await act(async () => {
    ride?.click();
    await Promise.resolve();
  });
  await settle();
}

/**
 * The rungs the view was handed by the arrival itself — everything after the
 * `count` it already held — which must be exactly one, so a ceiling the view
 * was BUILT with cannot stand in for one the swap failed to hand over.
 */
function handedOnArrival(rungs: readonly QualitySettings[], count: number): QualitySettings {
  const handed = rungs.slice(count);
  expect(handed).toHaveLength(1);
  return handed[0] as QualitySettings;
}

describe('a render-scale ceiling reaches the realistic world when it arrives — #3358', () => {
  it('hands the arriving realistic world the stored ceiling, and every other figure as the ladder has it', async () => {
    localStorage.setItem(RENDER_SCALE_STORAGE_KEY, '0.83');
    const rungs: QualitySettings[] = [];
    const { renderer, arrive } = recordingRenderer(rungs);
    await rideARace(renderer);
    // #4362: the ride waits for the set on its loading screen and builds the
    // view only once it is here, so the first rung is the view's creation's
    // and the handover is the one after it.
    expect(rungs).toEqual([]);
    await arrive();
    await pump(3);
    const before = 1;

    const realistic = handedOnArrival(rungs, before);
    expect(realistic.renderScale).toBe(0.83);
    expect({ ...realistic, renderScale: 1 }).toEqual(REALISTIC_LADDER[0]);
    // And the view was BUILT under it too, before the set arrived.
    expect(rungs[0]?.renderScale).toBe(0.83);
  });

  it('hands it the ladder’s own rung when the device stored nothing', async () => {
    const rungs: QualitySettings[] = [];
    const { renderer, arrive } = recordingRenderer(rungs);
    await rideARace(renderer);
    // #4362: the ride waits for the set on its loading screen and builds the
    // view only once it is here, so the first rung is the view's creation's
    // and the handover is the one after it.
    expect(rungs).toEqual([]);
    await arrive();
    await pump(3);
    const before = 1;

    expect(handedOnArrival(rungs, before)).toEqual(REALISTIC_LADDER[0]);
  });
});

describe('an iPad’s realistic lap race is drawn at 0.67 from start to arrival — #3401', () => {
  it('builds the view and hands the arriving realistic world 0.67, with nothing stored', async () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios' });
    vi.stubGlobal('devicePixelRatio', 2);
    const rungs: QualitySettings[] = [];
    const { renderer, arrive } = recordingRenderer(rungs);
    await rideARace(renderer);
    // #4362: the ride waits for the set on its loading screen and builds the
    // view only once it is here, so the first rung is the view's creation's
    // and the handover is the one after it.
    expect(rungs).toEqual([]);
    await arrive();
    await pump(3);
    const before = 1;

    expect(rungs[0]?.renderScale).toBe(0.67);
    const realistic = handedOnArrival(rungs, before);
    expect(realistic.renderScale).toBe(0.67);
    expect({ ...realistic, renderScale: 1 }).toEqual(REALISTIC_LADDER[0]);
  });
});

describe('the first step down gives sharpness up on an iPad too — #4933', () => {
  it('hands the view 0.83 of the 0.67 its ride started at, every tree and light kept', async () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios' });
    vi.stubGlobal('devicePixelRatio', 2);
    const rungs: QualitySettings[] = [];
    const { renderer, arrive } = recordingRenderer(rungs);
    await rideARace(renderer);
    await arrive();
    await pump(3);
    const before = rungs.length;
    // The settling window, and one whole run of slow frames.
    await pump(REALISTIC_SETTLING_SAMPLES + SUSTAINED_SAMPLES, 60);
    await settle();

    const softer = handedOnArrival(rungs, before);
    expect(softer.renderScale).toBeCloseTo(0.67 * 0.83, 10);
    expect({ ...softer, renderScale: 0.83 }).toEqual(REALISTIC_LADDER[1]);
  });
});

describe('the Android app’s realistic lap race is drawn smoothed from start to arrival — #4638', () => {
  /** The Android app on a screen of two pixels a CSS pixel: the project's test tablet. */
  function onTheTablet(): void {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    vi.stubGlobal('devicePixelRatio', 2);
  }

  it('builds the view and hands the arriving realistic world fxaa at 0.83, with nothing stored', async () => {
    onTheTablet();
    const rungs: QualitySettings[] = [];
    const { renderer, arrive } = recordingRenderer(rungs);
    await rideARace(renderer);
    expect(rungs).toEqual([]);
    await arrive();
    await pump(3);
    const before = 1;

    // The view is built for the world it waited for, smoothed from its first frame …
    expect(rungs[0]?.edgeSmoothing).toBe('fxaa');
    expect(rungs[0]?.renderScale).toBe(0.83);
    // … and the handover is the same rung, every other figure the ladder's.
    const realistic = handedOnArrival(rungs, before);
    expect(realistic.edgeSmoothing).toBe('fxaa');
    expect(realistic.renderScale).toBe(0.83);
    expect(realistic).toEqual(smoothedRung(REALISTIC_LADDER[0] as QualitySettings, 'fxaa'));
  });

  it('hands it the ladder’s own rung once the device has stored a ceiling of 1', async () => {
    onTheTablet();
    localStorage.setItem(RENDER_SCALE_STORAGE_KEY, '1');
    const rungs: QualitySettings[] = [];
    const { renderer, arrive } = recordingRenderer(rungs);
    await rideARace(renderer);
    await arrive();
    await pump(3);

    expect(handedOnArrival(rungs, 1)).toEqual(REALISTIC_LADDER[0]);
  });

  it('hands a browser on the same screen the ladder’s own rung', async () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const rungs: QualitySettings[] = [];
    const { renderer, arrive } = recordingRenderer(rungs);
    await rideARace(renderer);
    await arrive();
    await pump(3);

    expect(handedOnArrival(rungs, 1)).toEqual(REALISTIC_LADDER[0]);
  });
});
