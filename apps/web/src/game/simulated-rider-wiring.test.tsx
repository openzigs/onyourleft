// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #1992's wiring: the simulated rider, switched on as a developer switches it
 * on — `#/game?simulate=…` — and ridden through the real `GameView`, the real
 * picker, the real `GameSimulation` and the real scene. What is read back is
 * where the rider was drawn, what world was drawn around them, what the HUD
 * says, what a **trainer** was handed, what the **store** kept and what a
 * **room** was asked.
 *
 * Built in the style of `trainer-wiring.test.tsx` (#362): the only doubles
 * are the store behind `GamePort`, the GL context and the clock, and the last
 * block rides a real ride controller against the #44 simulator's FTMS
 * machine, with a real store and a scripted room underneath.
 *
 * ⚠️ Every route here is synthetic: a straight line north from 0° 0°.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  beatsPerMinute,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  kilograms,
  routeProfile,
  seconds,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';
import { decodeGpxRoute } from '@onyourleft/fit';
import type { SimulationParameters } from '@onyourleft/sensors/protocol';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import { activityId, lapId, levelRouteId, recordingSessionId } from '@onyourleft/store';
import { ATHLETE_A, createStoreHarness, seedAthletes } from '@onyourleft/store/testing';

import { riderMassFor } from '../athlete/mass';
import { roomPortOver } from '../net/room-port';
import type { RoomsPort } from '../net/rooms-port';
import { ManualClock, ScriptedRoom } from '../net/testing';
import { createRideController } from '../ride/controller';
import { END_RIDE_TEXT } from '../ride/EndRideQuestion';
import { simulatedOpenTrainer } from '../ride/simulated-trainer-testing';
import { captureRouteGpx } from '../../tools/capture/capture-args';
import { mount, queryAll, readsSettled, settle, typeInto, type Mounted } from '../testing/mount';

import type { CueOutput } from './audio-port';
import { CAPTURE_MODE, CAPTURE_VALLEY_START_METRES } from './capture-scene';
import { CUES_STORAGE_KEY, writeCuePreference } from './cue-preference';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import { deviceStorage } from './hud/announce-preference';
import { HOUSES_NOT_READY_TEXT } from './hud/delivery-announce';
import type { GameRenderer, SceneFrame } from './port';
import { DEFAULT_RIDING_POSITION, rideConditionsFor } from './rider';
import { NO_SENSORS, type GameSensors } from './sensors';
import { GameSimulation } from './simulation';
import { PREVIEW_REFUSED, simulatedRideText, type PreviewSpeedup } from './simulated-rider';
import { SHIPPED_LEVELS } from './shipped-levels';
import {
  LEVEL_PROGRESS_STORAGE_KEY,
  NO_LEVEL_FINISHED,
  readLevelProgress,
} from './delivery/level-progress';
import { gameTrainerPortOver, type GameTrainerPort, type GradientTrainer } from './trainer-port';
import { endRideAnswer } from './end-ride-testing';

/**
 * Every frame `sceneFrame` built, with where it drew the rider — the real
 * scene, recorded, so a case reads the world a ride was given at a known
 * place rather than inferring the place from the picture.
 */
const built = vi.hoisted(
  (): { readonly distance: number; readonly odometer: number; readonly frame: unknown }[] => [],
);
vi.mock('./scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scene')>();
  return {
    ...actual,
    sceneFrame: (...args: Parameters<typeof actual.sceneFrame>) => {
      const frame = actual.sceneFrame(...args);
      built.push({
        distance: actual.drawnRiderDistance(args[0]),
        odometer: args[0].state.ride.distance,
        frame,
      });
      return frame;
    },
  };
});

/**
 * Three kilometres north from 0° 0°, climbing 1 % — straight, so no bend
 * eases the rider. #3210: or climbing `percent`.
 */
function straightRoute(percent = 1): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 300; index += 1) {
    points.push({
      position: geographicPosition(degreesLatitude((index * 10) / 111_320), degreesLongitude(0)),
      elevation: altitudeMetres((index * 10 * percent) / 100),
    });
  }
  return { id: 'route-own', name: 'My imported route', profile: routeProfile(points), attempts: 0 };
}

const ROUTE = straightRoute();
/** #4008: the route a preview's screen finds where {@link ROUTE} was. */
const OTHER_ROUTE: RidableRoute = { ...ROUTE, id: 'route-other', name: 'My other route' };
const POWER = 250;

/** The rider's saved routes, and the given sensors — none at all, by default. */
function gamePort(sensors: GameSensors = NO_SENSORS, route: RidableRoute = ROUTE): GamePort {
  return {
    listRoutes: () => Promise.resolve([route]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => sensors,
  };
}

/** A rider on a real power meter at {@link POWER} — the real ride a simulated one is held to. */
const PEDALLING: GameSensors = {
  rider: { power: watts(POWER), live: true, paired: true },
  cadence: { value: 88, live: true, paired: true },
  heartRate: { value: 142, live: true, paired: true },
};

function capturingRenderer(frames: SceneFrame[]): GameRenderer {
  return {
    loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: (frame: SceneFrame) => {
        frames.push(frame);
      },
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

/** Everything a trainer was told. */
interface Commands {
  readonly written: SimulationParameters[];
  readonly releases: number[];
  readonly requests: number[];
}

/**
 * A paired, controllable trainer that would take a gradient — through the
 * real `gameTrainerPortOver`, as `trainer-wiring.test.tsx` builds one — that
 * has NOT yet been given control, so a ride that reached it would ask.
 */
function readyTrainer(commands: Commands, answered?: Promise<void>): GameTrainerPort {
  const facts = { paired: true, controllable: true, canSimulate: true, hasControl: false };
  const control: GradientTrainer = {
    setSimulationParameters: async (parameters) => {
      commands.written.push(parameters);
      return Promise.resolve();
    },
    letGo: async () => {
      commands.releases.push(commands.written.length);
      return Promise.resolve({ kind: 'stopped' as const });
    },
  };
  return gameTrainerPortOver({
    getSnapshot: () => ({ trainer: facts, workout: undefined }),
    simulationControl: () => control,
    requestTrainerControl: async () => {
      commands.requests.push(commands.written.length);
      // PR #2113's review: a trainer that has not answered yet, when asked.
      await answered;
      facts.hasControl = true;
    },
    noteGameRideEnded: () => undefined,
    subscribe: () => () => undefined,
  });
}

let pending: FrameRequestCallback[] = [];
const START_MS = 1_000_000;
let nowMs = START_MS;
let mounted: Mounted | undefined;

beforeEach(() => {
  pending = [];
  nowMs = START_MS;
  built.length = 0;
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
  globalThis.location.hash = '';
  globalThis.localStorage.removeItem(CUES_STORAGE_KEY);
});

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
  expect(element).toBeDefined();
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

const FRAME_MS = 500;

async function pump(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const next = pending.shift();
    if (next === undefined) {
      return;
    }
    nowMs += FRAME_MS;
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

/** Open the game at `hash`, press Ride on the rider's route, and ride `frames` frames. */
async function ride(
  hash: string,
  options: {
    readonly port?: GamePort;
    readonly trainer?: GameTrainerPort;
    readonly frames?: number;
    /** #3210: where the frames the renderer was handed are kept. */
    readonly drawn?: SceneFrame[];
  } = {},
): Promise<void> {
  globalThis.location.hash = hash;
  mounted = await mount(
    <GameView
      port={options.port ?? gamePort()}
      {...(options.trainer === undefined ? {} : { trainer: options.trainer })}
      renderer={() => Promise.resolve(capturingRenderer(options.drawn ?? []))}
      now={() => nowMs}
    />,
  );
  await settle();
  await clickThrough(buttonStarting('Ride '));
  await pump(options.frames ?? 20);
  await settle();
}

/**
 * On the picker the game opens on, with NO address switch: set the preview's
 * power and speed-up, and press *Preview* — PR #2113's ruling, the way a rider
 * in the tablet app asks for the simulated ride.
 */
async function preview(power: string, speedup: PreviewSpeedup): Promise<void> {
  const container = mounted?.container ?? document.body;
  const box = container.querySelector<HTMLInputElement>('.oyl-chooser__preview input[type=number]');
  expect(box).not.toBeNull();
  if (box !== null) await typeInto(box, power);
  const choice = queryAll<HTMLLabelElement>(container, '.oyl-chooser__preview label').find(
    (label) => label.textContent === `${String(speedup)}×`,
  );
  await clickThrough(choice);
  await clickThrough(buttonStarting('Preview '));
  for (let index = 0; index < 5; index += 1) await settle();
}

/**
 * #4008: wait until a shipped Delivery level's card is drawn. The level's file
 * is a dynamic `import()`, which a loaded CI runner may not answer inside any
 * number of `settle` turns (`readsSettled`'s note): counting 50 of them read
 * no *Preview* button on a cold import in batch #4033's CI. This waits for the
 * read itself, then lets React draw what it returned. #4124: only a read that
 * has started can be waited for, so one that never starts fails here, loudly,
 * rather than falling through to the turns below.
 */
async function levelCardDrawn(load: Parameters<typeof readsSettled>[0]): Promise<void> {
  await settle();
  expect(load).toHaveBeenCalled();
  await readsSettled(load);
  for (let index = 0; index < 5 && buttonStarting('Preview ') === undefined; index += 1) {
    await settle();
  }
}

/** Open the game with no switch at all, and ride a preview from its picker. */
async function ridePreview(
  power: string,
  speedup: PreviewSpeedup,
  options: {
    readonly trainer?: GameTrainerPort;
    readonly frames?: number;
    readonly drawn?: SceneFrame[];
    readonly port?: GamePort;
  } = {},
): Promise<void> {
  globalThis.location.hash = '#/game';
  mounted = await mount(
    <GameView
      port={options.port ?? gamePort()}
      {...(options.trainer === undefined ? {} : { trainer: options.trainer })}
      renderer={() => Promise.resolve(capturingRenderer(options.drawn ?? []))}
      now={() => nowMs}
    />,
  );
  await settle();
  await preview(power, speedup);
  await pump(options.frames ?? 20);
  await settle();
}

/**
 * Where a real ride at {@link POWER} is after `frames` frames of the test's
 * clock, run `speedup` times faster from the mount — `GameView`'s simulation,
 * built as it builds one and advanced on the same instants.
 */
function shadowDistance(frames: number, speedup: number): number {
  const simulation = new GameSimulation({
    profile: ROUTE.profile,
    conditions: rideConditionsFor(riderMassFor(undefined).mass, DEFAULT_RIDING_POSITION),
  });
  for (let frame = 1; frame <= frames; frame += 1) {
    const at = START_MS + frame * FRAME_MS * speedup;
    simulation.advanceTo(at, { power: watts(POWER), live: true });
  }
  return simulation.state.ride.distance;
}

/** What is mounted now — a read rather than a narrowed variable, as the cases remount. */
function screen(): HTMLElement | undefined {
  return mounted?.container;
}

/** What the HUD's field labelled `label` reads, or `''` with no such field. */
function hudField(label: string): string {
  const rows = queryAll(screen() ?? document, '.oyl-hud__field');
  const row = rows.find((each) => each.querySelector('dt')?.textContent === label);
  return row?.querySelector('dd')?.textContent ?? '';
}

/** The number a HUD field reads, or `undefined` for a dash. */
function hudNumber(label: string): number | undefined {
  const found = /^(\d+)/u.exec(hudField(label));
  return found === null ? undefined : Number(found[1]);
}

/** How far the rider's cranks had turned on each frame the renderer was given. */
function crankAngles(frames: readonly SceneFrame[]): number[] {
  return frames.map(
    (frame) => frame.markers.find((each) => each.kind === 'rider')?.crankAngle ?? Number.NaN,
  );
}

/** The odometer of the last frame the scene built. */
function lastOdometer(): number | undefined {
  return built.at(-1)?.odometer;
}

describe('a simulated rider rides the rider’s own route with nothing paired — #1992', () => {
  it('moves along it at the chosen power, exactly as a real rider at that power would', async () => {
    await ride(`#/game?simulate=${String(POWER)}`, { frames: 20 });

    const along = lastOdometer() ?? 0;
    expect(along).toBeGreaterThan(30);
    expect(along).toBeCloseTo(shadowDistance(20, 1), 6);
  });

  it('stands still on the same screen with the switch off — the control', async () => {
    await ride('#/game', { frames: 20 });

    expect(built.length).toBeGreaterThan(0);
    expect(lastOdometer()).toBe(0);
  });

  it('rides faster than real time at the speed-up, and covers the road a real ride would', async () => {
    await ride(`#/game?simulate=${String(POWER)}&speedup=8`, { frames: 20 });

    const along = lastOdometer() ?? 0;
    expect(along).toBeCloseTo(shadowDistance(20, 8), 6);
    expect(along).toBeGreaterThan(shadowDistance(20, 1) * 6);
  });

  it('starts at the asked distance, and the world drawn there is the one a real ride draws there', async () => {
    // A real ride on a power meter, to a place on the road…
    await ride('#/game', { port: gamePort(PEDALLING), frames: 30 });
    const real = built.filter((each) => each.distance > 40)[0];
    expect(real).toBeDefined();
    const place = real?.distance ?? 0;
    mounted?.unmount();
    mounted = undefined;
    built.length = 0;
    pending = [];

    // …and a simulated one, from it.
    await ride(`#/game?simulate=${String(POWER)}&at=${String(place)}`, { frames: 1 });
    const first = built[0];
    expect(first?.distance).toBe(place);

    // The world is everything the scene builds around the place: the road,
    // the ground, the scenery, the streets, the water and the stands. Two
    // things in it are not the world: a buffer's `lease`, which counts the
    // frames that lent it, and the water's `seconds`, the ride clock its
    // ripples run on. The rider's own marker and the camera follow their
    // speed, and a simulated ride starts from rest, so neither is compared.
    const world = (frame: unknown): unknown => {
      const { corridor, terrain, scatter, streets, sideRoads, water, lines, billboards } =
        frame as SceneFrame;
      const style = (frame as SceneFrame).world;
      return JSON.parse(
        JSON.stringify(
          { corridor, terrain, scatter, streets, sideRoads, water, lines, billboards, style },
          (key, value: unknown) => (key === 'lease' || key === 'seconds' ? undefined : value),
        ),
      ) as unknown;
    };
    expect(world(first?.frame)).toEqual(world(real?.frame));
    // Not the start line's world: the jump moved it.
    const startLine = built.find((each) => each.distance === 0);
    expect(startLine).toBeUndefined();
  });

  it('marks the HUD as simulated for the whole ride, and an ordinary ride carries no mark', async () => {
    await ride(`#/game?simulate=${String(POWER)}&speedup=8`, { frames: 4 });
    const text = simulatedRideText({ watts: POWER, speedup: 8, startMetres: undefined });
    expect(screen()?.querySelector('.oyl-hud__simulated')?.textContent).toBe(text);
    await pump(10);
    expect(screen()?.querySelector('.oyl-hud__simulated')?.textContent).toBe(text);

    mounted?.unmount();
    mounted = undefined;
    pending = [];
    await ride('#/game', { port: gamePort(PEDALLING), frames: 4 });
    expect(screen()?.querySelector('.oyl-hud__simulated')).toBeNull();
    expect(screen()?.textContent).not.toContain('Simulated ride');
  });
});

describe('the picker’s Preview without a trainer — PR #2113’s ruling', () => {
  it('rides the chosen route at the power and speed-up set on the picker, with no switch in the address', async () => {
    await ridePreview(String(POWER), 8);

    expect(globalThis.location.hash).toBe('#/game');
    const along = lastOdometer() ?? 0;
    expect(along).toBeCloseTo(shadowDistance(20, 8), 6);
    expect(along).toBeGreaterThan(shadowDistance(20, 1) * 6);
  });

  it('rides in real time at 1×, so the speed-up is the one chosen', async () => {
    await ridePreview(String(POWER), 1);

    expect(lastOdometer() ?? 0).toBeCloseTo(shadowDistance(20, 1), 6);
  });

  it('carries the HUD’s note, worded for the power and speed-up chosen', async () => {
    await ridePreview(String(POWER), 4, { frames: 4 });

    expect(screen()?.querySelector('.oyl-hud__simulated')?.textContent).toBe(
      simulatedRideText({ watts: POWER, speedup: 4, startMetres: undefined }),
    );
  });

  /**
   * #3210, the owner's ruling of 2026-11-25: the preview's rider invents a
   * cadence and a heart rate, so the HUD shows both and the legs turn. The
   * curves are `simulated-body.test.ts`'s; this is that they reach the HUD
   * and the cranks of the real screen, and are realistic there.
   */
  it('shows an invented cadence and heart rate, and the rider pedals — #3210', async () => {
    const drawn: SceneFrame[] = [];
    await ridePreview(String(POWER), 1, { frames: 40, drawn });

    const cadence = hudNumber('Cadence');
    expect(hudField('Cadence')).toMatch(/^\d+ rpm$/u);
    expect(cadence).toBeGreaterThanOrEqual(85);
    expect(cadence).toBeLessThanOrEqual(95);
    expect(hudField('Heart rate')).toMatch(/^\d+ bpm$/u);
    // Twenty seconds in, from a resting 70: rising, and well short of threshold.
    expect(hudNumber('Heart rate')).toBeGreaterThan(80);
    expect(hudNumber('Heart rate')).toBeLessThan(140);
    const angles = crankAngles(drawn).slice(-6);
    expect(angles.length).toBe(6);
    for (let index = 1; index < angles.length; index += 1) {
      expect(angles[index]).not.toBe(angles[index - 1]);
    }
  });

  it('slows the legs to 70–80 rpm up the road’s own 8 % climb — #3210', async () => {
    await ridePreview(String(POWER), 1, {
      frames: 40,
      port: gamePort(NO_SENSORS, straightRoute(8)),
    });

    expect(hudNumber('Cadence')).toBeGreaterThanOrEqual(70);
    expect(hudNumber('Cadence')).toBeLessThanOrEqual(80);
  });

  it('scales the heart rate to the rider’s own thresholds — #3210', async () => {
    const own: GamePort = {
      ...gamePort(),
      ownThresholdPower: () => Promise.resolve(watts(300)),
      ownThresholdHeartRate: () => Promise.resolve(beatsPerMinute(150)),
    };
    // 160 s of ride at 8×: 250 W settles near 137 bpm on these, and near 168 on the defaults.
    await ridePreview(String(POWER), 8, { frames: 40, port: own });
    expect(hudNumber('Heart rate')).toBeGreaterThanOrEqual(130);
    expect(hudNumber('Heart rate')).toBeLessThanOrEqual(140);

    mounted?.unmount();
    mounted = undefined;
    pending = [];
    await ridePreview(String(POWER), 8, { frames: 40 });
    expect(hudNumber('Heart rate')).toBeGreaterThanOrEqual(160);
  });

  it('shows a dash for each, and the cranks stand still, on an ordinary ride with no sensors — the control', async () => {
    const drawn: SceneFrame[] = [];
    await ride('#/game', { frames: 40, drawn });

    expect(hudField('Cadence')).not.toMatch(/\d/u);
    expect(hudField('Heart rate')).not.toMatch(/\d/u);
    expect(new Set(crankAngles(drawn).slice(-6)).size).toBe(1);
  });

  it('stops the legs at a cadence of nought, asked for by the address — #3210', async () => {
    const drawn: SceneFrame[] = [];
    await ride(`#/game?simulate=${String(POWER)}&cadence=0&hr=141`, { frames: 40, drawn });

    expect(lastOdometer() ?? 0).toBeGreaterThan(30);
    expect(hudField('Cadence')).toBe('0 rpm');
    expect(hudField('Heart rate')).toBe('141 bpm');
    expect(new Set(crankAngles(drawn).slice(-6)).size).toBe(1);
  });

  it('refuses a power it cannot ride, and says why — nothing starts', async () => {
    globalThis.location.hash = '#/game';
    mounted = await mount(
      <GameView
        port={gamePort()}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    await preview('20', 8);
    await pump(10);

    expect(buttonStarting('Preview ')?.getAttribute('aria-disabled')).toBe('true');
    expect(screen()?.querySelector('.oyl-chooser__preview [role=alert]')?.textContent).toBe(
      'Enter a whole number of watts from 50 to 1000.',
    );
    expect(built).toEqual([]);
    expect(screen()?.querySelector('.oyl-hud__simulated')).toBeNull();
  });

  it('rides the card the rider chose, and hands back the picker on that card', async () => {
    const other: RidableRoute = { ...ROUTE, id: 'route-other', name: 'My other route' };
    globalThis.location.hash = '#/game';
    mounted = await mount(
      <GameView
        port={{ ...gamePort(), listRoutes: () => Promise.resolve([ROUTE, other]) }}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    const card = queryAll<HTMLInputElement>(screen() ?? document, 'input[type=radio]').find(
      (radio) => radio.labels?.[0]?.textContent?.includes(other.name) === true,
    );
    await clickThrough(card);
    expect(buttonStarting('Preview ')?.textContent).toBe(`Preview ${other.name}`);
    await preview(String(POWER), 8);
    await pump(4);
    expect(screen()?.querySelector('.oyl-hud__simulated')).not.toBeNull();
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));

    expect(buttonStarting('Ride ')?.textContent).toBe(`Ride ${other.name}`);
    expect(screen()?.querySelector('.oyl-hud__simulated')).toBeNull();
  });

  it('asks a ready trainer for nothing, writes nothing to it and releases nothing', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ridePreview(String(POWER), 8, { trainer: readyTrainer(commands), frames: 40 });
    expect(lastOdometer() ?? 0).toBeGreaterThan(100);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));

    expect(commands).toEqual({ written: [], releases: [], requests: [] });
  });

  // PR #2113's review: Ride's press asks the trainer for control, and a
  // preview mounts a new screen — so a control granted while it rode would be
  // kept by a screen that is gone, with nothing to release it (#372).
  it('is unavailable while Ride is asking the trainer for control, and a press then starts nothing', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    globalThis.location.hash = '#/game';
    mounted = await mount(
      <GameView
        port={gamePort()}
        trainer={readyTrainer(commands, answered)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    expect(screen()?.textContent).toContain('Asking your trainer for control.');
    expect(buttonStarting('Preview ')?.getAttribute('aria-disabled')).toBe('true');

    await preview(String(POWER), 8);
    await pump(10);

    expect(screen()?.textContent).not.toContain('Starting the preview…');
    expect(screen()?.querySelector('.oyl-hud__simulated')).toBeNull();
    expect(screen()?.textContent).toContain('Asking your trainer for control.');
    expect(commands.requests).toEqual([0]);

    // The ask answered: the ride the rider pressed Ride for is the one that rides.
    await act(async () => {
      answer();
      await Promise.resolve();
    });
    for (let index = 0; index < 5; index += 1) await settle();
    await pump(10);
    expect(buttonStarting('End ride')).toBeDefined();
    expect(screen()?.querySelector('.oyl-hud__simulated')).toBeNull();
  });

  it('hands back the picker when the preview cannot start, rather than leaving it starting', async () => {
    // A start that throws before the ride is on the stage: the sounds are on,
    // and the platform's audio refuses to resume inside the press.
    writeCuePreference(deviceStorage(), {
      enabled: true,
      volume: 0.5,
      muted: false,
      tone: false,
      blockNotes: true,
      countdown: true,
    });
    const sounds: CueOutput = {
      resume: () => {
        throw new Error('the audio would not resume');
      },
      isRunning: () => false,
      applyMix: () => undefined,
      attachMusic: () => undefined,
      setMusicOn: () => undefined,
      suspend: () => undefined,
      quietToken: () => 0,
      startTone: () => undefined,
      setTone: () => undefined,
      stopTone: () => undefined,
      playCue: () => undefined,
    };
    globalThis.location.hash = '#/game';
    mounted = await mount(
      <GameView
        port={gamePort()}
        sounds={sounds}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    await preview(String(POWER), 8);
    for (let index = 0; index < 5; index += 1) await settle();

    expect(screen()?.textContent).not.toContain('Starting the preview…');
    expect(buttonStarting('Ride ')?.textContent).toBe(`Ride ${ROUTE.name}`);
    expect(buttonStarting('Preview ')?.textContent).toBe(`Preview ${ROUTE.name}`);
    // #4008: and says why, beside the button that was pressed.
    expect(screen()?.querySelector('.oyl-chooser__preview [role=alert]')?.textContent).toBe(
      PREVIEW_REFUSED.failed,
    );
  });

  // #4008: the owner's walkthrough pressed *Preview Morning Round* and the
  // page went back to the top of setup with nothing said. A built-in level's
  // card is read beside the rider's routes, not among them, and the preview's
  // new screen looked for it among them only.
  it('rides a built-in Delivery level’s card to the HUD, rather than handing the picker back — #4008', async () => {
    const first = SHIPPED_LEVELS.list()[0];
    if (first === undefined) throw new Error('the app ships no level');
    const loadDeliveryLevel = vi.fn((id: string) => SHIPPED_LEVELS.load(id));
    globalThis.location.hash = `#/game?route=${encodeURIComponent(levelRouteId(first.id))}`;
    mounted = await mount(
      <GameView
        port={{
          ...gamePort(),
          listDeliveryLevels: () => Promise.resolve(SHIPPED_LEVELS.list()),
          loadDeliveryLevel,
        }}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    // The level is read with the routes, from the app's own shipped files,
    // which are imported on demand: waited for until its card is drawn.
    await levelCardDrawn(loadDeliveryLevel);
    expect(buttonStarting('Preview ')?.textContent).toBe(`Preview ${first.name}`);

    await preview(String(POWER), 8);
    // The preview's own screen reads the level again: waited for, not counted,
    // and seen to have started (#4124), or there would be nothing to wait for.
    expect(loadDeliveryLevel).toHaveBeenCalledTimes(2);
    await readsSettled(loadDeliveryLevel);
    await pump(10);
    await settle();

    expect(screen()?.querySelector('.oyl-chooser__preview')).toBeNull();
    expect(screen()?.querySelector('.oyl-hud')).not.toBeNull();
    expect(screen()?.querySelector('.oyl-hud__simulated')).not.toBeNull();
  });

  // #4008's review of its own fix: a level's round reached to its end opens
  // the next level (ADR 0065 D-9). A preview rides it at a power typed into a
  // box, up to 8× — so it reaches the end and finishes nothing.
  it('finishes no level, though it rides the level’s round to its end — #4008', async () => {
    const first = SHIPPED_LEVELS.list()[0];
    if (first === undefined) throw new Error('the app ships no level');
    const loadDeliveryLevel = vi.fn((id: string) => SHIPPED_LEVELS.load(id));
    globalThis.localStorage.removeItem(LEVEL_PROGRESS_STORAGE_KEY);
    globalThis.location.hash = `#/game?route=${encodeURIComponent(levelRouteId(first.id))}`;
    mounted = await mount(
      <GameView
        port={{
          ...gamePort(),
          listDeliveryLevels: () => Promise.resolve(SHIPPED_LEVELS.list()),
          loadDeliveryLevel,
        }}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await levelCardDrawn(loadDeliveryLevel);
    await preview('1000', 8);
    expect(loadDeliveryLevel).toHaveBeenCalledTimes(2);
    await readsSettled(loadDeliveryLevel);
    // Ridden until every house is settled, then on past it: a level would be
    // marked finished at the round's end, so the frames after it are the ones
    // this case is about. Stopping there, not at a fixed 600 frames, keeps the
    // case inside the suite's own budget once the batch's other screens load.
    let frames = 0;
    while (frames < 600 && !/^0 left/u.test(hudField('Houses'))) {
      await pump(20);
      frames += 20;
    }
    await pump(60);
    await settle();

    // Every house settled — the round's own end, which is what opens a level.
    expect(hudField('Houses')).toMatch(/^0 left/u);
    expect(readLevelProgress(globalThis.localStorage)).toStrictEqual(NO_LEVEL_FINISHED);
    expect(globalThis.localStorage.getItem(LEVEL_PROGRESS_STORAGE_KEY)).toBeNull();
  });

  it('says why beside the button when the route the press named is gone from the device — #4008', async () => {
    let listed = 0;
    globalThis.location.hash = '#/game';
    mounted = await mount(
      <GameView
        port={{
          ...gamePort(),
          // The picker's read finds the route; the preview's screen, reading
          // again, finds it gone and another in its place.
          listRoutes: () => {
            listed += 1;
            return Promise.resolve(listed === 1 ? [ROUTE] : [OTHER_ROUTE]);
          },
        }}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    await preview(String(POWER), 8);
    for (let index = 0; index < 5; index += 1) await settle();

    expect(listed).toBeGreaterThan(1);
    expect(screen()?.textContent).not.toContain('Starting the preview…');
    expect(screen()?.querySelector('.oyl-hud__simulated')).toBeNull();
    expect(screen()?.querySelector('.oyl-chooser__preview [role=alert]')?.textContent).toBe(
      PREVIEW_REFUSED.routeGone,
    );
  });

  it('says nothing beside the button on a picker no preview was refused on — the control', async () => {
    globalThis.location.hash = '#/game';
    mounted = await mount(
      <GameView
        port={gamePort()}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    expect(buttonStarting('Preview ')).toBeDefined();
    expect(screen()?.querySelector('.oyl-chooser__preview [role=alert]')).toBeNull();
  });
});

describe('a sped-up ride is timed on the wall clock, so the world holds its rung — #1992', () => {
  /** The settings `setQuality` was handed over `frames` frames of `frameMs` each. */
  async function rungs(hash: string, frameMs: number, frames: number): Promise<string[]> {
    const seen: string[] = [];
    globalThis.location.hash = hash;
    const base = capturingRenderer([]);
    mounted = await mount(
      <GameView
        port={gamePort()}
        renderer={() =>
          Promise.resolve({
            ...base,
            create: (...args: Parameters<GameRenderer['create']>) => {
              const made = base.create(...args);
              return {
                ...made,
                setQuality: (quality: Parameters<typeof made.setQuality>[0]) => {
                  seen.push(JSON.stringify(quality));
                },
              };
            },
          })
        }
        now={() => nowMs}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < frames; index += 1) {
      const next = pending.shift();
      if (next === undefined) break;
      nowMs += frameMs;
      await act(async () => {
        next(nowMs);
        await Promise.resolve();
        await Promise.resolve();
      });
    }
    return seen;
  }

  it('draws a 60 fps ride at 32x on the same rungs as at 1x, and the standard world is not dropped', async () => {
    const real = await rungs(`#/game?simulate=${String(POWER)}`, 16.7, 150);
    mounted?.unmount();
    mounted = undefined;
    pending = [];
    nowMs = START_MS;
    const fast = await rungs(`#/game?simulate=${String(POWER)}&speedup=32`, 16.7, 150);

    expect(fast).toEqual(real);
  });
});

describe('a simulated ride runs no Delivery round, so the week on this device is not its to count — #1992', () => {
  it('rides an ordinary ride when the developer route also asks for a round', async () => {
    await ride(`#/game?simulate=${String(POWER)}&delivery=on`, { frames: 4 });
    expect(mounted?.container.textContent).not.toContain(HOUSES_NOT_READY_TEXT);
  });

  it('answers the same ask for a round with the switch off — the control', async () => {
    await ride('#/game?delivery=on', { port: gamePort(PEDALLING), frames: 4 });
    expect(mounted?.container.textContent).toContain(HOUSES_NOT_READY_TEXT);
  });
});

describe('a simulated ride offers no room to make or join — #1992', () => {
  /** A rooms port whose every call fails the test: the picker must call none. */
  const ROOMS = new Proxy({} as RoomsPort, {
    get: (_target, member) => () => {
      throw new Error(`a simulated ride called rooms.${String(member)}`);
    },
  });

  async function picker(hash: string): Promise<string> {
    globalThis.location.hash = hash;
    mounted = await mount(
      <GameView
        port={gamePort()}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        rooms={ROOMS}
        riderMass={kilograms(72)}
      />,
    );
    await settle();
    return mounted.container.querySelector('.oyl-rooms')?.textContent ?? '';
  }

  it('shows the picker’s room panel with nothing to make or join', async () => {
    expect(await picker(`#/game?simulate=${String(POWER)}`)).toContain(
      'Connect this device to one in Settings',
    );
  });

  it('offers rooms on the same picker with the switch off — the control', async () => {
    expect(await picker('#/game')).not.toContain('Connect this device to one in Settings');
  });
});

describe('a simulated ride reaches no trainer — #1992, CLAUDE.md §6', () => {
  it('asks a ready trainer for nothing, writes nothing to it and releases nothing', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(`#/game?simulate=${String(POWER)}&speedup=8`, {
      trainer: readyTrainer(commands),
      frames: 40,
    });
    expect(lastOdometer() ?? 0).toBeGreaterThan(100);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));

    expect(commands).toEqual({ written: [], releases: [], requests: [] });
  });

  it('asks, writes and releases on the same trainer with the switch off — the control', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride('#/game', {
      port: gamePort(PEDALLING),
      trainer: readyTrainer(commands),
      frames: 40,
    });
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));

    expect(commands.requests.length).toBeGreaterThan(0);
    expect(commands.written.length).toBeGreaterThan(0);
    expect(commands.releases.length).toBeGreaterThan(0);
  });
});

describe('nothing from a simulated ride is kept or shared — the whole path (#1992)', () => {
  /**
   * The ride controller `main.tsx` builds, over the #44 simulator's FTMS
   * trainer, PAIRED, with the real store underneath it and a room to join —
   * everything a game ride can reach a machine, the library or another rider
   * through. Exports and sync read the library, so a ride the library never
   * held cannot reach either.
   */
  async function onTheBench() {
    const harness = createStoreHarness();
    await seedAthletes(harness);
    const savedIds: string[] = [];
    let mintedLaps = 0;
    const { transport, bench } = createSimulator({
      devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A' })],
    });
    const written: number[][] = [];
    const controller = createRideController({
      transport,
      store: {
        putRecordingSession: async (record) =>
          harness.write(async (store) => store.putRecordingSession(record)),
        appendRecordingChunk: async (chunk) =>
          harness.write(async (store) => store.appendRecordingChunk(chunk)),
        readRecordingSessions: async (owner) =>
          harness.write(async (store) => store.readRecordingSessions(owner)),
        recoverRecording: async (owner, id) =>
          harness.write(async (store) => store.recoverRecording(owner, id)),
        deleteRecordingSession: async (owner, id) =>
          harness.write(async (store) => store.deleteRecordingSession(owner, id)),
      },
      athleteId: ATHLETE_A,
      newSessionId: () => recordingSessionId('ride-1'),
      now: () => bench.now,
      openTrainer: simulatedOpenTrainer(bench, { written, refuseControl: false }),
      rideSave: {
        newActivityId: () => activityId('the-ride'),
        newLapId: () => lapId(`lap-${String((mintedLaps += 1))}`),
        timeZone: 'UTC',
        store: {
          putFinishedRide: (finished) =>
            harness.write(async (store) => {
              const id = await store.putFinishedRide(finished);
              savedIds.push(id);
              return id;
            }),
        },
      },
    });
    await controller.pair('trainer');
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    return {
      controller,
      written,
      bench,
      room,
      clock,
      savedIds,
      sessions: async () =>
        (await harness.write(async (store) => store.readRecordingSessions(ATHLETE_A))).sessions,
      done: async () => {
        controller.dispose();
        await harness.destroy();
      },
    };
  }

  type Bench = Awaited<ReturnType<typeof onTheBench>>;

  /**
   * The game over the bench, in the shell's room — or, with `inRoom` false
   * (#2381), in none, where the press of *Ride* is what records a ride.
   */
  async function openTheGame(
    rig: Bench,
    hash: string,
    inRoom = true,
    route: RidableRoute = ROUTE,
  ): Promise<void> {
    globalThis.location.hash = hash;
    mounted = await mount(
      <GameView
        port={gamePort(PEDALLING, route)}
        trainer={gameTrainerPortOver(rig.controller)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        room={
          inRoom
            ? roomPortOver(() => rig.room.link(), { timers: rig.clock, now: () => nowMs })
            : undefined
        }
        roomId={inRoom ? 'room-1' : undefined}
        riderMass={kilograms(72)}
      />,
    );
    await settle();
  }

  async function rideFor(rig: Bench, frames: number): Promise<void> {
    for (let index = 0; index < frames; index += 1) {
      await rig.clock.advance(FRAME_MS);
      if (index % 2 === 1) {
        rig.bench.advance(seconds(1));
        await rig.controller.tick(rig.bench.now);
      }
      await pump(1);
    }
    for (let index = 0; index < 10; index += 1) await settle();
  }

  it('writes nothing to the machine, records nothing, saves nothing and joins no room', async () => {
    const rig = await onTheBench();
    await openTheGame(rig, `#/game?simulate=${String(POWER)}&speedup=8`);
    await clickThrough(buttonStarting('Ride '));
    await rideFor(rig, 30);
    expect(lastOdometer() ?? 0).toBeGreaterThan(100);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    for (let index = 0; index < 10; index += 1) await settle();

    expect(rig.written).toEqual([]);
    expect(rig.controller.getSnapshot().phase).toBe('idle');
    expect(await rig.sessions()).toEqual([]);
    expect(rig.savedIds).toEqual([]);
    expect(rig.room.tickets).toEqual([]);
    expect(rig.room.sockets).toEqual([]);
    await rig.done();
  });

  it('from the picker’s Preview: writes nothing, records nothing, saves nothing and joins no room — then rides for real after', async () => {
    const rig = await onTheBench();
    await openTheGame(rig, '#/game');
    await preview(String(POWER), 8);
    await rideFor(rig, 30);
    expect(lastOdometer() ?? 0).toBeGreaterThan(100);
    expect(screen()?.querySelector('.oyl-hud__simulated')).not.toBeNull();
    // #3210: the preview's invented readings are on the screen — not the
    // paired sensors' 88 rpm and 142 bpm — and below, none of it is recorded.
    expect(hudNumber('Cadence')).toBeGreaterThanOrEqual(85);
    expect(hudNumber('Heart rate')).toBeGreaterThan(142);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    for (let index = 0; index < 10; index += 1) await settle();

    expect(rig.written).toEqual([]);
    expect(rig.controller.getSnapshot().phase).toBe('idle');
    expect(await rig.sessions()).toEqual([]);
    expect(rig.savedIds).toEqual([]);
    expect(rig.room.tickets).toEqual([]);
    expect(rig.room.sockets).toEqual([]);

    // The control, on the same bench: the preview handed back an ORDINARY
    // picker, on the route it rode, whose Ride takes the machine and records.
    expect(buttonStarting('Ride ')?.textContent).toBe(`Ride ${ROUTE.name}`);
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < 10; index += 1) await settle();
    rig.room.accept();
    rig.room.welcome(0);
    await rideFor(rig, 30);
    expect(screen()?.querySelector('.oyl-hud__simulated')).toBeNull();
    expect(rig.written.length).toBeGreaterThan(0);
    expect(rig.controller.getSnapshot().phase).toBe('recording');
    expect((await rig.sessions()).length).toBeGreaterThan(0);
    await rig.done();
  });

  /**
   * #2381: a game ride in no room is recorded by the press of *Ride* — and a
   * simulated ride, from the address switch or the picker's Preview, still
   * records nothing, because it is handed no trainer port at all
   * (`GameView.tsx` §`useSimulatedRide`).
   */
  it('records nothing in no room either, from the switch or the Preview — #2381', async () => {
    const rig = await onTheBench();
    await openTheGame(rig, `#/game?simulate=${String(POWER)}&speedup=8`, false);
    await clickThrough(buttonStarting('Ride '));
    await rideFor(rig, 30);
    expect(lastOdometer() ?? 0).toBeGreaterThan(100);
    expect(rig.controller.getSnapshot().phase).toBe('idle');
    expect(await rig.sessions()).toEqual([]);
    await clickThrough(buttonStarting('End ride'));
    // #2381: nothing was recorded, so the question is one step and does not
    // say it deletes.
    expect(document.body.textContent).not.toContain('deleted from this device');
    expect(document.querySelector('[data-oyl-end-ride]')?.textContent).toContain(
      END_RIDE_TEXT.askNotRecorded,
    );
    await clickThrough(endRideAnswer(document, 'End ride'));
    for (let index = 0; index < 10; index += 1) await settle();
    mounted?.unmount();
    mounted = undefined;

    await openTheGame(rig, '#/game', false);
    await preview(String(POWER), 8);
    await rideFor(rig, 30);
    expect(screen()?.querySelector('.oyl-hud__simulated')).not.toBeNull();
    expect(rig.controller.getSnapshot().phase).toBe('idle');
    expect(await rig.sessions()).toEqual([]);
    expect(rig.savedIds).toEqual([]);
    expect(rig.written).toEqual([]);
    await rig.done();
  });

  /**
   * #3152: capture mode is a simulated ride with a script — the same ports
   * absent, so a capture writes nothing to the machine and starts no
   * recording, in a room's shell or in none, though its readings move and its
   * HUD carries no simulated mark. The two controls below are its controls too.
   */
  it('from a capture scene: writes nothing, records nothing, saves nothing and joins no room — #3152', async () => {
    // The capture tool's build (`vite build --mode capture`): the only one that reads the switch.
    vi.stubEnv('MODE', CAPTURE_MODE);
    const rig = await onTheBench();
    await openTheGame(rig, '#/game?capture=route-hud');
    await clickThrough(buttonStarting('Ride '));
    await rideFor(rig, 30);
    expect(lastOdometer() ?? 0).toBeGreaterThan(10);
    expect(screen()?.querySelector('.oyl-hud__simulated')).toBeNull();
    expect(rig.controller.getSnapshot().phase).toBe('idle');
    expect(await rig.sessions()).toEqual([]);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    for (let index = 0; index < 10; index += 1) await settle();

    expect(rig.written).toEqual([]);
    expect(rig.controller.getSnapshot().phase).toBe('idle');
    expect(await rig.sessions()).toEqual([]);
    expect(rig.savedIds).toEqual([]);
    expect(rig.room.tickets).toEqual([]);
    expect(rig.room.sockets).toEqual([]);
    mounted?.unmount();
    mounted = undefined;

    // And in no room, where the press of Ride is what records a game ride (#2381).
    await openTheGame(rig, '#/game?capture=route-hud', false);
    await clickThrough(buttonStarting('Ride '));
    await rideFor(rig, 30);
    expect(lastOdometer() ?? 0).toBeGreaterThan(10);
    expect(rig.controller.getSnapshot().phase).toBe('idle');
    expect(await rig.sessions()).toEqual([]);
    expect(rig.savedIds).toEqual([]);
    expect(rig.written).toEqual([]);
    await rig.done();
  });

  it('from a capture scene in its scripted room: the same, in the page alone — #4937', async () => {
    vi.stubEnv('MODE', CAPTURE_MODE);
    const rig = await onTheBench();
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const opened = vi.fn();
    vi.stubGlobal('WebSocket', opened);
    // The capture's own route: the scene starts further along than the bench's is long.
    await openTheGame(rig, '#/game?capture=group-ride', true, {
      ...ROUTE,
      profile: decodeGpxRoute(captureRouteGpx()).profile,
    });
    const code = [...document.querySelectorAll('input')].find((each) =>
      each.closest('label')?.textContent?.startsWith('Room code'),
    );
    await typeInto(code as HTMLInputElement, 'CAPTURE');
    await clickThrough(buttonStarting('Join the room'));
    await settle();
    await clickThrough(buttonStarting('Ride in the room'));
    await rideFor(rig, 30);
    expect(lastOdometer() ?? 0).toBeGreaterThan(CAPTURE_VALLEY_START_METRES + 10);
    // In its room, then: the draft is read.
    expect(screen()?.textContent).toMatch(/Draft/u);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    for (let index = 0; index < 10; index += 1) await settle();

    expect(rig.written).toEqual([]);
    expect(rig.controller.getSnapshot().phase).toBe('idle');
    expect(await rig.sessions()).toEqual([]);
    expect(rig.savedIds).toEqual([]);
    expect(rig.room.tickets).toEqual([]);
    expect(rig.room.sockets).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    await rig.done();
  });

  it('records in no room on the same bench with the switch off — the control (#2381)', async () => {
    const rig = await onTheBench();
    await openTheGame(rig, '#/game', false);
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < 10; index += 1) await settle();
    await rideFor(rig, 30);
    expect(rig.controller.getSnapshot().phase).toBe('recording');
    expect((await rig.sessions()).length).toBeGreaterThan(0);
    await rig.done();
  });

  it('takes the machine, records and joins the room on the same bench with the switch off — the control', async () => {
    const rig = await onTheBench();
    await openTheGame(rig, '#/game');
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < 10; index += 1) await settle();
    rig.room.accept();
    rig.room.welcome(0);
    await rideFor(rig, 30);

    expect(rig.written.length).toBeGreaterThan(0);
    expect(rig.room.tickets.length).toBeGreaterThan(0);
    expect(rig.controller.getSnapshot().phase).toBe('recording');
    expect((await rig.sessions()).length).toBeGreaterThan(0);
    await rig.done();
  });
});
