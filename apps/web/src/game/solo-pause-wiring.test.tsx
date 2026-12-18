// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **A solo ride resumes exactly where it paused** — #3693, the owner's ruling
 * of 2026-12-03 on #3635's review: "Pause means pause everywhere."
 *
 * Until this, a ride with no group caught up after the HUD's *Pause* and
 * *Resume*: `GameSimulation.advanceTo` counts its steps from the wall clock,
 * so the first frame after *Resume* rode up to ten seconds of the pause
 * (`simulation.ts` §`MAXIMUM_STEPS_PER_ADVANCE`) at the rider's power. #3621
 * held a group ride with `GameSimulation.skipTo`; this holds every solo ride
 * the same way, and replaces the case in `group-ride/group-ride-wiring.test.tsx`
 * that pinned the old catch-up.
 *
 * Every case drives the real `GameView` through the real picker and its real
 * *Ride*, rides the real simulation on frames this file hands out, and reads
 * back what a consumer reads: the simulation's own state (kept by wrapping the
 * class and calling nothing on it), the HUD's fields as the rider reads them,
 * and the markers the renderer is handed to draw. The doubles are the store
 * behind `GamePort`, the GL context behind `GameRenderer`, the recording under
 * the ride behind `GameTrainerPort`, and the clock.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildGhostTrack, watts, type GhostTrack } from '@onyourleft/domain';

import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import { ANNOUNCEMENTS_STORAGE_KEY } from './hud/announce-preference';
import type { LapRaceChoice } from './lap-race/choice';
import { LAP_RACE_COUNTDOWN_MS } from './lap-race/ride-race';
import type { GameRenderer, RiderMarker } from './port';
import { circuitRoute, northRoute } from './route-fixtures-testing';
import type { SceneInput } from './scene';
import type { GameSensors } from './sensors';
import { SIMULATION_STEP_SECONDS, type GameSimulation } from './simulation';
import { NO_GAME_TRAINER, type GameTrainerPort } from './trainer-port';

/** What the wrapped seams saw, for one case. Reset before each. */
const seen = vi.hoisted(() => ({
  /** Every `GameSimulation` built, newest last: read, never called. */
  simulations: [] as Pick<GameSimulation, 'state'>[],
  /** Every frame's scene input: the lap race's bots as the frame draws them. */
  scenes: [] as Pick<SceneInput, 'raceBots'>[],
  /** Every frame the renderer was handed: the ghost's marker, where it was drawn. */
  ghosts: [] as (Pick<RiderMarker, 'x' | 'z'> | undefined)[],
}));

vi.mock('./simulation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./simulation')>();
  class WatchedSimulation extends actual.GameSimulation {
    constructor(...args: ConstructorParameters<typeof actual.GameSimulation>) {
      super(...args);
      seen.simulations.push(this);
    }
  }
  return { ...actual, GameSimulation: WatchedSimulation };
});

vi.mock('./scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scene')>();
  return {
    ...actual,
    sceneFrame: (...args: Parameters<typeof actual.sceneFrame>) => {
      seen.scenes.push({ raceBots: args[0].raceBots });
      return actual.sceneFrame(...args);
    },
  };
});

const renderer: GameRenderer = {
  loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
  create: () => ({
    hasContext: true,
    prepare: () => Promise.resolve(),
    render: (frame) => {
      const ghost = frame.markers.find((marker) => marker.kind === 'ghost');
      seen.ghosts.push(ghost === undefined ? undefined : { x: ghost.x, z: ghost.z });
    },
    setQuality: () => undefined,
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: () => undefined,
  }),
};

/** Five level kilometres with one attempt on it, so the rider's own ghost can be raced. */
const ROUTE: RidableRoute = {
  id: 'route-level',
  name: 'Level',
  profile: northRoute(5_000, () => 0),
  attempts: 1,
};

/** A loop of about 250 m with one attempt on it, where a lap race is offered. */
const LOOP: RidableRoute = {
  id: 'route-loop',
  name: 'Loop',
  profile: circuitRoute(40, () => 0),
  attempts: 1,
};

/** The rider's earlier attempt: about 9.5 m/s for a minute, after a start. */
const GHOST: GhostTrack = buildGhostTrack({
  elapsedSeconds: [0, 4, 8, 68],
  distanceMetres: [0, 10, 40, 610],
});

/** A short race with no items, so nothing but the race's own clock moves its bots. */
const RACE: LapRaceChoice = { laps: 2, bots: 3, tier: 'brisk', itemsOn: false };

/** The trainer reporting the rider pedalling throughout: the reading live at 220 W. */
const pedalling = (): GameSensors => ({
  rider: { power: watts(220), live: true, paired: true },
  cadence: { value: 90, live: true, paired: true },
  heartRate: { value: 140, live: true, paired: true },
});

/** The trainer reporting the rider stopped: live, at no power and no cadence. */
const stopped = (): GameSensors => ({
  rider: { power: watts(0), live: true, paired: true },
  cadence: { value: 0, live: true, paired: true },
  heartRate: { value: 140, live: true, paired: true },
});

/**
 * #4084's review: a rider whose only sensor is a power meter, at 200 W. No
 * speed and no cadence reach the recorder, which until #4101 counted only
 * those as movement, so its auto-pause never woke for them. The recorder's
 * half is `recording/recorder.test.ts` (#4101); this is the game's.
 */
const powerOnly = (): GameSensors => ({
  rider: { power: watts(200), live: true, paired: true },
  cadence: { value: undefined, live: false, paired: false },
  heartRate: { value: undefined, live: false, paired: false },
});

/**
 * How the recording's resume answers (#4084's review): `answered` once the
 * case lets it, as a checkpoint write does; `rejected` at once, the recording
 * left paused; `stalled`, never — the controller has left the pause (its
 * `phase`, which `recordingPausedByRider` reads) but its snapshot, which
 * `recordingPaused` reads, still says paused, because the controller tells
 * its listeners only after the write (`ride/controller.ts` §`resume`).
 */
type ResumeAnswer = 'answered' | 'rejected' | 'stalled';

/**
 * The recording under the ride as the ride controller's is (#2656): the HUD's
 * *Pause* pauses it as the rider's own pause, and its *Resume* leaves the
 * pause at the call, as the controller's `resume()` sets its `phase` before
 * its checkpoint write (#4084's second review), but tells its listeners only
 * once the case lets that write answer, as it does on a device, frames after
 * the press. `auto` is the recorder's
 * automatic pause, which pedalling ends, and `byRider` the rider's own pause
 * on the Ride screen before the game.
 */
interface Recording {
  readonly port: GameTrainerPort;
  readonly paused: () => boolean;
  readonly answerResume: () => void;
  readonly autoPause: (on: boolean) => void;
  readonly pauseOnRideScreen: () => void;
}

function recording(resume: ResumeAnswer = 'answered'): Recording {
  /** The controller's own phase, read at once. */
  let pausedBy: 'rider' | 'auto' | undefined;
  /** Its snapshot, cached until the controller tells its listeners. */
  let snapshotPaused = false;
  let answer: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const changed = (): void => {
    snapshotPaused = pausedBy !== undefined;
    for (const listener of [...listeners]) listener();
  };
  return {
    paused: () => pausedBy !== undefined,
    answerResume: () => answer?.(),
    autoPause: (on) => {
      pausedBy = on ? 'auto' : undefined;
      changed();
    },
    pauseOnRideScreen: () => {
      pausedBy = 'rider';
      changed();
    },
    port: {
      readTrainer: () => NO_GAME_TRAINER,
      askForControlOnRide: () => Promise.resolve(),
      workoutRescue: () => undefined,
      recordingMayStop: () => false,
      gameRideEnded: () => undefined,
      recordingPaused: () => snapshotPaused,
      recordingPausedByRider: () => pausedBy === 'rider',
      pauseRecording: () => {
        if (pausedBy !== undefined) return Promise.resolve(false);
        pausedBy = 'rider';
        changed();
        return Promise.resolve(true);
      },
      resumeRecording: () => {
        if (resume === 'rejected') return Promise.reject(new Error('the checkpoint write failed'));
        if (resume === 'stalled') {
          pausedBy = undefined;
          return new Promise<void>(() => undefined);
        }
        pausedBy = undefined;
        return new Promise<void>((resolve) => {
          answer = () => {
            changed();
            resolve();
          };
        });
      },
      rideMovingSeconds: () => undefined,
      watchRide: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}

const FRAME_MS = 250;
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  seen.simulations.length = 0;
  seen.scenes.length = 0;
  seen.ghosts.length = 0;
  pending = [];
  nowMs = 1_000_000;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  // Announcements silenced, so no reading speaks over a case.
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({
      enabled: false,
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      intervalLeadSeconds: 'never',
      climbLeadMetres: 'never',
    }),
  );
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

const root = (): ParentNode => mounted?.container ?? document;

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
  expect(element).toBeDefined();
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

const button = (text: string): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(root(), 'button').find((each) => each.textContent === text);

const toggle = (text: string): HTMLInputElement | undefined =>
  queryAll<HTMLInputElement>(root(), 'input[type="checkbox"]').find((input) =>
    (input.closest('label')?.textContent ?? '').includes(text),
  );

/** The value a HUD field shows, by its label; `undefined` when the field is absent. */
function field(label: string): string | undefined {
  const term = queryAll(root(), 'dt').find((dt) => dt.textContent === label);
  return term === undefined ? undefined : (term.nextElementSibling?.textContent ?? '');
}

/** Run `count` frames of the ride in progress, a quarter-second apart unless `everyMs` says otherwise. */
async function frames(count: number, everyMs = FRAME_MS): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    const due = pending;
    if (due.length === 0) break;
    pending = [];
    nowMs += everyMs;
    await act(async () => {
      for (const next of due) next(nowMs);
      await Promise.resolve();
    });
  }
}

/** Open the picker on `route`, tick the rider's own ghost if asked, press *Ride*, and ride. */
async function ride(
  options: {
    readonly route?: RidableRoute;
    readonly trainer?: GameTrainerPort;
    readonly ownGhost?: boolean;
    readonly lapRace?: LapRaceChoice;
    readonly sensors?: () => GameSensors;
  },
  count: number,
): Promise<void> {
  const port: GamePort = {
    listRoutes: () => Promise.resolve([options.route ?? ROUTE]),
    loadGhost: () => Promise.resolve(GHOST),
    readSensors: options.sensors ?? pedalling,
  };
  mounted = await mount(
    <GameView
      port={port}
      renderer={() => Promise.resolve(renderer)}
      {...(options.trainer === undefined ? {} : { trainer: options.trainer })}
      {...(options.lapRace === undefined ? {} : { lapRace: options.lapRace })}
      now={() => nowMs}
    />,
  );
  await settle();
  if (options.ownGhost === true) await clickThrough(toggle('Race your own'));
  await clickThrough(
    queryAll<HTMLButtonElement>(root(), 'button').find((each) =>
      (each.textContent ?? '').startsWith('Ride '),
    ),
  );
  await frames(count);
}

/** The HUD's *Pause*, thirty seconds with no frame (a browser's stopped loop), and *Resume*. */
async function pauseThirtySeconds(): Promise<void> {
  await clickThrough(button('Pause'));
  pending = [];
  nowMs += 30_000;
  await clickThrough(button('Resume'));
}

/**
 * #4084's second review: the first frame after *Resume* is not held, because
 * the controller has left the pause by then; what holds the rider is the
 * loop's `skipTo` at its start. So that frame is run one simulation step
 * after the press, and may ride that step, never the pause.
 */
const STEP_MS = SIMULATION_STEP_SECONDS * 1000;

const simulation = () => seen.simulations.at(-1);
const odometer = () => simulation()?.state.ride.distance as number;
const speed = () => simulation()?.state.ride.speed as number;
const botsDrawn = () => seen.scenes.at(-1)?.raceBots?.map((bot) => bot.distanceMetres) ?? [];

describe('a solo ride resumes exactly where it paused — #3693', () => {
  it('holds the odometer and the speed through the HUD’s Pause and Resume, the trainer reporting all the while', async () => {
    const under = recording();
    await ride({ trainer: under.port }, 40);
    const riderBefore = odometer();
    const speedBefore = speed();
    const riddenBefore = simulation()?.state.ridden as number;
    const elapsedBefore = simulation()?.state.elapsed as number;
    expect(riderBefore).toBeGreaterThan(20);
    expect(speedBefore).toBeGreaterThan(5);

    await pauseThirtySeconds();
    // The recording's own resume not yet answered: its snapshot still reads paused.
    expect(under.port.recordingPaused?.()).toBe(true);
    // The first frame after Resume, one step on: at most that step ridden, none of the pause.
    await frames(1, STEP_MS);
    const ridden = (simulation()?.state.ridden as number) - riddenBefore;
    expect(ridden).toBeGreaterThanOrEqual(0);
    expect(ridden).toBeLessThanOrEqual(SIMULATION_STEP_SECONDS + 1e-9);
    const stepCovered = odometer() - riderBefore;
    expect(stepCovered).toBeGreaterThanOrEqual(0);
    expect(stepCovered).toBeLessThan(speedBefore * SIMULATION_STEP_SECONDS * 1.1);
    expect(Math.abs(speed() - speedBefore)).toBeLessThan(0.5);
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);
    // The ride's clock is the wall clock, as on every ride: it counts the pause, and at most that step.
    const clockRan = (simulation()?.state.elapsed as number) - elapsedBefore - 30;
    expect(clockRan).toBeGreaterThanOrEqual(-1e-9);
    expect(clockRan).toBeLessThanOrEqual(SIMULATION_STEP_SECONDS + 1e-9);
    const riderAtResume = odometer();

    // The recording resumed: one frame on, the rider has ridden one frame from where they stopped.
    await act(async () => {
      under.answerResume();
      await Promise.resolve();
    });
    await settle();
    await frames(1);
    expect(under.paused()).toBe(false);
    const covered = odometer() - riderAtResume;
    expect(covered).toBeGreaterThan(0);
    expect(covered).toBeLessThan(speedBefore * (FRAME_MS / 1000) * 1.1);
  });

  it('rides none of the pause on a ride with no recording under it: one frame on at Resume, not ten seconds', async () => {
    // Replaces #3635's case that pinned the catch-up: its Resume rode ten seconds of the pause in one frame.
    await ride({}, 40);
    const riderBefore = odometer();
    const speedBefore = speed();
    const riddenBefore = simulation()?.state.ridden as number;
    await pauseThirtySeconds();
    await frames(1);
    expect(simulation()?.state.ridden).toBeCloseTo(riddenBefore + FRAME_MS / 1000, 9);
    const covered = odometer() - riderBefore;
    expect(covered).toBeGreaterThan(0);
    expect(covered).toBeLessThan(speedBefore * (FRAME_MS / 1000) * 1.1);
  });

  it('holds the rider under the recorder’s auto-pause, shows them standing, and rides on from there when it ends', async () => {
    const under = recording();
    // #4084's review: the auto-pause comes when the rider stops pedalling, and
    // holds only a rider producing no power, so the trainer reads them stopped.
    let reading = pedalling;
    await ride({ trainer: under.port, sensors: () => reading() }, 40);
    const riderBefore = odometer();
    const speedBefore = speed();
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);

    await act(async () => {
      reading = stopped;
      under.autoPause(true);
      await Promise.resolve();
    });
    await frames(40);
    expect(odometer()).toBe(riderBefore);
    expect(speed()).toBe(speedBefore);
    // Standing still, the rider reads no speed, though the simulation keeps the one it rides on from.
    expect(field('Speed')).toMatch(/^0(\.0)? /);

    await act(async () => {
      reading = pedalling;
      under.autoPause(false);
      await Promise.resolve();
    });
    await frames(1);
    const covered = odometer() - riderBefore;
    expect(covered).toBeGreaterThan(0);
    expect(covered).toBeLessThan(speedBefore * (FRAME_MS / 1000) * 1.1);
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);
  });

  it('rides on under a pause the rider made on the Ride screen, which a solo ride offers no Resume for', async () => {
    const under = recording();
    await ride({ trainer: under.port }, 20);
    const riderBefore = odometer();
    await act(async () => {
      under.pauseOnRideScreen();
      await Promise.resolve();
    });
    await frames(20);
    expect(odometer()).toBeGreaterThan(riderBefore + 20);
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);
  });

  it('rides on under a pause the rider made on the Ride screen when they stop pedalling: 0 W is no hold there', async () => {
    // #4084's second review: at 220 W the power clause alone rode the case above on.
    const under = recording();
    let reading = pedalling;
    await ride({ trainer: under.port, sensors: () => reading() }, 20);
    const riderBefore = odometer();
    await act(async () => {
      reading = stopped;
      under.pauseOnRideScreen();
      await Promise.resolve();
    });
    await frames(8);
    // Coasting, not standing: the rider rolls on at no power, and reads a speed.
    expect(odometer()).toBeGreaterThan(riderBefore + 5);
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);
  });
});

describe('what the auto-pause and a resume may not hold — #4084’s review', () => {
  it('rides a power-only rider on under the recorder’s auto-pause, which no reading of theirs can end', async () => {
    const under = recording();
    await ride({ trainer: under.port, sensors: powerOnly }, 40);
    const riderBefore = odometer();
    expect(riderBefore).toBeGreaterThan(20);
    // As the recorder did ten seconds in before #4101, when power was not movement.
    await act(async () => {
      under.autoPause(true);
      await Promise.resolve();
    });
    await frames(20);
    expect(under.paused()).toBe(true);
    // Twenty frames of riding at 200 W, five seconds: well past the frame or two a hold would allow.
    expect(odometer()).toBeGreaterThan(riderBefore + 20);
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);
  });

  it('rides on once a resume has failed, under the pause the recording kept', async () => {
    const under = recording('rejected');
    await ride({ trainer: under.port }, 40);
    const riderBefore = odometer();
    await pauseThirtySeconds();
    await settle();
    expect(under.paused()).toBe(true);
    await frames(20);
    expect(odometer()).toBeGreaterThan(riderBefore + 20);
  });

  it('rides on from where the Pause left them once the controller has left the pause, its checkpoint write never answering', async () => {
    const under = recording('stalled');
    await ride({ trainer: under.port }, 40);
    const riderBefore = odometer();
    const speedBefore = speed();
    await pauseThirtySeconds();
    // The snapshot still reads paused: nothing told the listeners.
    expect(under.port.recordingPaused?.()).toBe(true);
    await frames(20);
    const covered = odometer() - riderBefore;
    expect(covered).toBeGreaterThan(20);
    // Twenty frames ridden from where the rider stopped, none of the pause's thirty seconds.
    expect(covered).toBeLessThan(speedBefore * 20 * (FRAME_MS / 1000) * 1.5);
  });
});

describe('ghosts and race clocks keep their pause semantics — #3693', () => {
  it('holds the rider’s own ghost with the rider: its clock is the seconds ridden, which a pause adds none to', async () => {
    const under = recording();
    await ride({ trainer: under.port, ownGhost: true }, 40);
    const ghostBefore = seen.ghosts.at(-1);
    const riderBefore = odometer();
    const speedBefore = speed();
    expect(ghostBefore).toBeDefined();
    await pauseThirtySeconds();
    await frames(1, STEP_MS);
    expect(odometer() - riderBefore).toBeLessThan(speedBefore * SIMULATION_STEP_SECONDS * 1.1);
    // The ghost, about 9.5 m/s here, rides at most the one step the rider does.
    const ghostAfter = seen.ghosts.at(-1);
    expect(
      Math.hypot(
        (ghostAfter?.x ?? 0) - (ghostBefore?.x ?? 0),
        (ghostAfter?.z ?? 0) - (ghostBefore?.z ?? 0),
      ),
    ).toBeLessThan(10 * SIMULATION_STEP_SECONDS * 1.5);
    // And both ride on together once the recording resumes.
    await act(async () => {
      under.answerResume();
      await Promise.resolve();
    });
    await settle();
    await frames(4);
    const moved = seen.ghosts.at(-1);
    expect(
      Math.hypot((moved?.x ?? 0) - (ghostBefore?.x ?? 0), (moved?.z ?? 0) - (ghostBefore?.z ?? 0)),
    ).toBeGreaterThan(0);
  });

  it('holds a lap race’s bots on the race’s clock, which runs on the steps the rider rides', async () => {
    const under = recording();
    await ride(
      { route: LOOP, trainer: under.port, lapRace: RACE },
      LAP_RACE_COUNTDOWN_MS / FRAME_MS + 40,
    );
    const before = botsDrawn();
    expect(before).toHaveLength(RACE.bots);
    expect(Math.min(...before)).toBeGreaterThan(20);
    await pauseThirtySeconds();
    await frames(1, STEP_MS);
    botsDrawn().forEach((distance, bot) => {
      const moved = distance - (before[bot] as number);
      expect(moved).toBeGreaterThanOrEqual(0);
      // At most the one step the rider rides, never the pause.
      expect(moved).toBeLessThan(20 * SIMULATION_STEP_SECONDS);
    });
    const atResume = botsDrawn();
    await act(async () => {
      under.answerResume();
      await Promise.resolve();
    });
    await settle();
    await frames(1);
    botsDrawn().forEach((distance, bot) => {
      const moved = distance - (atResume[bot] as number);
      expect(moved).toBeGreaterThan(0);
      // One frame of racing, never ten seconds of it.
      expect(moved).toBeLessThan(20 * (FRAME_MS / 1000));
    });
  });

  it('counts a lap race’s countdown on the frames ridden, none of a pause: the rider is held to its end', async () => {
    await ride({ route: LOOP, lapRace: RACE }, 8);
    await pauseThirtySeconds();
    // The countdown's frames still owed, less the one Resume's first frame counts.
    const owed = LAP_RACE_COUNTDOWN_MS / FRAME_MS - 8;
    await frames(owed - 1);
    expect(odometer()).toBe(0);
    await frames(2);
    expect(odometer()).toBeGreaterThan(0);
  });
});
