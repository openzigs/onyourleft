// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #2663: **the realistic world is never drawn into a shown frame before the
 * view has been prepared with it.** A realistic ride draws the stylised world
 * while the realistic set arrives (#475), and a lap race counts down ten
 * seconds from the press (#2546), so on the tablet the set lands inside the
 * countdown or just after Go. Until #2663 the swap's next frame was drawn at
 * once, and three linked the realistic world's programs and uploaded its
 * textures inside that one frame — `quality.ts` §`REALISTIC_SETTLING_SAMPLES`
 * said so — which is the 1.5–3 s frame the owner's tablet logged around a lap
 * race's start. Now the arrival unprepares the view, the next frame the loop
 * builds is the one it is prepared with (#547's order), and nothing is drawn
 * until that `prepare` settles.
 *
 * ⚠️ **Since #4362 there is no arrival inside a countdown.** A realistic
 * ride waits for its world on a loading screen; the view is built holding it
 * and prepared with the ride's first frame, and the ride — the countdown
 * among it — starts only once that prepare has settled. #2663's guarantee is
 * read here in that shape.
 *
 * The real `GameView`, the real lap race, simulation and HUD. The doubles are
 * the store behind `GamePort`, the GL context and the clock, and the
 * renderer: its `loadRealisticWorld` and every `prepare` are promises the test
 * settles, and its view writes down, in order, every call `GameView` makes on
 * it. What is read is that order — the one a real view would draw in.
 *
 * ⚠️ What this cannot say: how long a real `prepare` of the realistic world
 * takes, or that it leaves the next frames cheap. The browser gate's
 * realistic describe measures that (`game.browser.spec.ts` §"#2663"), and only
 * the tablet's moving-ride frame check measures the stall itself.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, watts } from '@onyourleft/domain';

import { mount, queryAll, settle, type Mounted } from '../testing/mount';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { LapRaceChoice } from './lap-race/choice';
import { LAP_RACE_COUNTDOWN_MS } from './lap-race/ride-race';
import type { GameRenderer } from './port';
import type { QualitySettings } from './quality';
import type { RealisticWorldOutcome } from './realistic-assets';
import { REALISTIC_LOADING_TEXT } from './realistic-start';
import { RACE_TEXT } from './room-ride';
import { circuitRoute } from './route-fixtures-testing';
import { writeRealisticWorldChoice } from './world-preference';

/** A loop of about 250 m, as `lap-race-countdown-wiring.test.tsx` rides. */
const CIRCUIT = circuitRoute(40, () => 0);
const ROUTE: RidableRoute = { id: 'lap-race', name: 'Race loop', profile: CIRCUIT, attempts: 0 };
const RACE: LapRaceChoice = { laps: 2, bots: 3, tier: 'hard', itemsOn: true };

const FRAME_MS = 100;
const START_MS = 1_000_000;

/** One call `GameView` made on the view, in the order it made them. */
type Call =
  | { readonly kind: 'prepare'; readonly world: QualitySettings['world'] }
  | { readonly kind: 'render'; readonly world: QualitySettings['world'] }
  | { readonly kind: 'setQuality'; readonly world: QualitySettings['world'] };

let nowMs = START_MS;
let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;

const port: GamePort = {
  listRoutes: () => Promise.resolve([ROUTE]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(250), live: true, paired: true },
    cadence: { value: 88, live: true, paired: true },
    heartRate: { value: 142, live: true, paired: true },
  }),
};

/**
 * A renderer whose realistic world arrives when the test says, and whose
 * view's every `prepare` settles when the test says. The view draws the world
 * its last `setQuality` asked for once the set has arrived — `three-renderer.ts`
 * §`#applyWorld` — and the stylised world before then, so each call records the
 * world a real view would be drawing at that moment.
 */
function arrivingRenderer(calls: Call[]): {
  readonly renderer: GameRenderer;
  readonly arrive: () => Promise<void>;
  /** Settles the oldest `prepare` still in flight. */
  readonly settlePrepare: () => Promise<void>;
  readonly preparesInFlight: () => number;
} {
  let resolveLoad: ((outcome: RealisticWorldOutcome) => void) | undefined;
  let loaded = false;
  let asked: QualitySettings['world'] = 'stylised';
  const prepares: (() => void)[] = [];
  const drawing = (): QualitySettings['world'] =>
    loaded && asked === 'realistic' ? 'realistic' : 'stylised';
  return {
    renderer: {
      loadRealisticWorld: () =>
        new Promise<RealisticWorldOutcome>((resolve) => {
          resolveLoad = (outcome) => {
            loaded = outcome.loaded;
            resolve(outcome);
          };
        }),
      create: (_canvas, settings) => {
        asked = settings.world;
        return {
          hasContext: true,
          prepare: () => {
            calls.push({ kind: 'prepare', world: drawing() });
            return new Promise<void>((resolve) => {
              prepares.push(resolve);
            });
          },
          render: () => {
            calls.push({ kind: 'render', world: drawing() });
          },
          setQuality: (settings: QualitySettings) => {
            asked = settings.world;
            calls.push({ kind: 'setQuality', world: drawing() });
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
    settlePrepare: async () => {
      const resolve = prepares.shift();
      if (resolve === undefined) throw new Error('no prepare is in flight');
      await act(async () => {
        resolve();
        await Promise.resolve();
      });
    },
    preparesInFlight: () => prepares.length,
  };
}

beforeEach(() => {
  pending = [];
  nowMs = START_MS;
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
  vi.restoreAllMocks();
  localStorage.clear();
});

/** `count` animation frames, {@link FRAME_MS} of wall clock apart. */
async function pump(count = 1): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    const due = pending;
    if (due.length === 0) throw new Error('the ride asked for no frame');
    pending = [];
    nowMs += FRAME_MS;
    await act(async () => {
      for (const callback of due) callback(nowMs);
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

/** Mounts a game ride with a solo lap race on the realistic world, and presses *Ride*. */
async function rideARace(renderer: GameRenderer): Promise<HTMLElement> {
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
  return mounted.container;
}

/** The calls made after the first call that matches `match`. */
function after(calls: readonly Call[], match: Call): readonly Call[] {
  const at = calls.findIndex((each) => each.kind === match.kind && each.world === match.world);
  if (at < 0) throw new Error(`no ${match.kind} of the ${match.world} world was made`);
  return calls.slice(at + 1);
}

/** What the HUD's *Race* notice says. */
function raceNotice(root: ParentNode): string {
  return root.querySelector('.oyl-hud__race')?.textContent ?? '';
}

describe('a realistic lap race starts its countdown only once its world is prepared — #2663, #4362', () => {
  it('draws nothing until a prepare of the realistic world has settled, and then draws it', async () => {
    const calls: Call[] = [];
    const { renderer, arrive, settlePrepare } = arrivingRenderer(calls);
    const root = await rideARace(renderer);
    // #4362: the ride waits on its loading screen; no view, no frame.
    expect(calls).toEqual([]);
    expect(root.textContent).toContain(REALISTIC_LOADING_TEXT);
    await arrive();
    // The view is handed the realistic world before its first frame…
    expect(calls).toEqual([{ kind: 'setQuality', world: 'realistic' }]);

    // …so the first frame is the one it is prepared with, and no frame is
    // drawn while that prepare is in flight — however long it takes.
    await pump(20);
    expect(calls[1]).toEqual({ kind: 'prepare', world: 'realistic' });
    expect(calls.filter((each) => each.kind === 'render')).toEqual([]);
    // Asked once, not once a frame.
    expect(calls.filter((each) => each.kind === 'prepare')).toHaveLength(1);
    // And the race has not started counting: two seconds held are not two
    // seconds of its ten.
    expect(raceNotice(root)).not.toContain(RACE_TEXT.counting(9));
    expect(raceNotice(root)).not.toContain(RACE_TEXT.counting(8));
    expect(root.textContent).toContain(REALISTIC_LOADING_TEXT);

    // Once it settles the ride starts, and the realistic world is drawn, every frame.
    await settlePrepare();
    await pump(4);
    expect(root.textContent).not.toContain(REALISTIC_LOADING_TEXT);
    expect(
      after(calls, { kind: 'prepare', world: 'realistic' }).filter((each) => each.kind === 'render')
        .length,
    ).toBeGreaterThan(0);
    expect(calls.every((each) => each.world === 'realistic')).toBe(true);
    expect(raceNotice(root)).toContain(RACE_TEXT.counting(10));
  });

  it('counts the whole countdown on the ride’s frames after the world is prepared', async () => {
    const calls: Call[] = [];
    const { renderer, arrive, settlePrepare } = arrivingRenderer(calls);
    const root = await rideARace(renderer);
    await arrive();
    // Three seconds of held frames, while the prepare runs.
    await pump(30);
    await settlePrepare();
    // The frames until the ride has started, at most a few.
    for (
      let frame = 0;
      frame < 5 && (root.textContent ?? '').includes(REALISTIC_LOADING_TEXT);
      frame += 1
    ) {
      await pump();
    }
    expect(root.textContent).not.toContain(REALISTIC_LOADING_TEXT);
    // Every second of the countdown is still to come: none was spent held.
    const notices: string[] = [];
    for (let frame = 0; frame < LAP_RACE_COUNTDOWN_MS / FRAME_MS + 2; frame += 1) {
      await pump();
      notices.push(raceNotice(root));
    }
    expect(notices.slice(0, 5).every((each) => each.includes(RACE_TEXT.counting(10)))).toBe(true);
    expect(notices.some((each) => each.includes(RACE_TEXT.counting(1)))).toBe(true);
    expect(notices.at(-1)).toContain(RACE_TEXT.go);
    // Three seconds before its end, nothing said Go.
    const early = notices.slice(0, (LAP_RACE_COUNTDOWN_MS - 3_000) / FRAME_MS);
    expect(early.some((each) => each.includes(RACE_TEXT.go))).toBe(false);
  });
});
