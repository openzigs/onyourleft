// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #2392, the owner's ruling of 2026-11-08 on #2362: **a Delivery round on a
 * realistic ride does not count its first house until the realistic world has
 * loaded, or has failed to load.** The stylised world is drawn while the set
 * arrives, so a round begun at the press could score or miss houses before the
 * town's buildings were there to see.
 *
 * The real `GameView`, the real round, HUD and announcer, driven as
 * `delivery-wiring.test.tsx` drives them: the doubles are the store behind
 * `GamePort`, the GL context, the clock, the platform's random source and the
 * renderer's `loadRealisticWorld`, which here is a promise the test settles.
 * What is read is what a rider reads (the HUD), what each drawn frame carried
 * and what the device kept.
 *
 * The rider rides past the window of the first house a round begun at the
 * press would have held, while the load is pending; so a round counting from
 * the press is red here as a miss on the HUD.
 *
 * And the owner's ruling of 2026-11-09: while the round waits, the HUD says
 * {@link TOWN_LOADING_TEXT} in its notices and its one region says it once,
 * and the notice goes when the round begins, however it begins.
 *
 * ⚠️ #4362 (the owner's ruling of 2026-12-14): a realistic ride now waits for
 * its world on a loading screen before anything starts, so the town is always
 * here when the ride begins and the round never waits on a ride. The cases
 * below hold #2392's promise in that shape: no round, score or sentence while
 * the town loads, and a round from the start once it is here.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { watts } from '@onyourleft/domain';

import { riderMassFor } from '../athlete/mass';
import { mount, queryAll, settle, settledWhen, type Mounted } from '../testing/mount';

import { DELIVERY_PROGRESS_STORAGE_KEY, readDeliveryProgress } from './delivery/delivery-progress';
import { deliveryTown } from './delivery/delivery-town-testing';
import { startDeliveryRide } from './delivery/ride-round';
import type { WeekProgress } from './delivery/round';
import { THROW_WINDOW_AFTER_METRES } from './delivery/throw';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import { endRideAnswer } from './end-ride-testing';
import { ANNOUNCEMENTS_STORAGE_KEY, DEFAULT_ANNOUNCEMENTS } from './hud/announce-preference';
import { TOWN_LOADING_TEXT } from './hud/delivery-announce';
import type { GameRenderer, SceneFrame } from './port';
import {
  FRAME_MS_REDUCE_ABOVE,
  REALISTIC_LADDER,
  REALISTIC_SETTLING_SAMPLES,
  SUSTAINED_SAMPLES,
  type QualitySettings,
} from './quality';
import { lineOffsetAt, racingLine } from './racing-line';
import { REALISTIC_WORLD_LEFT_NOTICE, type RealisticWorldOutcome } from './realistic-assets';
import { DEFAULT_RIDING_POSITION, rideConditionsFor } from './rider';
import { GameSimulation } from './simulation';
import { corridorOrigin } from './terrain';
import { NO_GAME_TRAINER, type GameTrainerPort } from './trainer-port';
import { writeRealisticWorldChoice } from './world-preference';
import { REALISTIC_LOADING_TEXT } from './realistic-start';

/** Every sentence the real announcer said, in order. */
const said = vi.hoisted((): string[] => []);
vi.mock('./hud/announce', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./hud/announce')>();
  return {
    ...actual,
    announce: (...args: Parameters<typeof actual.announce>) => {
      const heard = actual.announce(...args);
      if (heard.sentence !== undefined) said.push(heard.sentence);
      return heard;
    },
  };
});

/** Where the rider was each time `GameView` began a round. */
const begunAt = vi.hoisted((): number[] => []);
vi.mock('./delivery/ride-round', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./delivery/ride-round')>();
  return {
    ...actual,
    startDeliveryRide: (...args: Parameters<typeof actual.startDeliveryRide>) => {
      begunAt.push(args[0].riderDistance);
      return actual.startDeliveryRide(...args);
    },
  };
});

const town = deliveryTown('delivery-waits');
const ROUTE: RidableRoute = {
  id: 'delivery-waits',
  name: 'Town',
  profile: town.profile,
  attempts: 0,
};
const WEEK: WeekProgress = { day: 2, houses: 3, score: 4 };
const SEED = 7;
const FRAME_MS = 200;
const START_MS = 1_000_000;

let nowMs = START_MS;
let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;

const port: GamePort = {
  listRoutes: () => Promise.resolve([ROUTE]),
  loadGhost: () => Promise.resolve(undefined),
  loadWorldCorridor: () => Promise.resolve({ kind: 'ready' as const, corridor: town.corridor }),
  readSensors: () => ({
    rider: { power: watts(300), live: true, paired: true },
    cadence: { value: 88, live: true, paired: true },
    heartRate: { value: 142, live: true, paired: true },
  }),
};

/** A renderer whose realistic world arrives when the test settles {@link settleLoad}. */
function arrivingRenderer(
  frames: SceneFrame[],
  told: QualitySettings[] = [],
): {
  readonly renderer: GameRenderer;
  readonly settleLoad: (outcome: RealisticWorldOutcome | Error) => Promise<void>;
  readonly asked: () => boolean;
} {
  let resolve: ((outcome: RealisticWorldOutcome) => void) | undefined;
  let reject: ((error: Error) => void) | undefined;
  return {
    renderer: {
      loadRealisticWorld: () =>
        new Promise<RealisticWorldOutcome>((yes, no) => {
          resolve = yes;
          reject = no;
        }),
      create: () => ({
        hasContext: true,
        prepare: () => Promise.resolve(),
        render: (frame: SceneFrame) => {
          frames.push(frame);
        },
        setQuality: (settings: QualitySettings) => {
          told.push(settings);
        },
        setRiderKit: () => undefined,
        setSeason: () => undefined,
        resize: () => undefined,
        destroy: () => undefined,
      }),
    },
    settleLoad: async (outcome) => {
      await act(async () => {
        if (outcome instanceof Error) reject?.(outcome);
        else resolve?.(outcome);
        await Promise.resolve();
      });
      await settle();
    },
    asked: () => resolve !== undefined,
  };
}

beforeEach(() => {
  pending = [];
  nowMs = START_MS;
  said.length = 0;
  begunAt.length = 0;
  localStorage.clear();
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true }),
  );
  localStorage.setItem(DELIVERY_PROGRESS_STORAGE_KEY, JSON.stringify(WEEK));
  writeRealisticWorldChoice(localStorage, true);
  vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
    <T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = SEED;
      return array;
    },
  );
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

/** One animation frame, `ms` of wall clock after the last. */
async function pump(ms = FRAME_MS): Promise<void> {
  const due = pending;
  if (due.length === 0) throw new Error('the ride asked for no frame');
  pending = [];
  nowMs += ms;
  await act(async () => {
    for (const callback of due) callback(nowMs);
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

function buttonStarting(words: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find((button) =>
    (button.textContent ?? '').startsWith(words),
  );
}

/** The HUD's Delivery field by its label: its value and the phrase under it. */
function field(label: string): { readonly value: string; readonly detail: string } | undefined {
  const items = queryAll<HTMLElement>(mounted?.container ?? document, '.oyl-hud__field--delivery');
  const found = items.find((each) => (each.textContent ?? '').startsWith(label));
  if (found === undefined) return undefined;
  return {
    value: found.querySelector('.oyl-hud__value')?.firstChild?.textContent ?? '',
    detail: (found.querySelector('.oyl-hud__detail')?.textContent ?? '').trim(),
  };
}

function notices(): string {
  return mounted?.container.querySelector('.oyl-hud__notices')?.textContent ?? '';
}

/** The HUD's one live region: a polite `status`, and what it says now. */
function region(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-oyl-announcer="hud"]');
}

/** How many times the one region has said the town is loading. */
function loadingSaid(): number {
  return said.filter((text) => text === TOWN_LOADING_TEXT).length;
}

/** #2513: a frame a whole second long, so riding past a round's last house costs few frames. */
const LONG_FRAME_MS = 1000;

/**
 * #2513: how many frames of this file's ride carry the rider past the close of
 * the LAST house's window on a round begun at the start — the ride's own
 * simulation, built as `GameView` builds one, and the round's own pick —
 * where the round is over and nothing on the ride needs the realistic world.
 */
const FRAMES_PAST_LAST_HOUSE = framesPastHouse('last', LONG_FRAME_MS);

function framesPastHouse(which: 'first' | 'last', frameMs = FRAME_MS): number {
  const store = new Map([[DELIVERY_PROGRESS_STORAGE_KEY, JSON.stringify(WEEK)]]);
  const spy = vi
    .spyOn(globalThis.crypto, 'getRandomValues')
    .mockImplementation(<T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = SEED;
      return array;
    });
  const atPress = startDeliveryRide({
    buildings: town.buildings,
    profile: town.profile,
    origin: corridorOrigin(town.profile),
    riderDistance: 0,
    lineOffset: lineOffsetAt(racingLine(town.profile), 0),
    storage: { getItem: (key) => store.get(key) ?? null, setItem: () => undefined },
  });
  spy.mockRestore();
  const first = which === 'first' ? atPress?.throwTargets[0] : atPress?.throwTargets.at(-1);
  if (first === undefined) throw new Error('the town gave a press no round');
  const simulation = new GameSimulation({
    profile: town.profile,
    conditions: rideConditionsFor(riderMassFor(undefined).mass, DEFAULT_RIDING_POSITION),
  });
  for (let frame = 1; frame < 2_000; frame += 1) {
    simulation.advanceTo(START_MS + frame * frameMs, { power: watts(300), live: true });
    // Two metres on, so the round's own sweep of the frame is past it too.
    if (simulation.state.ride.distance > first.along + THROW_WINDOW_AFTER_METRES + 2) {
      return frame + 1;
    }
  }
  throw new Error('the ride never passed the house');
}

/**
 * The owner's tablet (2026-11-09): no trainer, and a ride that may stop if the
 * screen goes off, so the region's first sentence is "Keep the screen on…"
 * and the town's sentence, handed to the announcer beside it, waits behind
 * it for the window.
 */
const TABLET: GameTrainerPort = {
  readTrainer: () => NO_GAME_TRAINER,
  askForControlOnRide: () => Promise.resolve(),
  workoutRescue: () => undefined,
  recordingMayStop: () => true,
  gameRideEnded: () => undefined,
  rideMovingSeconds: () => undefined,
  watchRide: () => () => undefined,
};

/**
 * #4362: a realistic ride's held frames, at the press's instant, until the
 * ride has started — so the frames a case pumps after it are the ride's own.
 */
async function started(): Promise<void> {
  // #4709: the town is planned on the loading screen a slice a task, so the
  // loop's first frame is asked for some tasks after the world has loaded.
  await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
  for (
    let held = 0;
    held < 10 && (mounted?.container.textContent ?? '').includes(REALISTIC_LOADING_TEXT);
    held += 1
  ) {
    await pump(0);
    await settle();
  }
}

/** Mount the game with a round on and the realistic world chosen, and press Ride. */
async function pressRide(
  renderer: GameRenderer,
  load: () => Promise<GameRenderer> = () => Promise.resolve(renderer),
  trainer?: GameTrainerPort,
  delivery = true,
): Promise<void> {
  mounted = await mount(
    <GameView
      port={port}
      renderer={load}
      trainer={trainer}
      now={() => nowMs}
      delivery={delivery}
    />,
  );
  await settle();
  await clickThrough(buttonStarting('Ride '));
}

describe('a Delivery round waits for the realistic town before counting a house — #2392', () => {
  // ⚠️ #4362 moved the wait in front of the ride: a realistic ride waits for
  // its town on the loading screen, before it is built, so no round can begin
  // — and no house be scored or missed — in a stylised world drawn while the
  // town arrives. What #2392 asked is still asked here, of the new shape.

  it('scores and misses nothing while the town loads — there is no ride — then counts from the start', async () => {
    const drawn: SceneFrame[] = [];
    const arriving = arrivingRenderer(drawn);
    await pressRide(arriving.renderer);
    // Non-vacuity: the load was asked for.
    expect(arriving.asked()).toBe(true);
    // No round while it loads: none begun, no HUD, nothing drawn, nothing said.
    expect(pending).toEqual([]);
    expect(begunAt).toEqual([]);
    expect(field('Houses')).toBeUndefined();
    expect(drawn).toEqual([]);
    expect(mounted?.container.textContent).toContain(REALISTIC_LOADING_TEXT);

    await arriving.settleLoad({ loaded: true });
    await started();
    for (let index = 0; index < 3; index += 1) await pump();
    await settle();
    // Begun once, where the ride starts, in the town.
    expect(begunAt).toEqual([0]);
    expect(field('Houses')).toEqual({
      value: String(WEEK.houses),
      detail: '0\u00a0delivered, 0\u00a0missed',
    });
    expect(mounted?.container.querySelector('[aria-label="Throw a parcel"]')).not.toBeNull();
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((frame) => (frame.delivery?.markers.length ?? 0) > 0)).toBe(true);
    // The town was never loading on a ride, so it was never said to be.
    expect(notices()).not.toContain(TOWN_LOADING_TEXT);
    expect(loadingSaid()).toBe(0);

    // A ride ended now has passed no house of its round, so the week is as it was.
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    expect(readDeliveryProgress(localStorage)).toEqual(WEEK);
  });

  it.each([
    ['fails', { loaded: false, offline: true, detail: 'offline' }],
    ['rejects', new Error('the set could not be read')],
  ] as const)(
    'begins the round at the press in the stylised world the ride falls back to when the load %s',
    async (_how, outcome) => {
      const drawn: SceneFrame[] = [];
      const arriving = arrivingRenderer(drawn);
      await pressRide(arriving.renderer);
      expect(begunAt).toEqual([]);
      await arriving.settleLoad(outcome);
      // D-7's fallback is said, and the round is ridden in that world from the start.
      expect(notices().length).toBeGreaterThan(0);
      expect(notices()).not.toContain(TOWN_LOADING_TEXT);
      for (let index = 0; index < 3; index += 1) await pump();
      await settle();
      expect(begunAt).toEqual([0]);
      expect(field('Houses')).toEqual({
        value: String(WEEK.houses),
        detail: '0\u00a0delivered, 0\u00a0missed',
      });
      expect(drawn.at(-1)?.delivery?.markers.length).toBeGreaterThan(0);
    },
  );

  it('begins the round when the renderer module itself fails to load', async () => {
    const arriving = arrivingRenderer([]);
    await pressRide(arriving.renderer, () => Promise.reject(new Error('three did not arrive')));
    for (let index = 0; index < 3; index += 1) await pump();
    await settle();
    expect(begunAt).toHaveLength(1);
    expect(field('Houses')?.value).toBe(String(WEEK.houses));
    expect(notices()).not.toContain(TOWN_LOADING_TEXT);
  });

  it('never says the town is loading on the owner’s tablet, whose first sentence is the screen’s', async () => {
    // The tablet's ride (2026-11-09): no trainer, and a ride that may stop if
    // the screen goes off. Until #4362 the town's sentence waited behind the
    // screen's and was said after the round had begun.
    const arriving = arrivingRenderer([]);
    await pressRide(arriving.renderer, undefined, TABLET);
    await arriving.settleLoad({ loaded: true });
    await started();
    for (let index = 0; index < 30; index += 1) {
      await pump();
      expect(region()?.textContent).not.toBe(TOWN_LOADING_TEXT);
    }
    await settle();
    expect(said[0]).toBe('Keep the screen on: your ride may stop without it.');
    expect(begunAt).toEqual([0]);
    expect(field('Houses')?.value).toBe(String(WEEK.houses));
    expect(said).not.toContain(TOWN_LOADING_TEXT);
  });

  it('begins the round at the press on a ride in the standard world, which loads nothing', async () => {
    writeRealisticWorldChoice(localStorage, false);
    const arriving = arrivingRenderer([]);
    await pressRide(arriving.renderer);
    expect(arriving.asked()).toBe(false);
    expect(begunAt).toEqual([0]);
    expect(notices()).not.toContain(TOWN_LOADING_TEXT);
    for (let index = 0; index < 5; index += 1) await pump();
    await settle();
    expect(field('Houses')?.value).toBe(String(WEEK.houses));
    // A ride that loads no town never says it is loading one.
    expect(notices()).not.toContain(TOWN_LOADING_TEXT);
    expect(said).not.toContain(TOWN_LOADING_TEXT);
  });
});

/**
 * #2513: the owner's tablet showed "Next house 0 ft on the right" beside an
 * empty verge. A round's houses are the town's mapped buildings, which only
 * the realistic world draws (`three-renderer.ts` §`updateMapped`), and a slow
 * device used to step out of realism mid-round for the stylised world, which
 * draws none of them. While a round runs, the ladder now holds realism's floor.
 */
describe('a Delivery round holds the realistic world while it runs — #2513', () => {
  /** A frame slower than the ladder allows, by the pacer's own sample. */
  const SLOW_MS = FRAME_MS_REDUCE_ABOVE + 5;
  /**
   * The swap's frames, then one whole run of slow ones a realistic rung and
   * one more: one more than leaving realism takes (#3282's five rungs).
   */
  const SLOW_FRAMES =
    REALISTIC_SETTLING_SAMPLES + (REALISTIC_LADDER.length + 1) * SUSTAINED_SAMPLES;

  it('steps down to realism’s floor and stays there, its houses still drawn and counted', async () => {
    const drawn: SceneFrame[] = [];
    const told: QualitySettings[] = [];
    const arriving = arrivingRenderer(drawn, told);
    await pressRide(arriving.renderer);
    await arriving.settleLoad({ loaded: true });
    await started();
    for (let index = 0; index < SLOW_FRAMES; index += 1) await pump(SLOW_MS);
    await settle();
    // Non-vacuity: the round is running, and the ladder did step down.
    expect(begunAt).toHaveLength(1);
    expect(Number(field('Houses')?.value)).toBeGreaterThan(0);
    expect(told).toContain(REALISTIC_LADDER[1]);
    // It never left: every rung it was told is a realistic one, and nothing said it left.
    expect(told.every((each) => each.world === 'realistic')).toBe(true);
    expect(notices()).not.toContain(REALISTIC_WORLD_LEFT_NOTICE);
    expect(drawn.at(-1)?.delivery?.markers.length).toBeGreaterThan(0);
  });

  it('leaves realism as an ordinary ride does once its round is over, and not before', async () => {
    const told: QualitySettings[] = [];
    const arriving = arrivingRenderer([], told);
    await pressRide(arriving.renderer);
    await arriving.settleLoad({ loaded: true });
    await started();
    // Every frame here is slow (a second, over the ladder's limit), so the
    // ladder sits at realism's floor, held there by the round, until the last
    // house is passed and missed; then it leaves on the next slow frame.
    let leftWith: string | undefined;
    const ride = async (frames: number, ms: number): Promise<void> => {
      for (let index = 0; index < frames; index += 1) {
        await pump(ms);
        if (leftWith === undefined && told.some((each) => each.world === 'stylised')) {
          leftWith = field('Houses')?.value;
        }
      }
    };
    await ride(FRAMES_PAST_LAST_HOUSE, LONG_FRAME_MS);
    await ride(REALISTIC_LADDER.length * SUSTAINED_SAMPLES, SLOW_MS);
    await settle();
    expect(begunAt).toEqual([0]);
    expect(field('Houses')).toEqual({
      value: '0',
      detail: `0\u00a0delivered, ${String(WEEK.houses)}\u00a0missed`,
    });
    expect(told.at(-1)?.world).toBe('stylised');
    expect(notices()).toContain(REALISTIC_WORLD_LEFT_NOTICE);
    // It left with no house left on the round, never while one was.
    expect(leftWith).toBe('0');
  });

  it('leaves realism on the same frames on a ride with no round — the control', async () => {
    const told: QualitySettings[] = [];
    const arriving = arrivingRenderer([], told);
    await pressRide(arriving.renderer, undefined, undefined, false);
    await arriving.settleLoad({ loaded: true });
    await started();
    for (let index = 0; index < SLOW_FRAMES; index += 1) await pump(SLOW_MS);
    await settle();
    expect(begunAt).toEqual([]);
    expect(told.at(-1)?.world).toBe('stylised');
    expect(notices()).toContain(REALISTIC_WORLD_LEFT_NOTICE);
  });
});
