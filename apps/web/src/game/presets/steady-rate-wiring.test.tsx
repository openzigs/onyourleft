// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #5006 through the real game: which rides are drawn at a steady 30, and that
 * nothing but the picture knows. A ride on the Central Park loop in the
 * realistic world is; the same ride in the stylised world, chosen or fallen
 * back to, a lap race on it, alone or in a room, a ride on any other route and
 * a capture are drawn as often as they were.
 *
 * The real `GameView`, `GameSimulation`, gradient driver and writer, pacer and
 * ladder, on a 60 Hz display's animation frames. Read back from the refreshes
 * the view was asked to draw on, and from every call the ride made of the
 * trainer port, which is its only way to a trainer and to the recording.
 *
 * ⚠️ **A synthetic loop under the shipped file's id**, for
 * `presets-wiring.test.tsx`' reason (ADR 0112 D-6.4), made a card by the real
 * `presetCards`, which is where the property is.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, watts } from '@onyourleft/domain';

import { installCaptureClock } from '../../../tools/capture/capture-clock';
import { roomPortOver } from '../../net/room-port';
import type { RoomsPort } from '../../net/rooms-port';
import { lapFrameRider, ManualClock, ScriptedRoom } from '../../net/testing';
import { mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { CAPTURE_MODE, type CaptureTarget } from '../capture-scene';
import { GameView, type GamePort, type GameViewProps } from '../GameView';
import type { GameRenderer } from '../port';
import { FRAME_MS_REDUCE_ABOVE, type QualitySample, type QualitySettings } from '../quality';
import type { SceneInput } from '../scene';
import type { PresetCard } from '../StageChooser';
import { gameTrainerPortOver, type GameTrainerPort } from '../trainer-port';
import { writeRealisticWorldChoice } from '../world-preference';
import { fixtureLoopFile } from './fixture-testing';
import { parsePresetFile } from './preset-file';
import { presetCards } from './presets';

const REFRESH_MS = 1000 / 60;

/** Each picture's input, and the instant it was drawn at. */
const inputs: { readonly at: number; readonly input: SceneInput }[] = [];
vi.mock('../scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scene')>();
  return {
    ...actual,
    sceneFrame: (input: SceneInput) => {
      inputs.push({ at: nowMs, input });
      return actual.sceneFrame(input);
    },
  };
});

/** What the loop fed the realistic ladder, a sample a picture. */
const fed: QualitySample[] = [];
vi.mock('../quality', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../quality')>();
  return {
    ...actual,
    nextWorldQuality: (...args: Parameters<typeof actual.nextWorldQuality>) => {
      fed.push(args[1]);
      return actual.nextWorldQuality(...args);
    },
  };
});

const cardOf = (id: string): PresetCard =>
  presetCards(parsePresetFile(fixtureLoopFile(id, 'A Loop')))[0] as PresetCard;
const LOOP = cardOf('central-park');
const OTHER = cardOf('bbb-loop');

let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;
let nowMs = 0;
let clock = new ManualClock();
let rendered = 0;
let rung: QualitySettings | undefined;

function renderer(loaded = true): GameRenderer {
  return {
    loadRealisticWorld: () =>
      Promise.resolve(loaded ? { loaded } : { loaded, offline: false, detail: 'no files' }),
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
}

beforeEach(() => {
  inputs.length = 0;
  fed.length = 0;
  pending = [];
  nowMs = 10_000;
  clock = new ManualClock();
  rendered = 0;
  rung = undefined;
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
  vi.unstubAllEnvs();
  localStorage.clear();
  globalThis.location.hash = '';
  delete (globalThis as CaptureTarget).__oylCapture;
});

const text = (): string => mounted?.container.textContent ?? '';
const riding = (): boolean => mounted?.container.querySelector('.oyl-game--riding') !== null;

async function until(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) await settle();
  expect(condition()).toBe(true);
}

async function press(label: RegExp): Promise<void> {
  const button = queryAll<HTMLButtonElement>(mounted?.container ?? document.body, 'button').find(
    (each) => label.test(each.textContent),
  );
  expect(button, String(label)).toBeDefined();
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
  await settle();
}

/** One animation frame, `ms` after the last. */
async function frame(ms = REFRESH_MS): Promise<void> {
  const due = pending;
  pending = [];
  nowMs += ms;
  await clock.advance(ms);
  await act(async () => {
    for (const callback of due) callback(nowMs);
    await Promise.resolve();
  });
}

/** Which of the next `count` refreshes were drawn on, by how many apart they are. */
async function drawnApart(count = 60): Promise<ReadonlySet<number>> {
  const on: number[] = [];
  for (let refresh = 0; refresh < count; refresh += 1) {
    const before = rendered;
    await frame();
    if (rendered > before) on.push(refresh);
  }
  expect(on.length).toBeGreaterThan(count / 4);
  return new Set(on.slice(1).map((refresh, index) => refresh - (on[index] ?? 0)));
}

interface Ride {
  readonly loaded?: boolean;
  readonly props?: Partial<GameViewProps>;
}

function port(card: PresetCard): GamePort {
  return {
    listRoutes: () => Promise.resolve([]),
    listPresets: () => Promise.resolve([card]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(230 + 60 * Math.sin(nowMs / 900)), live: true, paired: true },
      cadence: { value: 88, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
}

async function open(card: PresetCard, { loaded, props }: Ride = {}): Promise<void> {
  mounted = await mount(
    <GameView
      port={port(card)}
      renderer={() => Promise.resolve(renderer(loaded))}
      now={() => nowMs}
      riderMass={kilograms(72)}
      {...props}
    />,
  );
  await until(() => !text().includes('Loading your routes'));
}

/** A ride on `card`, past the frames that load and settle its world. */
async function ride(card: PresetCard, how: Ride = {}): Promise<void> {
  await open(card, how);
  await press(/^Ride /);
  await until(riding);
  for (let tries = 0; tries < 20 && rendered === 0; tries += 1) {
    await frame();
    await settle();
  }
  expect(rendered).toBeGreaterThan(0);
}

describe('a ride drawn at a steady 30 — #5006', () => {
  it('is one on the Central Park loop in the realistic world: every second refresh, whatever its rung', async () => {
    await ride(LOOP);
    expect(rung?.world).toBe('realistic');
    expect(rung?.frameCap).toBe(Number.POSITIVE_INFINITY);
    expect(await drawnApart()).toEqual(new Set([2]));
  });

  it('tells the ladder how long a picture’s frame took and how long it stood, once a picture', async () => {
    await ride(LOOP);
    await drawnApart(10);
    fed.length = 0;
    await drawnApart(20);
    expect(fed).toHaveLength(10);
    for (const { frameMs, stoodMs, late } of fed) {
      expect(frameMs).toBeCloseTo(REFRESH_MS, 6);
      expect(stoodMs).toBeCloseTo(2 * REFRESH_MS, 6);
      expect(late).toBe(false);
    }
    // And that one was late, where it stood for three.
    for (const refreshes of [1, 2, 1, 2]) await frame(refreshes * REFRESH_MS);
    expect(fed.some(({ late }) => late === true)).toBe(true);
  });

  it('is not one on another built-in route', async () => {
    await ride(OTHER);
    expect(rung?.world).toBe('realistic');
    expect(await drawnApart()).toEqual(new Set([1]));
  });

  it('is not one in the stylised world, chosen or landed in for want of the other', async () => {
    writeRealisticWorldChoice(localStorage, false);
    await ride(LOOP);
    expect(rung?.world).toBe('stylised');
    expect(await drawnApart()).toEqual(new Set([1]));
    mounted?.unmount();
    rendered = 0;
    pending = [];
    writeRealisticWorldChoice(localStorage, true);
    await ride(LOOP, { loaded: false });
    expect(rung?.world).toBe('stylised');
    expect(await drawnApart()).toEqual(new Set([1]));
  });

  it('is at the display’s rate again once it falls back to the stylised world, at the top of its ladder', async () => {
    await ride(LOOP);
    for (let count = 0; rung?.world === 'realistic' && count < 400; count += 1) {
      await frame(FRAME_MS_REDUCE_ABOVE + 15);
    }
    expect(rung?.world).toBe('stylised');
    expect(rung?.frameCap).toBe(Number.POSITIVE_INFINITY);
    expect(await drawnApart()).toEqual(new Set([1]));
  });

  it('is not a lap race on the loop, from its line on', async () => {
    await ride(LOOP, {
      props: { lapRace: { laps: 2, bots: 3, tier: 'hard', itemsOn: true } },
    });
    expect(rung?.world).toBe('realistic');
    expect(await drawnApart(30)).toEqual(new Set([1]));
    // Past the countdown, and racing.
    for (let count = 0; count < 12; count += 1) await frame(500);
    expect(await drawnApart()).toEqual(new Set([1]));
  });
});

/** A room on the loop, made on the panel, whose rides are the scripted room's. */
async function rideInRoom(room: ScriptedRoom): Promise<void> {
  const rooms: RoomsPort = {
    create: (request) =>
      Promise.resolve({
        kind: 'created',
        room: {
          roomId: 'room-1',
          kind: request.kind,
          ridingPosition: request.ridingPosition,
          drafting: request.drafting,
          code: 'ABCDE-FGHJK-MNPQR',
          madeIt: true,
          profile: request.route.profile,
          routeSha256: 'a'.repeat(64),
          builtInCourse: request.route.id,
        },
      }),
    join: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    listPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-public-rooms' }),
    joinPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    start: () => Promise.resolve({ kind: 'started' }),
    results: () => Promise.resolve({ kind: 'unreachable' }),
    blockRider: () => Promise.resolve({ kind: 'unreachable' }),
    noticePage: () => undefined,
  };
  await open(LOOP, {
    props: {
      rooms,
      room: roomPortOver((mass) => room.link(mass), {
        timers: clock,
        now: () => nowMs,
        wallNow: clock.wallNow,
      }),
    },
  });
  await press(/^Make a room$/);
  await press(/^Ride in the room$/);
  await until(riding);
  for (let tries = 0; tries < 20 && rendered === 0; tries += 1) {
    await frame();
    await settle();
  }
}

describe('a room on the loop — #5006', () => {
  it('is held at 30 as a ride alone is, and a lap race in one is not, on its line or racing', async () => {
    const plain = new ScriptedRoom();
    await rideInRoom(plain);
    await act(async () => {
      plain.accept();
      plain.welcome(0);
      await Promise.resolve();
    });
    expect(rung?.world).toBe('realistic');
    expect(await drawnApart()).toEqual(new Set([2]));
    mounted?.unmount();
    rendered = 0;
    pending = [];
    clock = new ManualClock();

    const race = new ScriptedRoom();
    await rideInRoom(race);
    await act(async () => {
      race.accept();
      race.welcome(0, 'race', 'off', { laps: 2, items: 'on' });
      await Promise.resolve();
    });
    // The frame that hears the room is a lap race is still a held one.
    await frame();
    expect(await drawnApart(30)).toEqual(new Set([1]));
    await act(async () => {
      race.frame(0, [lapFrameRider(0, 0, { held: 'none', offsetMetres: 0, lane: 1 }, 0)]);
      await Promise.resolve();
    });
    expect(await drawnApart(30)).toEqual(new Set([1]));
  });
});

describe('a capture on the loop — #5006', () => {
  it('draws every frame of its stepped clock, sixty to the second and a millisecond apart', async () => {
    vi.stubEnv('MODE', CAPTURE_MODE);
    let handle = 0;
    const target = {
      performance: { now: () => 0 },
      Date,
      requestAnimationFrame: () => (handle += 1),
      cancelAnimationFrame: () => undefined,
      setTimeout: (handler: unknown, ms?: number) =>
        setTimeout(handler as () => void, ms) as unknown as number,
      clearTimeout: (id?: number) => {
        clearTimeout(id);
      },
      setInterval: (handler: unknown, ms?: number) =>
        setInterval(handler as () => void, ms) as unknown as number,
      clearInterval: (id?: number) => {
        clearInterval(id);
      },
    };
    const stepped = installCaptureClock(target);
    vi.stubGlobal('requestAnimationFrame', target.requestAnimationFrame);
    vi.stubGlobal('cancelAnimationFrame', target.cancelAnimationFrame);
    globalThis.location.hash = '#/game?capture=park';
    await open(LOOP, { props: { now: () => target.performance.now() } });
    stepped.hold();
    await press(/^Ride /);
    const drawn = (): number => (globalThis as CaptureTarget).__oylCapture?.drawn ?? 0;
    for (let tries = 0; tries < 40 && drawn() === 0; tries += 1) {
      await act(async () => {
        stepped.frame();
        await Promise.resolve();
      });
      await settle();
    }
    expect(drawn()).toBeGreaterThan(0);
    expect(rung?.world).toBe('realistic');
    const before = drawn();
    let at = 1_000;
    for (let step = 1; step <= 40; step += 1) {
      at += step <= 20 ? REFRESH_MS : 1;
      await act(async () => {
        stepped.stepTo(at);
        await Promise.resolve();
      });
    }
    expect(drawn() - before).toBe(40);
  });
});

/** Every call a ride makes of the trainer port, with the ride's clock at it. */
function told(): { readonly calls: unknown[][]; readonly trainer: GameTrainerPort } {
  const calls: unknown[][] = [];
  const real = gameTrainerPortOver({
    getSnapshot: () => ({
      trainer: { paired: true, controllable: true, canSimulate: true, hasControl: true },
      workout: undefined,
    }),
    simulationControl: () => ({
      setSimulationParameters: (parameters) => {
        calls.push([nowMs, 'write', parameters]);
        return Promise.resolve();
      },
      letGo: () => Promise.resolve({ kind: 'stopped' as const }),
    }),
    requestTrainerControl: () => Promise.resolve(),
    noteGameRideEnded: () => undefined,
    subscribe: () => () => undefined,
  });
  const note =
    (name: string) =>
    (...args: unknown[]): undefined => {
      calls.push([nowMs, name, ...args]);
    };
  return {
    calls,
    trainer: {
      ...real,
      gameRideBegan: note('gameRideBegan'),
      gameRideEnded: note('gameRideEnded'),
      rodeRoute: note('rodeRoute'),
      soloDraftStepped: note('soloDraftStepped'),
      courseLine: note('courseLine'),
      recordGameRide: () => {
        note('recordGameRide')();
        return Promise.resolve(true);
      },
    },
  };
}

interface Rode {
  readonly calls: readonly unknown[][];
  readonly pictures: ReadonlyMap<number, SceneInput>;
}

/** Four seconds of `card`, from the press to the end of the ride. */
async function rode(card: PresetCard): Promise<Rode> {
  const { calls, trainer } = told();
  await ride(card, { props: { trainer } });
  for (let refresh = 0; refresh < 240; refresh += 1) await frame();
  mounted?.unmount();
  mounted = undefined;
  return { calls, pictures: new Map(inputs.map(({ at, input }) => [at, input])) };
}

/** The held ride, ridden once by the first case that asks (#2524's way: no case pays for two). */
let heldRide: Promise<Rode> | undefined;
const held = (): Promise<Rode> => (heldRide ??= rode(LOOP));

describe('what a ride drawn at 30 leaves alone — #5006', () => {
  it('has a ride that writes the trainer, names its route to the recording on every refresh, and is drawn on half of them', async () => {
    const { calls, pictures } = await held();
    const said = (name: string): number => calls.filter((call) => call[1] === name).length;
    expect(said('write')).toBeGreaterThan(1);
    expect(said('rodeRoute')).toBeGreaterThanOrEqual(240);
    expect([said('recordGameRide'), said('gameRideBegan'), said('gameRideEnded')]).toEqual([
      1, 1, 1,
    ]);
    // The lap line at the start, and the way round it once a second.
    expect(said('courseLine')).toBeGreaterThan(3);
    expect(pictures.size).toBeGreaterThan(110);
    expect(pictures.size).toBeLessThan(130);
  });

  it('writes the trainer and the recording the same at the same instants, and turns the cranks the same', async () => {
    const steady = await held();
    nowMs = 10_000;
    inputs.length = 0;
    const free = await rode({ ...LOOP, steady: false });
    expect(free.pictures.size).toBeGreaterThan(230);
    // Every call, with its instant: the trainer's writes, the route the
    // recording is of on every refresh, the lap line, the start and the end.
    expect(steady.calls).toEqual(free.calls);
    // And the ride and its cranks in every picture the held one drew.
    for (const [at, picture] of steady.pictures) {
      const same = free.pictures.get(at);
      expect(picture.state.ride).toEqual(same?.state.ride);
      expect(picture.crankAngle).toBe(same?.crankAngle);
    }
  });
});
