// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Which world a ride draws, as `GameView` hands it to the renderer — #475,
 * ADR 0026 D-3 and D-7. `quality.ts` decides the two ladders and
 * `world-preference.ts` keeps the choice; this is the wiring between them, and
 * the one thing `realistic-offered.test.ts` cannot see by reading source: that
 * a ride which chose the stylised world never loads the realistic one, that one
 * which did not choose it is drawn in it, and that a failed load or a hot device
 * lands on the stylised world's TOP and says so.
 *
 * ⚠️ **Since #3523 a device that stored nothing rides the realistic world**
 * ([ADR 0108](../../../../docs/adr/0108-new-installs-start-in-the-realistic-world.md)),
 * so a case about the stylised world stores the Settings switch's "off" first,
 * as a rider who turned it off has. §"a device that stored nothing" holds the
 * default itself, read through this jsdom's own `localStorage`.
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

import { GameView, STANDING_NOTICE_SECONDS, type GamePort, type RidableRoute } from './GameView';
import { LATE_WINDOW_FRAMES } from './late-frames';
import type { GameRenderer, SceneFrame } from './port';
import {
  FRAME_MS_REDUCE_ABOVE,
  REALISTIC_LADDER,
  REALISTIC_SETTLING_SAMPLES,
  SUSTAINED_SAMPLES,
  qualitySettings,
  type QualitySettings,
} from './quality';
import {
  REALISTIC_WORLD_LEFT_NOTICE,
  realisticWorldChosenText,
  realisticWorldNotice,
  type RealisticWorldOutcome,
} from './realistic-assets';
import { PEOPLE_NEAR_MAX } from './people';
import { readRealisticReport, realisticReportText } from './realistic-report';
import { REALISTIC_LOADING_TEXT } from './realistic-start';
import { REALISTIC_STRUCTURE_ITEMS } from './realistic-budget';
import { STRUCTURE_KINDS } from './scatter';
import { sceneFrame } from './scene';
import { REALISTIC_WORLD_STORAGE_KEY } from './world-preference';
import { endRideAnswer } from './end-ride-testing';

// #1541: `sceneFrame` itself, watched — what `GameView` asks it for. It still
// builds every frame: the spy passes each call through.
vi.mock('./scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scene')>();
  return { ...actual, sceneFrame: vi.fn(actual.sceneFrame) };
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

/** Every rung the renderer was built with or told about, in order. */
let told: QualitySettings[] = [];
/** Every frame the renderer was handed, in order. */
let rendered: SceneFrame[] = [];
/** How many times the renderer was asked for the realistic world. */
let asked = 0;
/** Settles the load the renderer was last asked for. */
let answer: (outcome: RealisticWorldOutcome) => void = () => undefined;
/** Rejects the load the renderer was last asked for. */
let refuse: (error: unknown) => void = () => undefined;

const RENDERER: GameRenderer = {
  create: (_canvas, settings) => {
    told.push(settings);
    return {
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: (frame) => {
        rendered.push(frame);
      },
      setQuality: (next) => {
        told.push(next);
      },
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    };
  },
  loadRealisticWorld: () => {
    asked += 1;
    return new Promise((resolve, reject) => {
      answer = resolve;
      refuse = reject;
    });
  },
};

let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;
/** The loop's clock, moved by hand. */
let clock = 0;

beforeEach(() => {
  pending = [];
  told = [];
  rendered = [];
  asked = 0;
  clock = 0;
  answer = () => undefined;
  refuse = () => undefined;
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
  vi.mocked(sceneFrame).mockReset();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function open(): Promise<void> {
  mounted = await mount(
    <GameView port={PORT} renderer={() => Promise.resolve(RENDERER)} now={() => clock} />,
  );
  await settle();
}

async function ride(): Promise<void> {
  await open();
  const button = queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
    (each) => (each.textContent ?? '').startsWith('Ride '),
  );
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
  await settle();
  await act(async () => {
    pending.shift()?.(clock);
    await Promise.resolve();
  });
  await settle();
}

/** `count` animation frames of `ms` each. */
async function frames(ms: number, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    clock += ms;
    await act(async () => {
      pending.shift()?.(clock);
      await Promise.resolve();
    });
  }
  await settle();
}

async function settleLoad(outcome: RealisticWorldOutcome): Promise<void> {
  await act(async () => {
    answer(outcome);
    await Promise.resolve();
  });
  await settle();
}

/**
 * #4362: a realistic ride's held frames — its first, prepared on the loading
 * screen — until the ride has started, and then the ride's own first frame,
 * which no frame time is taken from. What a case pumps after this is the
 * ride, as it was from the first frame before #4362.
 */
async function started(): Promise<void> {
  for (
    let held = 0;
    held < 10 && (mounted?.container.textContent ?? '').includes(REALISTIC_LOADING_TEXT);
    held += 1
  ) {
    await frames(1000 / 60, 1);
  }
  // The precondition every case after this reads: the ride has started.
  expect(mounted?.container.textContent ?? '').not.toContain(REALISTIC_LOADING_TEXT);
  await frames(1000 / 60, 1);
}

const OFFLINE: RealisticWorldOutcome = { loaded: false, offline: true, detail: 'Failed to fetch' };

describe('a device that stored nothing rides the realistic world — #3523', () => {
  it('loads it once and draws the ride in it, with nothing in this device’s storage', async () => {
    expect(localStorage.getItem(REALISTIC_WORLD_STORAGE_KEY)).toBeNull();
    await open();
    // The route picker says what a realistic ride is, before the ride.
    expect(mounted?.container.textContent).toContain(realisticWorldChosenText(false));
    await ride();
    expect(asked).toBe(1);
    await settleLoad({ loaded: true });
    expect(told.at(-1)).toEqual(REALISTIC_LADDER[0]);
    expect(mounted?.container.textContent).not.toContain('Standard world');
    // …and nothing was written for it: the default is read, never stored.
    expect(localStorage.getItem(REALISTIC_WORLD_STORAGE_KEY)).toBeNull();
  });

  it('falls back to the stylised top offline, in the words it always used — never a blank world', async () => {
    await ride();
    await settleLoad(OFFLINE);
    expect(told.at(-1)).toEqual(qualitySettings(0));
    expect(mounted?.container.textContent).toContain(
      'The realistic world is not kept on this device for use offline, so this ride is in the standard world.',
    );
    // A frame after the fallback is still drawn, in the stylised world.
    rendered = [];
    await frames(1000 / 60, 3);
    expect(rendered.length).toBeGreaterThan(0);
  });

  it('falls back to the stylised top when the load fails, in the words it always used', async () => {
    await ride();
    await act(async () => {
      refuse(new Error('chunk failed'));
      await Promise.resolve();
    });
    await settle();
    expect(told.at(-1)).toEqual(qualitySettings(0));
    expect(mounted?.container.textContent).toContain(
      'The realistic world could not be loaded, so this ride is in the standard world.',
    );
  });

  it('leaves realism for the stylised top on a device too slow for it, and says so', async () => {
    await ride();
    await settleLoad({ loaded: true });
    told = [];
    const slow = FRAME_MS_REDUCE_ABOVE + 10;
    await frames(slow, REALISTIC_SETTLING_SAMPLES);
    for (let rung = 0; rung < REALISTIC_LADDER.length; rung += 1) {
      await frames(slow, SUSTAINED_SAMPLES + 2);
    }
    expect(told.at(-1)).toEqual(qualitySettings(0));
    expect(mounted?.container.textContent).toContain(REALISTIC_WORLD_LEFT_NOTICE);
  });
});

describe('which world a ride draws — #475', () => {
  it('never loads the realistic world for a device that chose the stylised one', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'off');
    await open();
    expect(mounted?.container.textContent).not.toContain(realisticWorldChosenText(false));
    await ride();
    await frames(1000 / 60, 10);
    expect(asked).toBe(0);
    expect(told.length).toBeGreaterThan(0);
    expect(told.every((each) => each.world === 'stylised')).toBe(true);
  });

  it('says on the route picker what happens offline, for a device that chose it', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await open();
    // jsdom is a browser, not the Android shell: the offline sentence.
    expect(mounted?.container.textContent).toContain(realisticWorldChosenText(false));
    expect(realisticWorldChosenText(false)).toContain('not kept on this device for use offline');
    const link = queryAll<HTMLAnchorElement>(mounted?.container ?? document, 'a').find(
      (each) => each.textContent === 'Change in Settings',
    );
    expect(link?.getAttribute('href')).toBe('#/settings/selected/games-and-world');
  });

  it('loads it once and draws the ride in it, for a device that chose it', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    // The shadow map's rung is a stylised one, and a realistic ride does not
    // draw it, though it is the stylised default since #547.
    await ride();
    expect(asked).toBe(1);
    // #4362: nothing is built while it arrives — the ride waits on its
    // loading screen — and the view built once it is here is handed the
    // realistic rung before its first frame (`three-renderer.ts`
    // §`#applyWorld` draws a loaded world only once a rung asks for it).
    expect(told).toEqual([]);
    expect(rendered).toEqual([]);
    await settleLoad({ loaded: true });
    expect(told.at(-1)).toEqual(REALISTIC_LADDER[0]);
    expect(told.every((each) => each.world === 'realistic')).toBe(true);
    expect(told.every((each) => each.riderShadows !== 'map')).toBe(true);
    await started();
    expect(rendered.length).toBeGreaterThan(0);
    expect(asked).toBe(1);
    expect(mounted?.container.textContent).not.toContain('Standard world');
  });

  it('places no more structures than the realistic rung allows, where the stylised top places more — #506', async () => {
    // The consumer of `REALISTIC_LADDER`'s structure budget: `GameView` hands
    // the rung's figure to `sceneFrame`, which is what stops the structures
    // being PLACED — the renderer's own budget only stops them being drawn.
    const structuresIn = (frame: SceneFrame | undefined): number =>
      (frame?.scatter ?? []).filter((item) =>
        (STRUCTURE_KINDS as readonly string[]).includes(item.kind),
      ).length;
    // Non-vacuity: this route, in the stylised world, carries more than the
    // realistic budget — or the equality below would hold with no budget at all.
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'off');
    await ride();
    await frames(1000 / 60, 5);
    const stylised = structuresIn(rendered.at(-1));
    expect(told.every((each) => each.world === 'stylised')).toBe(true);
    expect(stylised).toBeGreaterThan(REALISTIC_STRUCTURE_ITEMS);
    mounted?.unmount();
    mounted = undefined;
    rendered = [];

    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await settleLoad({ loaded: true });
    await frames(1000 / 60, 5);
    expect(told.at(-1)).toEqual(REALISTIC_LADDER[0]);
    expect(structuresIn(rendered.at(-1))).toBe(REALISTIC_STRUCTURE_ITEMS);
  });

  it('asks for the rung’s people: sixteen on the realistic top rung, none on a stylised one — #1541', async () => {
    // The consumer of `QualitySettings.people`: `GameView` hands the rung's
    // figure to `sceneFrame`, which places nobody when it is absent or 0 —
    // so a `GameView` that forgot it would draw no people, with every
    // `people.test.ts` case green. This route's village is beyond the
    // people's reach of the start, so what is read is what was ASKED for;
    // `people.test.ts` §"people in a ride's frame" places them from it.
    const asked = (): readonly (number | undefined)[] =>
      vi.mocked(sceneFrame).mock.calls.map(([input]) => input.people);
    vi.mocked(sceneFrame).mockClear();
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'off');
    await ride();
    await frames(1000 / 60, 5);
    expect(told.every((each) => each.world === 'stylised')).toBe(true);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([0]));
    for (const frame of rendered) {
      expect((frame.people?.near.length ?? 0) + (frame.people?.far.length ?? 0)).toBe(0);
    }
    mounted?.unmount();
    mounted = undefined;
    rendered = [];

    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await settleLoad({ loaded: true });
    vi.mocked(sceneFrame).mockClear();
    await frames(1000 / 60, 5);
    expect(told.at(-1)).toEqual(REALISTIC_LADDER[0]);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([PEOPLE_NEAR_MAX]));
  });

  it('asks for the scenery cyclists on a free ride, on the stylised world and the realistic top rung alike — #2722', async () => {
    // The consumer of `SceneInput.sceneryCyclists`, optional the unsafe way
    // round: a `GameView` that forgot it would put nobody on the road, with
    // every `scenery-cyclists.test.ts` case green. `sceneFrame` places them
    // only where the rung also draws people, so the stylised world's frames
    // ask and carry none; `scenery-cyclists.test.ts` places them from it.
    const asked = (): readonly (boolean | undefined)[] =>
      vi.mocked(sceneFrame).mock.calls.map(([input]) => input.sceneryCyclists);
    vi.mocked(sceneFrame).mockClear();
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'off');
    await ride();
    await frames(1000 / 60, 5);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([true]));
    for (const frame of rendered) expect(frame.cyclists).toBeUndefined();
    mounted?.unmount();
    mounted = undefined;
    rendered = [];

    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await settleLoad({ loaded: true });
    vi.mocked(sceneFrame).mockClear();
    await frames(1000 / 60, 5);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([true]));
  });

  it('says an ordinary ride may stand parked cars, in either world — #3278', async () => {
    // The consumer of `SceneInput.parkedCars`, optional the unsafe way round:
    // a `GameView` that forgot it would leave every street empty, with every
    // `parked-cars-scene.test.ts` case green. `delivery-wiring.test.tsx` reads
    // that a Delivery round says it may not.
    const asked = (): readonly (boolean | undefined)[] =>
      vi.mocked(sceneFrame).mock.calls.map(([input]) => input.parkedCars);
    vi.mocked(sceneFrame).mockClear();
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'off');
    await ride();
    await frames(1000 / 60, 5);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([true]));
    mounted?.unmount();
    mounted = undefined;
    rendered = [];

    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await settleLoad({ loaded: true });
    vi.mocked(sceneFrame).mockClear();
    await frames(1000 / 60, 5);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([true]));
  });

  it('asks for the ground cover beside the road in the realistic world at its top rung, and never in the stylised one — #4642', async () => {
    // The consumer of `SceneInput.groundCover`, optional the unsafe way round:
    // a `GameView` that forgot it would leave every verge bare, with every
    // `ground-cover-scene.test.ts` case green. The stylised world draws none,
    // so its frames plan none: its rungs carry `scenery.groundCover` true,
    // as they carry every scenery field, which is why the world is asked too.
    const asked = (): readonly (boolean | undefined)[] =>
      vi.mocked(sceneFrame).mock.calls.map(([input]) => input.groundCover);
    vi.mocked(sceneFrame).mockClear();
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'off');
    await ride();
    await frames(1000 / 60, 5);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([false]));
    mounted?.unmount();
    mounted = undefined;
    rendered = [];

    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await settleLoad({ loaded: true });
    vi.mocked(sceneFrame).mockClear();
    await frames(1000 / 60, 5);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([true]));
  });

  it('says a free ride may put moving cars on the road, in either world — #3283', async () => {
    // The consumer of `SceneInput.movingCars`, optional the unsafe way round:
    // a `GameView` that forgot it would have no traffic, with every
    // `moving-cars-scene.test.ts` case green. `delivery-wiring.test.tsx` reads
    // that a Delivery round says it may not.
    const asked = (): readonly (boolean | undefined)[] =>
      vi.mocked(sceneFrame).mock.calls.map(([input]) => input.movingCars);
    vi.mocked(sceneFrame).mockClear();
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'off');
    await ride();
    await frames(1000 / 60, 5);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([true]));
    mounted?.unmount();
    mounted = undefined;
    rendered = [];

    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await settleLoad({ loaded: true });
    vi.mocked(sceneFrame).mockClear();
    await frames(1000 / 60, 5);
    expect(asked().length).toBeGreaterThan(0);
    expect(new Set(asked())).toEqual(new Set([true]));
  });

  it('falls back to the stylised top and says so when the load fails — ADR 0026 D-7', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    // The plain top, not the shadow map's rung, though the map is the
    // stylised default since #547: a realistic ride does not draw it
    // (`GameView` §`start`), and a failed load is the one way out of realism
    // that skips level 1, where `keepsShadowMap`'s latch would have taken it
    // away anyway.
    await ride();
    await settleLoad(OFFLINE);
    expect(told.at(-1)).toEqual(qualitySettings(0));
    const said = realisticWorldNotice(OFFLINE, false);
    expect(said).toBeDefined();
    expect(mounted?.container.textContent).toContain(said);
    // …and gets out of the way once it has been up for a standing notice's time.
    await frames(1000, STANDING_NOTICE_SECONDS + 2);
    expect(mounted?.container.textContent).not.toContain(said);
  });

  it('falls back to the stylised top and says so when the load REJECTS — D-7, #2289’s review', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await act(async () => {
      refuse(new Error('chunk failed'));
      await Promise.resolve();
    });
    await settle();
    expect(told.at(-1)).toEqual(qualitySettings(0));
    const said = realisticWorldNotice({ loaded: false, offline: false, detail: '' }, false);
    expect(mounted?.container.textContent).toContain(said);
    // …and the ladder is fed again at once: a whole run of slow frames steps
    // the stylised world down, with no arrival window in the way.
    told = [];
    await frames(FRAME_MS_REDUCE_ABOVE + 10, SUSTAINED_SAMPLES + 1);
    expect(told).toEqual([qualitySettings(1)]);
  });

  it('leaves realism for the stylised top when the device runs hot, says so, and never returns', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    // The plain stylised top, though the map is the stylised default since
    // #547: the map's rung is heavier, and a hot device is leaving.
    await ride();
    await settleLoad({ loaded: true });
    await started();
    told = [];
    const hot = FRAME_MS_REDUCE_ABOVE + 10;
    // #2289: the swap's frames are not counted, however slow…
    await frames(hot, REALISTIC_SETTLING_SAMPLES);
    expect(told).toEqual([]);
    // …and a realistic world that stays slow after them walks every realistic
    // rung (#3282), saying nothing while it is still realistic…
    for (let rung = 1; rung < REALISTIC_LADDER.length; rung += 1) {
      await frames(hot, SUSTAINED_SAMPLES + 2);
    }
    expect(told).toEqual(REALISTIC_LADDER.slice(1));
    expect(mounted?.container.textContent).not.toContain(REALISTIC_WORLD_LEFT_NOTICE);
    // …and still leaves, and says so once.
    await frames(hot, SUSTAINED_SAMPLES + 2);
    expect(told).toEqual([...REALISTIC_LADDER.slice(1), qualitySettings(0)]);
    expect(mounted?.container.textContent).toContain(REALISTIC_WORLD_LEFT_NOTICE);
    // Cool for a whole decision window, which is all a step up needs: the
    // stylised ladder climbs nowhere above its top, and nothing hands the ride
    // back to the realistic world. (Three windows until #4701, and this case
    // near a test's 5 s under coverage on CI.)
    await frames(1000 / 60, SUSTAINED_SAMPLES + 2);
    expect(
      told.every((each) => each.world === 'stylised' || REALISTIC_LADDER.slice(1).includes(each)),
    ).toBe(true);
    expect(told.at(-1)).toEqual(qualitySettings(0));
  });

  it('counts exactly the settling window and no more: the first slow frame after it starts the run — #2289', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await settleLoad({ loaded: true });
    await started();
    told = [];
    const hot = FRAME_MS_REDUCE_ABOVE + 10;
    // One frame short of a whole run after the window: no step yet.
    await frames(hot, REALISTIC_SETTLING_SAMPLES + SUSTAINED_SAMPLES - 1);
    expect(told).toEqual([]);
    // The run's last frame steps down.
    await frames(hot, 1);
    expect(told).toEqual([REALISTIC_LADDER[1]]);
  });

  it('runs no frame while the world arrives, and does not count the ride’s first frames — #2289, #4362', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    // #4362: while the ~33 MB arrive there is no ride and no loop, so no
    // frame of the stylised world is drawn or timed. (⚠️ The Pixel 8's own
    // reading on 2026-11-06 was that load pressure peaked at 3 of 30 and heat
    // took it out of realism, since removed from the ladder.)
    expect(pending).toEqual([]);
    expect(told).toEqual([]);
    // The world arrives, the ride starts, and its first frames are slow.
    await settleLoad({ loaded: true });
    expect(told.at(-1)).toEqual(REALISTIC_LADDER[0]);
    await started();
    await frames(300, REALISTIC_SETTLING_SAMPLES);
    // Then a world the device draws comfortably stays realistic.
    await frames(1000 / 60, 3 * (SUSTAINED_SAMPLES + 2));
    expect(told.at(-1)).toEqual(REALISTIC_LADDER[0]);
    expect(told.every((each) => each.world === 'realistic')).toBe(true);
    expect(mounted?.container.textContent).not.toContain(REALISTIC_WORLD_LEFT_NOTICE);
    // …and what the swap cost is kept where the owner can read it.
    const report = readRealisticReport(localStorage);
    expect(report?.settling).toEqual({
      frames: REALISTIC_SETTLING_SAMPLES,
      slow: REALISTIC_SETTLING_SAMPLES,
      worstMs: 300,
    });
    expect(report?.steps).toEqual([]);
    expect(realisticReportText(report ?? { frameMsLimit: 0, steps: [] }).summary).toBe(
      'Your last ride in the realistic world stayed in it.',
    );
  });

  it('keeps why it left on the device: the signal, the readings and the rung — #2289', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await settleLoad({ loaded: true });
    await started();
    await frames(1000 / 60, REALISTIC_SETTLING_SAMPLES);
    const hot = FRAME_MS_REDUCE_ABOVE + 10;
    // #3282: one run a realistic rung, and the last leaves.
    for (let rung = 0; rung < REALISTIC_LADDER.length; rung += 1) {
      await frames(hot, SUSTAINED_SAMPLES);
    }
    expect(mounted?.container.textContent).toContain(REALISTIC_WORLD_LEFT_NOTICE);
    const report = readRealisticReport(localStorage);
    expect(report?.settling).toMatchObject({ frames: REALISTIC_SETTLING_SAMPLES, slow: 0 });
    expect(report?.steps.map((step) => [step.rung, step.left])).toEqual(
      REALISTIC_LADDER.map((_, rung) => [rung, rung === REALISTIC_LADDER.length - 1]),
    );
    const left = report?.steps.at(-1);
    // Frame time fired, every sample of the window.
    expect(left).toMatchObject({
      frames: SUSTAINED_SAMPLES,
      overFrameMs: SUSTAINED_SAMPLES,
      medianMs: hot,
      worstMs: hot,
    });
    expect(left?.rideSeconds).toBeGreaterThan(0);
  });

  it('softens a ride that stutters at a fair average, keeps every tree and light, and records which rule did it — #4933', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    await settleLoad({ loaded: true });
    await started();
    await frames(1000 / 60, REALISTIC_SETTLING_SAMPLES);
    told = [];
    // The frames' times are what is read from here on, so each is the last one
    // built, handed over again: building them was most of this case (#5173).
    const last = vi.mocked(sceneFrame).mock.results.at(-1);
    if (last?.type !== 'return') throw new Error('no frame was built');
    vi.mocked(sceneFrame).mockReturnValue(last.value);
    // One frame in ten held for three refreshes: 50 a second, and never two late together.
    for (let block = 0; block < LATE_WINDOW_FRAMES / 10; block += 1) {
      await frames(50, 1);
      await frames(1000 / 60, 9);
    }
    const softer = REALISTIC_LADDER[1] as QualitySettings;
    expect(told).toEqual([softer]);
    const top = REALISTIC_LADDER[0] as QualitySettings;
    expect({ ...softer, renderScale: 1, capture: true, presence: true, label: top.label }).toEqual(
      top,
    );
    expect(mounted?.container.textContent).not.toContain(REALISTIC_WORLD_LEFT_NOTICE);
    // Read back off the device, where Settings reads it.
    expect(readRealisticReport(localStorage)?.steps).toMatchObject([
      { rung: 0, rule: 'late-share', left: false, frames: LATE_WINDOW_FRAMES, overFrameMs: 30 },
    ]);
  });

  it('builds nothing for a ride whose screen was left before the world arrived — #4362', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await ride();
    // On the loading screen: no ride to end, only a screen to leave.
    expect(mounted?.container.textContent).toContain(REALISTIC_LOADING_TEXT);
    mounted?.unmount();
    mounted = undefined;
    await settleLoad({ loaded: true });
    await frames(1000 / 60, 3);
    expect(told).toEqual([]);
    expect(rendered).toEqual([]);
  });

  it('builds no view for a ride whose screen was left before the renderer arrived', async () => {
    // The renderer module is `three`, about 600 kB, and a rider can leave
    // before it is here. A view built after that would be on a canvas the
    // stage no longer holds, and the next ride would draw into it. #4362: a
    // realistic ride waits for it on the loading screen, so leaving is the
    // way off; with the stylised world the ride is on the stage, and *End
    // ride* is (the case below).
    let arrive: (renderer: GameRenderer) => void = () => undefined;
    const late = new Promise<GameRenderer>((resolve) => {
      arrive = resolve;
    });
    mounted = await mount(<GameView port={PORT} renderer={() => late} now={() => clock} />);
    await settle();
    const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((each) =>
      (each.textContent ?? '').startsWith('Ride '),
    );
    await act(async () => {
      ride?.click();
      await Promise.resolve();
    });
    await settle();
    expect(mounted.container.textContent).toContain(REALISTIC_LOADING_TEXT);
    mounted.unmount();
    mounted = undefined;
    await act(async () => {
      arrive(RENDERER);
      await Promise.resolve();
    });
    await settle();
    expect(asked).toBe(0);
    expect(told).toEqual([]);
  });

  it('builds no view for a stylised ride that ended before the renderer arrived', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'off');
    let arrive: (renderer: GameRenderer) => void = () => undefined;
    const late = new Promise<GameRenderer>((resolve) => {
      arrive = resolve;
    });
    mounted = await mount(<GameView port={PORT} renderer={() => late} now={() => clock} />);
    await settle();
    const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((each) =>
      (each.textContent ?? '').startsWith('Ride '),
    );
    await act(async () => {
      ride?.click();
      await Promise.resolve();
    });
    await settle();
    const end = queryAll<HTMLButtonElement>(mounted.container, 'button').find(
      (each) => each.textContent === 'End ride',
    );
    await act(async () => {
      end?.click();
      await Promise.resolve();
    });
    await settle();
    // #2349: End ride asks; a ride with nothing recorded ends on End ride, once (#2381).
    for (const answer of ['End ride'] as const) {
      await act(async () => {
        endRideAnswer(document, answer).click();
        await Promise.resolve();
      });
      await settle();
    }
    await act(async () => {
      arrive(RENDERER);
      await Promise.resolve();
    });
    await settle();
    expect(end).toBeDefined();
    expect(told).toEqual([]);
  });
});
