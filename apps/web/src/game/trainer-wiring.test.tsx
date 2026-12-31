// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #362's wiring: the road the game draws, reaching a real trainer.
 *
 * `packages/domain/src/trainer/simulation.test.ts` proves the driver picks the
 * right gradient. `packages/sensors/protocol/src/simulation-writer.test.ts`
 * proves the writer paces them onto the wire without piling up.
 * `gradient.test.ts` proves the two compose. **None of those says whether a
 * ride can ever cause one**, and that was precisely the defect: both halves of
 * #90 were written, unit-tested and green, and `grep -rn createSimulationWriter
 * apps/` returned nothing. A rider on a real trainer on a real route produced
 * 252 inbound Indoor Bike Data notifications and **zero** writes.
 *
 * ⚠️ **#362's fifth criterion is that a unit test calling the writer is not
 * sufficient evidence** — every one of #278's five defects had one. So every
 * assertion below is driven through the real component, the real picker, the
 * real `GameSimulation`, the real `createSimulationDriver` and the real
 * `createSimulationWriter`, and it reads what a **trainer** was handed. The
 * only doubles are the three things that genuinely cannot exist in jsdom: the
 * store behind `GamePort`, the GL context behind `GameRenderer`, and the clock.
 *
 * ⚠️ **`check:wiring` could not have caught this and now can** — #363. Both
 * halves live in `packages/`, which the gate's watched set deliberately
 * excluded; the trainer-command seam is what closed it, and
 * `scripts/check-wiring.test.sh` §"#362" reproduces this tree as it actually
 * was and requires the gate to go red on it. That gate and this test fail for
 * different reasons and neither replaces the other: deleting the `sample` call
 * in the tick leaves `check:wiring` green, because `GameView` still names
 * `createGradientSession`.
 */

import { act, type JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  GameView,
  RIDE_NOT_RECORDED_TEXT,
  STANDING_NOTICE_SECONDS,
  type GamePort,
  type RidableRoute,
} from './GameView';
import { ANNOUNCEMENTS_STORAGE_KEY, DEFAULT_ANNOUNCEMENTS } from './hud/announce-preference';
import { HUD_LAYOUT_STORAGE_KEY, writeHudLayout } from './hud/hud-layout-preference';
import { createGradientSession } from './gradient';
import {
  gameTrainerPortOver,
  type GameNotRecordedReason,
  type GameTrainer,
  type GameTrainerPort,
  type GradientTrainer,
} from './trainer-port';
import { courseProgressEvent } from './course-laps';
import type { GameRenderer, SceneFrame } from './port';
import { browserScreenLockSource, type ScreenLockSource } from './hud/wake-lock';
import { hideablePage, type HideablePage } from './hud/wake-lock-testing';

/**
 * #509: the real `createGradientSession`, counted. A session built and never
 * sampled writes nothing, so "one gradient session per press" is not visible
 * on the wire — this is what makes it visible. Every call still goes through
 * to the real implementation; nothing about the sessions changes.
 */
vi.mock('./gradient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./gradient')>();
  return { ...actual, createGradientSession: vi.fn(actual.createGradientSession) };
});
/**
 * What `GameView` OFFERED the announcer, call by call — #1312, the seam
 * `hud/hud-announcer.a11y.test.tsx` uses and for its reason: the region's text
 * cannot tell an event offered once from one offered on every frame. The real
 * `announce` still runs.
 */
const offered = vi.hoisted((): string[] => []);
/** While `on`, the region is held by something higher: no window is open to say anything in. */
const held = vi.hoisted(() => ({ on: false }));
vi.mock('./hud/announce', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./hud/announce')>();
  return {
    ...actual,
    announce: (...args: Parameters<typeof actual.announce>) => {
      for (const event of args[1].events ?? []) offered.push(event.kind);
      return actual.announce(
        held.on ? { ...args[0], lastSpokenAt: args[1].now } : args[0],
        args[1],
      );
    },
  };
});
import { mount, queryAll, settle, typeInto, type Mounted } from '../testing/mount';
import { END_RIDE_TEXT } from '../ride/EndRideQuestion';
import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  kilograms,
  routeProfile,
  metres,
  seconds,
  SIMULATION_SETPOINT_INTERVAL_SECONDS,
  watts,
  unixSeconds,
  type RoutePoint,
} from '@onyourleft/domain';
import { encodeControlRequest, type SimulationParameters } from '@onyourleft/sensors/protocol';
import { deviceId } from '@onyourleft/sensors';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import { FLAG_FINISHED } from '@onyourleft/protocol';
import { activityId, lapId, recordingSessionId } from '@onyourleft/store';
import { ATHLETE_A, createStoreHarness, seedAthletes } from '@onyourleft/store/testing';

import { LAP_NOTICE_SECONDS } from './hud/lap-text';
import { CANNOT_RECORD_TEXT, NOT_RECORDING_TEXT, RECORDS_ON_RIDE_TEXT } from './StageChooser';
import type { CourseLineEvent } from '../recording/laps';
import { formatDuration } from '../format';
import { ROOM_RECORDING_PAUSED_TEXT } from './room-ride';
import { createRideController } from '../ride/controller';
import { endRideAnswer } from './end-ride-testing';
import { rideLeave, RideLeaveContext } from '../shell/ride-leave';
import { hrefFor, routeById } from '../shell/routes';
import { useRoute } from '../shell/useRoute';
import { CORRECTION_GRADE_STEP_PERCENT_PER_SECOND } from '../net/correction';
import { roomPortOver } from '../net/room-port';
import { frameRider, ManualClock, ScriptedRoom } from '../net/testing';
import { simulatedOpenTrainer } from '../ride/simulated-trainer-testing';
import type { LandUseFeature } from '@onyourleft/map-features';
import { corridorOrigin } from './terrain';
import type { WorldCorridor } from './world-data/corridor';
import { REALISTIC_WORLD_STORAGE_KEY, writeRealisticWorldChoice } from './world-preference';

/**
 * Two kilometres that climb at 4 % and then fall at 4 %.
 *
 * Steep enough that a gradient reaching the trainer is unmistakable, and signed
 * both ways so "the value tracks the route's grade at the rider's distance" is
 * a direction rather than a magnitude.
 */
function hillRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 200; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(index <= 100 ? index * 0.4 : (200 - index) * 0.4),
    });
  }
  return { id: 'route-hill', name: 'Test hill', profile: routeProfile(points), attempts: 0 };
}

/** A rider putting out enough to get up it. */
function pedallingPort(route: RidableRoute): GamePort {
  return {
    listRoutes: () => Promise.resolve([route]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(300), live: true, paired: true },
      cadence: { value: 88, live: true, paired: true },
      heartRate: { value: 142, live: true, paired: true },
    }),
  };
}

/**
 * A view that keeps every frame it is handed. `blind` makes it one with no
 * drawing context, which `GameView` hands no frame after the first: for a ride
 * whose case reads none, as #2524 rides them (`blind-view-wiring.test.tsx`).
 */
function capturingRenderer(frames: SceneFrame[], blind = false): GameRenderer {
  return {
    // #475: never asked — no ride in this file chose the realistic world.
    loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: !blind,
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

/** Everything a trainer was told this test. */
interface Commands {
  readonly written: SimulationParameters[];
  readonly releases: number[];
  /** #503: each request for control, recorded as the write count at the time. */
  readonly requests: number[];
}

/**
 * A trainer port built the way `main.tsx` builds one.
 *
 * ⚠️ Through the **real** `gameTrainerPortOver` — and so the real
 * `gameTrainerFrom` — rather than by returning a hand-made `GameTrainer`, so
 * that a case asserting "a machine with no simulation bit is not written to"
 * or "a workout's trainer is never asked for control" exercises the
 * production decision rather than a fixture's opinion of it. Only the ride
 * controller underneath is a double; the last `describe` below rides a real
 * one against the #44 simulator.
 *
 * @param grants whether the trainer grants control when the Ride press asks
 * for it (#503). A request that is refused leaves `hasControl` as it was.
 */
function trainerPort(
  snapshot: {
    readonly paired: boolean;
    readonly controllable: boolean;
    readonly canSimulate: boolean;
    readonly hasControl: boolean;
    readonly releaseFault?: string | undefined;
  },
  commands: Commands,
  workoutRunning = false,
  grants = true,
): GameTrainerPort {
  const facts = { ...snapshot };
  const control: GradientTrainer = {
    setSimulationParameters: async (parameters) => {
      commands.written.push(parameters);
      return Promise.resolve();
    },
    // #372: the controller's one release — `stop` is no longer on the type.
    letGo: async () => {
      commands.releases.push(commands.written.length);
      return Promise.resolve({ kind: 'stopped' as const });
    },
  };
  return gameTrainerPortOver({
    getSnapshot: () => ({
      trainer: facts,
      workout: workoutRunning ? { status: 'running', rescue: undefined } : undefined,
    }),
    simulationControl: () => control,
    requestTrainerControl: async () => {
      commands.requests.push(commands.written.length);
      if (grants) {
        facts.hasControl = true;
      }
      return Promise.resolve();
    },
    noteGameRideEnded: () => undefined,
    subscribe: () => () => undefined,
  });
}

const READY = {
  paired: true,
  controllable: true,
  canSimulate: true,
  hasControl: true,
} as const;

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  pending = [];
  nowMs = 1_000_000;
  // #3523: these rides are in the stylised world, which is a stored choice
  // since the realistic one became the default.
  writeRealisticWorldChoice(localStorage, false);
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
  // #2072's case runs on fake timers; every other case here on real ones.
  vi.useRealTimers();
  localStorage.removeItem(ANNOUNCEMENTS_STORAGE_KEY);
  localStorage.removeItem(REALISTIC_WORLD_STORAGE_KEY);
});

/** The rider has turned spoken announcements on — off is the default. */
function turnAnnouncementsOn(): void {
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true }),
  );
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

/**
 * How much wall clock one pumped frame covers.
 *
 * ⚠️ Half a second, which is **above** the driver's one-second rate limit only
 * every other frame — so a ride of sixty frames is thirty seconds of road and
 * the write count is bounded by the driver rather than by the frame rate. That
 * is the property under test in "at most one write a second", and a shorter
 * frame would make it vacuous.
 */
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

/** Mount the game, start a ride on the hill, pump `frames` frames. */
async function ride(
  port: GameTrainerPort | undefined,
  frames = 60,
): Promise<{ readonly drawn: SceneFrame[] }> {
  const drawn: SceneFrame[] = [];
  mounted = await mount(
    <GameView
      port={pedallingPort(hillRoute())}
      {...(port === undefined ? {} : { trainer: port })}
      renderer={() => Promise.resolve(capturingRenderer(drawn))}
      now={() => nowMs}
    />,
  );
  await settle();
  await clickThrough(buttonStarting('Ride '));
  await pump(frames);
  await settle();
  return { drawn };
}

describe('the road the game draws reaches the trainer', () => {
  it('writes the route’s gradient while the rider is riding', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    const { drawn } = await ride(trainerPort(READY, commands));

    // The renderer really was driven, or "no gradient" could be "no ride".
    expect(drawn.length).toBeGreaterThan(10);
    // ⚠️ **The assertion that was false for the whole of #362.** It goes red the
    // moment `GameView.start` stops building a session, or the tick stops
    // sampling one — and nothing else in this repository does.
    expect(commands.written.length).toBeGreaterThan(0);
  });

  it('sends the grade at the rider’s distance, climbing', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands));

    // Every write is on the first kilometre at 300 W, which is the climb — so
    // every one of them must be a climb. A driver fed the wrong distance, or a
    // sign lost anywhere between the profile and the control point, lands here.
    expect(commands.written.length).toBeGreaterThan(0);
    for (const parameters of commands.written) {
      expect(parameters.grade).toBeGreaterThan(0);
      expect(parameters.grade).toBeLessThan(5);
    }
    // ⚠️ And at least one of them is the road's **own** 4 %, not merely
    // positive. The rider starts at distance zero, where `route/profile.ts`'s
    // three gradient windows are still filling and the grade reads about 2 % —
    // so a bound of "greater than three" on every write would fail against a
    // perfectly correct ride, and a bound of "greater than zero" alone would
    // pass against a driver stuck on the first sample for ever.
    expect(commands.written.some((parameters) => parameters.grade > 3.5)).toBe(true);
  });

  it('sends the same grades with a mapped town levelled beside the road — #1547', async () => {
    // A ride whose corridor maps built-up land 40–200 m either side of the
    // whole climb: the ground there is levelled (`landform.ts`), and the road
    // and every grade the trainer is sent must not move. The ground beside the
    // road is not the road.
    const route = hillRoute();
    const origin = corridorOrigin(route.profile);
    const block = (from: number, to: number): LandUseFeature => ({
      layer: 'landuse',
      kind: 'residential',
      rings: [Float32Array.of(from, -100, to, -100, to, 2_100, from, 2_100)],
    });
    const corridor: WorldCorridor = {
      routeId: route.id,
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -1_000, maxZ: 3_000 }],
      landUse: [block(40, 200), block(-200, -40)],
      buildings: [],
      paths: [],
      streets: [],
    };
    const rideOnce = async (
      loadWorldCorridor: GamePort['loadWorldCorridor'] | undefined,
    ): Promise<{ readonly grades: number[]; readonly ground: number[] }> => {
      pending = [];
      nowMs = 1_000_000;
      const commands: Commands = { written: [], releases: [], requests: [] };
      // The ground's heights as each frame was drawn: its arrays are lent (#469).
      const ground: number[] = [];
      const renderer: GameRenderer = {
        loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
        create: () => ({
          hasContext: true,
          prepare: () => Promise.resolve(),
          render: (frame: SceneFrame) => {
            const vertices = frame.terrain.mesh.vertices;
            let sum = 0;
            for (let at = 1; at < vertices.length; at += 3) sum += Math.abs(vertices[at] ?? 0);
            ground.push(sum);
          },
          setQuality: () => undefined,
          setRiderKit: () => undefined,
          setSeason: () => undefined,
          resize: () => undefined,
          destroy: () => undefined,
        }),
      };
      mounted = await mount(
        <GameView
          port={{
            ...pedallingPort(route),
            ...(loadWorldCorridor === undefined ? {} : { loadWorldCorridor }),
          }}
          trainer={trainerPort(READY, commands)}
          renderer={() => Promise.resolve(renderer)}
          now={() => nowMs}
        />,
      );
      await settle();
      await clickThrough(buttonStarting('Ride '));
      await pump(40);
      await settle();
      mounted.unmount();
      mounted = undefined;
      return { grades: commands.written.map((parameters) => parameters.grade), ground };
    };
    const without = await rideOnce(undefined);
    const levelled = await rideOnce(() => Promise.resolve({ kind: 'ready', corridor }));
    // Non-vacuity: a ride, writes, and ground that the levelling did move.
    expect(without.grades.length).toBeGreaterThan(5);
    expect(levelled.ground.length).toBeGreaterThan(10);
    expect(levelled.ground).not.toStrictEqual(without.ground);
    expect(levelled.grades).toStrictEqual(without.grades);
  });

  it('does not write faster than the driver allows', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands), 60);
    // Thirty seconds of road at one write a second, and a deadband on top —
    // never sixty, which is what a tick with no rate limit would produce.
    expect(commands.written.length).toBeLessThanOrEqual(31);
  });

  it('writes nothing to a trainer that does not offer simulation mode', async () => {
    // #362's fourth criterion. The one case no trainer in this loop can make.
    const commands: Commands = { written: [], releases: [], requests: [] };
    const { drawn } = await ride(trainerPort({ ...READY, canSimulate: false }, commands));
    expect(drawn.length).toBeGreaterThan(10);
    expect(commands.written).toHaveLength(0);
  });

  it('writes nothing to a trainer that refused control when Ride asked — #503', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    const { drawn } = await ride(
      trainerPort({ ...READY, hasControl: false }, commands, false, false),
    );
    // The ride still starts…
    expect(drawn.length).toBeGreaterThan(10);
    // …the press asked, once, before anything was written…
    expect(commands.requests).toStrictEqual([0]);
    // …and a refused request writes nothing.
    expect(commands.written).toHaveLength(0);
  });

  it('tells the rider in a sentence when the trainer refused control — #503', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort({ ...READY, hasControl: false }, commands, false, false));
    const text = mounted?.container.textContent ?? '';
    expect(text).toContain('did not grant control when you pressed Ride');
    expect(text).toContain('hills on this route are not being sent to it');
  });

  it('writes nothing to a trainer a workout is already driving', async () => {
    // ⚠️ The hazard the review of #362 found, ridden end to end rather than
    // argued at the pure function. `RideSession` is mounted above the router,
    // so a workout started on the Ride screen keeps writing ERG targets to the
    // one control point while the rider is in the game. A second writer at
    // about 1 Hz is the mild half; the sharp half is the release below.
    const commands: Commands = { written: [], releases: [], requests: [] };
    const { drawn } = await ride(trainerPort(READY, commands, true));
    expect(drawn.length).toBeGreaterThan(10);
    expect(commands.written).toHaveLength(0);
    // #503: and the Ride press did not ask for control over it.
    expect(commands.requests).toHaveLength(0);
  });

  it('sends no release when a workout holds the trainer', async () => {
    // ⚠️ **The assertion that is really about safety.** A release is an FTMS
    // Stop, which makes the machine stop listening to this client — so a game
    // ride that ended while a workout was running would leave the workout's
    // clock going and every one of its targets refused or ignored — the silent
    // failure `startWorkout` refuses to start into, arriving after the guard.
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands, true));
    await act(async () => {
      mounted?.unmount();
      await Promise.resolve();
      await Promise.resolve();
    });
    mounted = undefined;
    expect(commands.releases).toHaveLength(0);
  });

  it('tells the rider the workout has the trainer, not that the trainer is broken', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands, true));
    const text = mounted?.container.textContent ?? '';
    expect(text).toContain('workout is driving your trainer');
    expect(text).not.toContain('cannot be controlled');
  });

  it('tells the rider, rather than leaving them to believe the road is flat', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort({ ...READY, canSimulate: false }, commands));
    const text = mounted?.container.textContent ?? '';
    expect(text).toContain('does not offer simulation mode');
  });

  it('says on the picker, before the press, that the trainer will follow the hills — #503', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={trainerPort({ ...READY, hasControl: false }, commands)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    const text = mounted.container.textContent ?? '';
    expect(text).toContain('Your trainer will follow this route’s hills');
    expect(text).toContain('Pressing Ride asks it for control');
    // ⚠️ Not the detour #503 removed, and not a warning that contradicts it.
    expect(text).not.toContain('Ride screen');
    expect(text).not.toContain('will not reach your trainer');
  });

  it('tells the rider on the picker when the last release was not confirmed — #372', async () => {
    // A game ride ends on the picker, not on the Ride screen, and a trainer
    // that refused the Stop may still be holding the hill.
    const commands: Commands = { written: [], releases: [], requests: [] };
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={trainerPort(
          { ...READY, releaseFault: 'The trainer may still be holding resistance.' },
          commands,
        )}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    const text = mounted.container.textContent ?? '';
    expect(text).toContain('Not released');
    expect(text).toContain('may still be holding resistance');
  });

  it('says nothing about a release when there is nothing to say', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={trainerPort(READY, commands)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    expect(mounted.container.textContent ?? '').not.toContain('Not released');
  });

  it('says nothing about the road when there is no trainer at all', async () => {
    // A rider on a power meter has not asked to be driven and is not nagged.
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort({ ...READY, paired: false }, commands));
    const text = mounted?.container.textContent ?? '';
    expect(text).not.toContain('will not reach your trainer');
    expect(text).not.toContain('is not reaching your trainer');
  });

  it('is happy with no trainer port at all', async () => {
    // Safari, Firefox, and the accessibility suite, which renders this route
    // with no ports whatever.
    const { drawn } = await ride(undefined);
    expect(drawn.length).toBeGreaterThan(10);
  });

  it('shows the rider what the trainer is being told', async () => {
    // The rider-visible evidence `docs/validation/0002` Part I asks somebody
    // with a trainer in front of them to read.
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands));
    expect(mounted?.container.textContent ?? '').toContain('Trainer: simulating');
  });

  it('releases the trainer when the rider ends the ride', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands));
    expect(commands.releases).toHaveLength(0);

    await endTheRide();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(commands.releases).toHaveLength(1);
  });

  it('releases nothing while the end-of-ride question is open, nor on Keep riding (#2349)', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands));
    await clickThrough(buttonStarting('End ride'));
    // #2381: nothing is recorded under this ride, so the question is one step.
    expect(document.querySelector('[data-oyl-end-ride]')).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(commands.releases).toHaveLength(0);
    await clickThrough(endRideAnswer(document, 'Keep riding'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(commands.releases).toHaveLength(0);
    // The ride is on: End ride is back, on the stage.
    expect(buttonStarting('End ride')).toBeDefined();
    expect(document.querySelector('.oyl-game--riding')).not.toBeNull();
  });

  it('asks, and releases nothing, when the browser’s Back or a typed address would leave the stage (#2349’s review, B2)', async () => {
    // The router the shell uses, over this stage: a change of route unmounts
    // the game, as `AppShell`'s `ViewBoundary key={route.id}` does, unless the
    // stage takes it (`shell/ride-leave.ts`).
    const leave = rideLeave();
    function Routed({ children }: { readonly children: JSX.Element }): JSX.Element {
      const match = useRoute(undefined, 'synchronous', leave);
      return (
        <RideLeaveContext value={leave}>
          {match.route.id === 'game' ? children : <p>elsewhere</p>}
        </RideLeaveContext>
      );
    }
    const gameAt = hrefFor(routeById('game'));
    const awayAt = hrefFor(routeById('routes'));
    globalThis.location.hash = awayAt;
    globalThis.location.hash = gameAt;
    await settle();
    const commands: Commands = { written: [], releases: [], requests: [] };
    mounted = await mount(
      <Routed>
        <GameView
          port={pedallingPort(hillRoute())}
          trainer={trainerPort(READY, commands)}
          renderer={() => Promise.resolve(capturingRenderer([]))}
          now={() => nowMs}
        />
      </Routed>,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await pump(20);
    await settle();
    expect(commands.written.length).toBeGreaterThan(0);
    const asked = (): string | null =>
      document.querySelector('[data-oyl-end-ride]')?.getAttribute('data-oyl-end-ride') ?? null;
    const away = async (by: 'typed' | 'back'): Promise<void> => {
      await act(async () => {
        if (by === 'typed') {
          globalThis.location.hash = awayAt;
        } else {
          globalThis.history.back();
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      await settle();
    };

    for (const by of ['typed', 'back'] as const) {
      const writes = commands.written.length;
      await away(by);
      // Asked, on the stage, with the address put back and nothing released
      // or written.
      expect(asked()).toBe('ask');
      expect(document.querySelector('.oyl-game--riding')).not.toBeNull();
      expect(globalThis.location.hash).toBe(gameAt);
      expect(commands.releases).toEqual([]);
      expect(commands.written.length).toBe(writes);
      // Keep riding: the stage, as it was, and still nothing sent.
      await clickThrough(endRideAnswer(document, 'Keep riding'));
      expect(asked()).toBeNull();
      expect(document.querySelector('.oyl-game--riding')).not.toBeNull();
      expect(commands.releases).toEqual([]);
      expect(commands.written.length).toBe(writes);
    }

    // A second attempt with the question open is Keep riding, as Android's
    // back is (#2356), and sends nothing; only an answer that ends the ride
    // releases the gradient. (Nothing is recorded under this ride, so the
    // question is #2381's one step; `GameView.test.tsx` §"#2349" holds the
    // same of the discard step.)
    for (const by of ['typed', 'back'] as const) {
      const writes = commands.written.length;
      await away(by);
      expect(asked()).toBe('ask');
      await away(by);
      expect(asked()).toBeNull();
      expect(document.querySelector('.oyl-game--riding')).not.toBeNull();
      expect(globalThis.location.hash).toBe(gameAt);
      expect(commands.releases).toEqual([]);
      expect(commands.written.length).toBe(writes);
    }
    await away('typed');
    await clickThrough(endRideAnswer(document, 'End ride'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(commands.releases).toHaveLength(1);
    expect(document.querySelector('.oyl-game--riding')).toBeNull();
    // Off the stage, nothing is asked: the router goes where it is sent. The
    // game unmounts and its cleanup runs `teardown` again, which must not
    // release a second time — validation 0002 L7's last step (#2356).
    await away('typed');
    expect(document.body.textContent).toContain('elsewhere');
    expect(commands.releases).toHaveLength(1);
  });

  it('asks the browser’s own prompt before a real unload on the stage, and not on the picker (#2349’s review, B2)', async () => {
    const unload = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true });
      globalThis.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands));
    expect(unload()).toBe(true);
    await endTheRide();
    expect(document.querySelector('.oyl-game--riding')).toBeNull();
    expect(unload()).toBe(false);
  });

  it('releases the trainer when the rider navigates away mid-ride', async () => {
    // The effect's cleanup path — validation 0002 L7, a different line of code
    // making the same claim as End ride. A leaked simulation setpoint is
    // resistance left on a machine with nothing on screen to explain it.
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands));
    await act(async () => {
      mounted?.unmount();
      await Promise.resolve();
      await Promise.resolve();
    });
    mounted = undefined;
    expect(commands.releases).toHaveLength(1);
  });
});

describe('past a point-to-point route’s end, the trainer eases to flat — #3345', () => {
  /**
   * 300 m north falling at 6 %, and the end. A descent, so a ride at 300 W
   * reaches its end in a few dozen frames; steep, so the grade at the end is
   * still a descent after the profile's gradient windows have eased its last
   * metres.
   */
  function shortDescent(): RidableRoute {
    const points: RoutePoint[] = [];
    for (let index = 0; index <= 30; index += 1) {
      points.push({
        position: geographicPosition(
          degreesLatitude(51.5 + (index * 10) / 111_320),
          degreesLongitude(-0.12),
        ),
        elevation: altitudeMetres(40 - index * 0.6),
      });
    }
    return {
      id: 'route-short-descent',
      name: 'A short descent',
      profile: routeProfile(points),
      attempts: 0,
    };
  }

  /** The finish's question, which opens on the frame the rider crosses the line. */
  function atTheFinish(): boolean {
    return (
      document.querySelector('[data-oyl-end-ride]')?.getAttribute('aria-label') ===
      END_RIDE_TEXT.finishLabel
    );
  }

  /**
   * Mounts the game on {@link shortDescent}, starts it with `start`, rides to
   * the line and `framesPast` frames past it, and says how many writes the
   * trainer had been handed when the rider crossed the line.
   */
  async function rideOnPastTheEnd(
    trainer: GameTrainerPort,
    framesPast: number,
    start: () => Promise<void> = () => clickThrough(buttonStarting('Ride ')),
  ): Promise<{ readonly atTheLine: number | undefined }> {
    globalThis.location.hash = '#/game';
    mounted = await mount(
      <GameView
        port={pedallingPort(shortDescent())}
        trainer={trainer}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    await start();
    for (let frame = 0; frame < 120 && !atTheFinish(); frame += 1) await pump(1);
    const crossed = atTheFinish();
    const atTheLine = crossed ? trainerWrites() : undefined;
    await pump(framesPast);
    await settle();
    return { atTheLine };
  }

  let trainerWrites: () => number = () => 0;

  afterEach(() => {
    globalThis.location.hash = '';
    trainerWrites = () => 0;
  });

  it('walks the trainer to 0 % past the end, a bounded step a write and never away from flat, then holds it', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    trainerWrites = () => commands.written.length;
    const { atTheLine } = await rideOnPastTheEnd(trainerPort(READY, commands), 24);

    expect(atTheLine).toBeDefined();
    const grades = commands.written.map((parameters) => Number(parameters.grade));
    const line = atTheLine ?? grades.length;
    // Non-vacuity: the descent reached the trainer, and the ride crossed the line on it.
    expect(grades[line - 1]).toBeLessThan(-2);
    const past = grades.slice(line);
    expect(past.length).toBeGreaterThanOrEqual(2);
    for (let index = line; index < grades.length; index += 1) {
      const before = grades[index - 1] ?? Number.NaN;
      const grade = grades[index] ?? Number.NaN;
      const at = `write ${String(index - line + 1)} past the end: ${String(before)} % to ${String(grade)} %`;
      // Never a step larger than the existing bound: 1 % a write, at most one a second.
      expect(Math.abs(grade - before), at).toBeLessThanOrEqual(
        CORRECTION_GRADE_STEP_PERCENT_PER_SECOND * SIMULATION_SETPOINT_INTERVAL_SECONDS + 1e-9,
      );
      // Monotonic, up toward flat and never over it.
      expect(grade, at).toBeGreaterThanOrEqual(before);
      expect(grade, at).toBeLessThanOrEqual(0);
      // And the wire's own encoder takes it.
      expect(() =>
        encodeControlRequest({
          opCode: 'set-simulation-parameters',
          parameters: commands.written[index] as SimulationParameters,
        }),
      ).not.toThrow();
    }
    // Flat, and held there: the last write is 0 %, and ten seconds on writes nothing.
    expect(past.at(-1)).toBe(0);
    const flat = commands.written.length;
    await pump(20);
    expect(commands.written).toHaveLength(flat);
    expect(commands.releases).toHaveLength(0);
  });

  it('stops the ease with the ride: End ride at the finish releases the trainer and writes nothing more', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    trainerWrites = () => commands.written.length;
    const { atTheLine } = await rideOnPastTheEnd(trainerPort(READY, commands), 2);
    expect(atTheLine).toBeDefined();
    // Mid-ease: not flat yet.
    expect(commands.written.at(-1)?.grade).toBeLessThan(0);

    await clickThrough(endRideAnswer(document, 'End ride'));
    await settle();
    const ended = commands.written.length;
    expect(commands.releases).toEqual([ended]);
    await pump(20);
    await settle();
    expect(commands.written).toHaveLength(ended);
  });

  it('writes nothing past the end to a trainer a workout is driving in ERG', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    trainerWrites = () => commands.written.length;
    const { atTheLine } = await rideOnPastTheEnd(trainerPort(READY, commands, true), 24);
    // The ride crossed the line, and the workout's trainer was handed no grade at all.
    expect(atTheLine).toBe(0);
    expect(commands).toEqual({ written: [], releases: [], requests: [] });
  });

  it('writes nothing past the end from the picker’s Preview without a trainer, with a trainer ready', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    trainerWrites = () => commands.written.length;
    const { atTheLine } = await rideOnPastTheEnd(trainerPort(READY, commands), 24, async () => {
      const container = mounted?.container ?? document.body;
      const box = container.querySelector<HTMLInputElement>(
        '.oyl-chooser__preview input[type=number]',
      );
      expect(box).not.toBeNull();
      if (box !== null) await typeInto(box, '300');
      await clickThrough(buttonStarting('Preview '));
      await settle();
    });
    expect(atTheLine).toBe(0);
    expect(commands).toEqual({ written: [], releases: [], requests: [] });
  });
});

describe('the Ride press asks the trainer for control — #503', () => {
  it('asks for nothing and writes nothing until the rider presses Ride', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={trainerPort({ ...READY, hasControl: false }, commands)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
    // Re-rendering the picker reads the trainer again; reading is not asking.
    await settle();
    expect(commands.requests).toHaveLength(0);
    expect(commands.written).toHaveLength(0);
    expect(commands.releases).toHaveLength(0);

    await clickThrough(buttonStarting('Ride '));
    await pump(20);
    await settle();

    // Exactly one request, before the first write, and then the road.
    expect(commands.requests).toStrictEqual([0]);
    expect(commands.written.length).toBeGreaterThan(0);
    expect(mounted.container.textContent ?? '').toContain('Trainer: simulating');
  });

  it('does not ask a trainer that already has control', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort(READY, commands));
    expect(commands.requests).toHaveLength(0);
    expect(commands.written.length).toBeGreaterThan(0);
  });

  for (const [state, snapshot] of [
    ['no-simulation', { ...READY, hasControl: false, canSimulate: false }],
    ['not-controllable', { ...READY, hasControl: false, controllable: false }],
  ] as const) {
    it(`asks nothing of and writes nothing to a ${state} trainer`, async () => {
      const commands: Commands = { written: [], releases: [], requests: [] };
      const { drawn } = await ride(trainerPort(snapshot, commands));
      expect(drawn.length).toBeGreaterThan(10);
      expect(commands.requests).toHaveLength(0);
      expect(commands.written).toHaveLength(0);
    });
  }

  it('asks nothing when a workout is holding the trainer without control — the workout notice shows', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort({ ...READY, hasControl: false }, commands, true));
    expect(commands.requests).toHaveLength(0);
    expect(commands.written).toHaveLength(0);
    expect(mounted?.container.textContent ?? '').toContain('workout is driving your trainer');
  });

  /**
   * ⚠️ A port that asks whenever it is asked — NOT `gameTrainerPortOver`,
   * whose own guard would hide a `GameView` that asked in the wrong state. This
   * is what holds the component's gate on its own.
   */
  function rawPort(kind: GameTrainer['kind'], requests: number[], fails = false): GameTrainerPort {
    return {
      readTrainer: () => ({ kind, control: undefined }),
      askForControlOnRide: async () => {
        requests.push(requests.length);
        return fails ? Promise.reject(new Error('Control Not Permitted')) : Promise.resolve();
      },
      workoutRescue: () => undefined,
      recordingMayStop: () => false,
      gameRideEnded: () => undefined,
      rideMovingSeconds: () => undefined,
      watchRide: () => () => undefined,
    };
  }

  for (const kind of ['none', 'workout', 'not-controllable', 'no-simulation'] as const) {
    it(`GameView itself asks nothing of a ${kind} trainer, whatever the port would do`, async () => {
      const requests: number[] = [];
      const { drawn } = await ride(rawPort(kind, requests), 4);
      expect(drawn.length).toBeGreaterThan(0);
      expect(requests).toHaveLength(0);
    });
  }

  it('starts the ride and says so when the request itself throws', async () => {
    const requests: number[] = [];
    const { drawn } = await ride(rawPort('no-control', requests, true), 4);
    expect(requests).toHaveLength(1);
    expect(drawn.length).toBeGreaterThan(0);
    expect(mounted?.container.textContent ?? '').toContain(
      'did not grant control when you pressed Ride',
    );
  });

  it('asks again on the next ride after a refusal, and only on the press', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    await ride(trainerPort({ ...READY, hasControl: false }, commands, false, false), 4);
    expect(commands.requests).toHaveLength(1);
    await endTheRide();
    await settle();
    // Back on the picker: nothing asked by being there.
    expect(commands.requests).toHaveLength(1);
    await clickThrough(buttonStarting('Ride '));
    await settle();
    expect(commands.requests).toHaveLength(2);
  });
});

describe('a standing notice gives the route panel back once it has been read — #437', () => {
  // #2593: the hill route starts on a climb, and the climb callout stands in
  // the notice cell of its own accord once the notice is put away — which is
  // `climb-callout.test.tsx`'s. These cases are the standing notice's alone,
  // so the rider has turned the callout off, as Settings would.
  beforeEach(() => {
    writeHudLayout(localStorage, { hidden: [], textSize: 'normal', climbCallout: false });
  });
  afterEach(() => {
    localStorage.removeItem(HUD_LAYOUT_STORAGE_KEY);
  });

  // `FRAME_MS` is half a second of ride per pumped frame.
  const framesFor = (seconds: number): number => Math.ceil((seconds * 1000) / FRAME_MS);

  function noticeParts() {
    const container = mounted?.container ?? document;
    const wrapper = container.querySelector<HTMLElement>('.oyl-hud__notices');
    const toggle = queryAll<HTMLButtonElement>(container, 'button').find(
      (button) => button.textContent === 'Trainer notice',
    );
    return { wrapper, toggle };
  }

  it('stands open at the start of a ride, with a control that says so', async () => {
    await ride(trainerPort(READY, { written: [], releases: [], requests: [] }, true), 4);
    const { wrapper, toggle } = noticeParts();

    expect(wrapper?.classList.contains('oyl-hud__notices--collapsed')).toBe(false);
    expect(wrapper?.textContent).toContain('workout is driving your trainer');
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle?.getAttribute('aria-controls')).toBe(
      wrapper?.querySelector('[id]')?.getAttribute('id'),
    );
  });

  it(`puts itself away after ${String(STANDING_NOTICE_SECONDS)} s of ride — and the sentence is still there to be read`, async () => {
    await ride(
      trainerPort(READY, { written: [], releases: [], requests: [] }, true),
      framesFor(STANDING_NOTICE_SECONDS) + 4,
    );
    const { wrapper, toggle } = noticeParts();

    expect(wrapper?.classList.contains('oyl-hud__notices--collapsed')).toBe(true);
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    // ⚠️ Collapsed is visually hidden by CLIP, never removed: a screen-reader
    // user who has not reached the sentence yet still can. None of the three
    // things that would take it out of the accessibility tree is present.
    expect(wrapper?.textContent).toContain('workout is driving your trainer');
    // Every element from the sentence up to the wrapper — the status glyph is
    // `aria-hidden` on purpose and is not the sentence.
    const sentence = wrapper?.querySelector('p');
    const chain: Element[] = [];
    for (let at: Element | null | undefined = sentence; at && at !== wrapper?.parentElement;) {
      chain.push(at);
      at = at.parentElement;
    }
    expect(chain.length).toBeGreaterThanOrEqual(3);
    for (const element of chain) {
      expect(element.hasAttribute('hidden')).toBe(false);
      expect(element.getAttribute('aria-hidden')).not.toBe('true');
      expect((element as HTMLElement).style.display).not.toBe('none');
    }
  });

  it('is the rider’s to open and close, whatever the clock says', async () => {
    await ride(
      trainerPort(READY, { written: [], releases: [], requests: [] }, true),
      framesFor(STANDING_NOTICE_SECONDS) + 4,
    );
    await clickThrough(noticeParts().toggle);
    expect(noticeParts().toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(noticeParts().wrapper?.classList.contains('oyl-hud__notices--collapsed')).toBe(false);

    await pump(20);
    // Opened by the rider, it stays open: the clock only decides for a rider
    // who has not chosen.
    expect(noticeParts().toggle?.getAttribute('aria-expanded')).toBe('true');

    await clickThrough(noticeParts().toggle);
    expect(noticeParts().wrapper?.classList.contains('oyl-hud__notices--collapsed')).toBe(true);
  });

  // #437's first criterion names the four noticed trainer states, and each has
  // its own sentence in `trainer-port.ts` §`trainerRoadNotice`.
  for (const [state, snapshot, workoutRunning] of [
    ['workout', READY, true],
    ['not-controllable', { ...READY, controllable: false }, false],
    ['no-simulation', { ...READY, canSimulate: false }, false],
    ['no-control', { ...READY, hasControl: false }, false],
  ] as const) {
    it(`gives the route panel back in the ${state} state`, async () => {
      await ride(
        // #503: `no-control` stands only once the Ride press has been refused.
        trainerPort(snapshot, { written: [], releases: [], requests: [] }, workoutRunning, false),
        framesFor(STANDING_NOTICE_SECONDS) + 4,
      );
      const { wrapper, toggle } = noticeParts();
      expect(toggle).toBeDefined();
      expect(wrapper?.classList.contains('oyl-hud__notices--collapsed')).toBe(true);
      expect(mounted?.container.querySelector('.oyl-hud__route')).not.toBeNull();
    });
  }

  it('stands open again at the start of the next ride', async () => {
    // A rider who put the notice away on one ride has not read the next one's.
    await ride(trainerPort(READY, { written: [], releases: [], requests: [] }, true), 4);
    await clickThrough(noticeParts().toggle);
    expect(noticeParts().toggle?.getAttribute('aria-expanded')).toBe('false');

    await endTheRide();
    await clickThrough(buttonStarting('Ride '));
    await pump(2);
    expect(noticeParts().toggle?.getAttribute('aria-expanded')).toBe('true');
  });

  it('offers no toggle when there is nothing standing', async () => {
    await ride(trainerPort(READY, { written: [], releases: [], requests: [] }), 4);
    expect(noticeParts().toggle).toBeUndefined();
    expect(noticeParts().wrapper).toBeNull();
  });
});

describe('pair, open the game, press Ride — the whole path, against the #44 simulator (#503)', () => {
  /**
   * The owner's afternoon on 2026-09-23, without the detour: a trainer paired
   * and never given control, the game opened, *Ride* pressed — and no visit to
   * the Ride screen. Everything below the port is real: the ride controller
   * `main.tsx` builds, its `requestTrainerControl`, `createTrainerControl`, and
   * the simulator's own FTMS state machine, which refuses a gradient from a
   * client that does not hold control. What is read back is what the MACHINE
   * holds, not what a double was handed.
   */
  /**
   * #2381, round 3: faults put into the rig's store, so a REAL controller can
   * be driven into each state `canStartNewRide` refuses on. Each is read at
   * the write, so a test turns one on after the recording has started.
   */
  interface BenchFaults {
    /** A checkpoint's write, its chunk or its header: an error to throw, or nothing. */
    chunk?: () => 'hang' | Error | undefined;
    /** The finished ride's save: `hang` (never answers), an error, or nothing. */
    save?: () => 'hang' | Error | undefined;
  }

  async function onTheBench(refuseControl: boolean, faults: BenchFaults = {}) {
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
        putRecordingSession: async (record) => {
          const fault = faults.chunk?.();
          if (fault === 'hang') return new Promise<never>(() => undefined);
          if (fault !== undefined) throw fault;
          return harness.write(async (store) => store.putRecordingSession(record));
        },
        appendRecordingChunk: async (chunk) => {
          const fault = faults.chunk?.();
          if (fault === 'hang') return new Promise<never>(() => undefined);
          if (fault !== undefined) throw fault;
          return harness.write(async (store) => store.appendRecordingChunk(chunk));
        },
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
      openTrainer: simulatedOpenTrainer(bench, { written, refuseControl }),
      // #784: the ride is saved to the library as `main.tsx` saves one, through
      // the real store, so what a group ride leaves in it can be read back.
      rideSave: {
        newActivityId: () => activityId('the-ride'),
        newLapId: () => lapId(`lap-${String((mintedLaps += 1))}`),
        timeZone: 'Europe/London',
        store: {
          putFinishedRide: (ride) => {
            const fault = faults.save?.();
            if (fault === 'hang') return new Promise<never>(() => undefined);
            if (fault !== undefined) return Promise.reject(fault);
            return harness.write(async (store) => {
              const id = await store.putFinishedRide(ride);
              savedIds.push(id);
              return id;
            });
          },
        },
      },
    });
    await controller.pair('trainer');
    return {
      controller,
      written,
      bench,
      harness,
      savedIds,
      machine: () => bench.device(deviceId('kickr')).inspect().ftms,
      done: async () => {
        controller.dispose();
        await harness.destroy();
      },
    };
  }

  async function openTheGame(trainer: GameTrainerPort): Promise<void> {
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={trainer}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await settle();
  }

  /** Let the control point's queue reach its writes and hear their answers. */
  async function flush(): Promise<void> {
    for (let index = 0; index < 10; index += 1) {
      await settle();
    }
  }

  it('takes control on the press and the trainer holds the route’s climb', async () => {
    const rig = await onTheBench(false);
    expect(rig.controller.getSnapshot().trainer.hasControl).toBe(false);

    await openTheGame(gameTrainerPortOver(rig.controller));
    // Entering the game screen writes nothing at all to the machine.
    expect(rig.written).toHaveLength(0);

    await clickThrough(buttonStarting('Ride '));
    await flush();
    await pump(30);
    await flush();

    // One Request Control, first, and it was the rider's press that sent it.
    expect(rig.written[0]?.[0]).toBe(0x00);
    expect(rig.written.filter((write) => write[0] === 0x00)).toHaveLength(1);
    expect(rig.controller.getSnapshot().trainer.hasControl).toBe(true);
    // ⚠️ Read from the machine: the simulator accepts a gradient only from a
    // client that holds control, so a grade here is the whole path working.
    expect(rig.written.some((write) => write[0] === 0x11)).toBe(true);
    expect(rig.machine()?.simulation?.grade).toBeGreaterThan(0);
    await rig.done();
  });

  it('keeps recording on this device while the room is lost — the recorder does not depend on the room (#782)', async () => {
    const rig = await onTheBench(false);
    await rig.controller.start();
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={gameTrainerPortOver(rig.controller)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        room={roomPortOver(() => room.link(), { timers: clock, now: () => nowMs })}
        roomId="room-1"
        riderMass={kilograms(72)}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await flush();
    room.accept();
    room.welcome(0);
    const rideFor = async (frames: number): Promise<void> => {
      // The bench keeps whole seconds; the game's frames are half of one.
      for (let index = 0; index < frames; index += 1) {
        await clock.advance(FRAME_MS);
        if (index % 2 === 1) {
          rig.bench.advance(seconds(1));
          await rig.controller.tick(rig.bench.now);
        }
        await pump(1);
      }
    };
    await rideFor(10);
    const before = rig.controller.getSnapshot().elapsedSeconds;
    // The room goes, and nothing answers for the rest of the test.
    room.ticketAnswer = () => ({ kind: 'unreachable' });
    room.closeFromServer(1006);
    await rideFor(20);
    const snapshot = rig.controller.getSnapshot();
    expect(snapshot.phase).toBe('recording');
    expect(snapshot.elapsedSeconds).toBeGreaterThanOrEqual(before + 9);
    expect(mounted?.container.textContent).toContain('connection was lost');
    await rig.done();
  });

  it('saves a group ride to the library exactly as a solo ride, with nothing of any other rider in it (#784)', async () => {
    const rig = await onTheBench(false);
    await rig.controller.start();
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={gameTrainerPortOver(rig.controller)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        room={roomPortOver(() => room.link(), { timers: clock, now: () => nowMs })}
        roomId="room-1"
        riderMass={kilograms(72)}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await flush();
    room.accept();
    room.welcome(0);
    // Two other riders, at distances and speeds nothing of this rider's could
    // be, with seat numbers nothing else here uses.
    const OTHERS = [frameRider(41, 777.7, 13.37), frameRider(42, 1234.5, 11.11)];
    for (let index = 0; index < 20; index += 1) {
      await clock.advance(FRAME_MS);
      if (index % 2 === 1) {
        room.frame(index, [frameRider(0, index * 3), ...OTHERS]);
        rig.bench.advance(seconds(1));
        await rig.controller.tick(rig.bench.now);
      }
      await pump(1);
    }
    // The room was really in the ride: its riders were drawn.
    expect(mounted?.container.textContent).toContain('Nearby');
    rig.controller.armStop();
    await rig.controller.confirmStop();
    await flush();
    expect(rig.controller.getSnapshot().saveState).toBe('saved');
    expect(rig.savedIds).toEqual(['the-ride']);
    // Read back on a fresh connection, as the library reads it.
    const [activity, streams] = await rig.harness.read(async (store) => [
      await store.getActivity(ATHLETE_A, activityId('the-ride')),
      await store.getStreamSet(ATHLETE_A, activityId('the-ride')),
    ]);
    expect(activity).toBeDefined();
    const everything = JSON.stringify({ activity, streams }, (_key, value: unknown) =>
      value instanceof Float64Array || value instanceof Float32Array ? [...value] : value,
    );
    for (const trace of ['777.7', '1234.5', '13.37', '11.11', 'room-1', '"riderId"']) {
      expect(everything, trace).not.toContain(trace);
    }
    await rig.done();
  });

  /**
   * #785 through every real piece at once (#1360's review, N8): the room
   * admits the rider, `GameView` asks the REAL controller for a recording,
   * the race is ridden, *End ride* notes it, the ride is stopped and saved,
   * and the race is read back from the store on a fresh connection.
   */
  describe('a ride in a private race, saved with its race — #785', () => {
    /** Sixty flat metres, not a loop: a race's line a rider can reach in a test. */
    const shortRoute = (): RidableRoute => {
      const points: RoutePoint[] = [];
      for (let index = 0; index <= 6; index += 1) {
        points.push({
          position: geographicPosition(
            degreesLatitude(51.5 + (index * 10) / 111_320),
            degreesLongitude(-0.12),
          ),
          elevation: altitudeMetres(20),
        });
      }
      return { id: 'route-short', name: 'Test sprint', profile: routeProfile(points), attempts: 0 };
    };

    async function raceOn(route: RidableRoute) {
      const rig = await onTheBench(false);
      const clock = new ManualClock();
      const room = new ScriptedRoom();
      mounted = await mount(
        <GameView
          port={pedallingPort(route)}
          trainer={gameTrainerPortOver(rig.controller)}
          renderer={() => Promise.resolve(capturingRenderer([]))}
          now={() => nowMs}
          room={roomPortOver(() => room.link(), { timers: clock, now: () => nowMs })}
          roomId="room-1"
          riderMass={kilograms(72)}
        />,
      );
      await settle();
      await clickThrough(buttonStarting('Ride '));
      await flush();
      // Nothing is recorded before the room has let the rider in (N6).
      expect(rig.controller.getSnapshot().phase).toBe('idle');
      room.accept();
      room.welcome(0, 'race');
      /** `at`: where the ROOM has this rider on each of its frames, or no word of them. */
      const rideFor = async (frames: number, at?: number): Promise<void> => {
        for (let index = 0; index < frames; index += 1) {
          await clock.advance(FRAME_MS);
          if (index % 2 === 1) {
            room.frame(index, at === undefined ? [] : [frameRider(0, at)]);
            // In `act`: the HUD's moving time is the controller's, and moves on its tick.
            await act(async () => {
              rig.bench.advance(seconds(1));
              await rig.controller.tick(rig.bench.now);
            });
          }
          await pump(1);
        }
      };
      return { rig, room, rideFor };
    }

    async function endAndSave(rig: Awaited<ReturnType<typeof onTheBench>>) {
      await endAndSaveOnTheHud(rig.controller);
      await flush();
      expect(rig.controller.getSnapshot().saveState).toBe('saved');
      const activity = await rig.harness.read(async (store) =>
        store.getActivity(ATHLETE_A, activityId('the-ride')),
      );
      return activity?.rideFacts?.races;
    }

    it('records once the room admits the rider, and saves the room’s place with the ride', async () => {
      const { rig, room, rideFor } = await raceOn(hillRoute());
      await rideFor(2);
      // A ride in a room always records — the real controller, started by the game.
      expect(rig.controller.getSnapshot().phase).toBe('recording');
      await rideFor(8);
      room.send({ type: 'finish', order: [3, 0] });
      await rideFor(2);
      expect(await endAndSave(rig)).toEqual([{ roomId: 'room-1', place: 2, finishers: 2 }]);
      await rig.done();
    });

    /**
     * N2, by the ROOM's word on where the rider is (#1360's re-review, R1 and
     * R2): its frames place this rider exactly on the sixty-metre line, a few
     * metres short of it, or past it — whatever this device's own odometer
     * says, which at 300 W is well past the line in twenty seconds.
     */
    it.each([
      ['exactly on the line', 60, true],
      ['past the line', 64.3, true],
      ['three metres short of the line', 57, false],
      ['a decimetre short of the line', 59.9, false],
    ])(
      'saves a rider the room has %s, who ended the ride before the room’s order (N2)',
      async (_where, at, crossed) => {
        const { rig, rideFor } = await raceOn(shortRoute());
        await rideFor(40, at);
        expect(rig.controller.getSnapshot().phase).toBe('recording');
        expect(await endAndSave(rig)).toEqual([
          crossed
            ? { roomId: 'room-1', place: null, finishers: null, crossedTheLine: true }
            : { roomId: 'room-1', place: null, finishers: null },
        ]);
        await rig.done();
      },
    );

    /**
     * #1364: the room's standings have the rider across the line, second of
     * the three it has across, before its `finish` — and the rider ends the
     * ride. Their place among those across is saved with the race, by the
     * room's word: its flags and its order, read through the real session.
     */
    it('saves the place among the riders the room’s standings have across, for a rider who ended before the room’s order (#1364)', async () => {
      const { rig, room, rideFor } = await raceOn(shortRoute());
      await rideFor(38, 64.3);
      const row = (riderId: number, flags: number) => ({
        riderId,
        gapDeciseconds: 0,
        wattsPerKilogramTenths: 0,
        flags,
      });
      room.standings(40, [
        row(3, FLAG_FINISHED),
        row(0, FLAG_FINISHED),
        row(5, FLAG_FINISHED),
        row(7, 0),
      ]);
      await rideFor(2, 64.3);
      expect(await endAndSave(rig)).toEqual([
        {
          roomId: 'room-1',
          place: null,
          finishers: null,
          crossedTheLine: true,
          placeAcross: 2,
          across: 3,
        },
      ]);
      await rig.done();
    });

    it('saves a rider who left the race short of the line as having left it', async () => {
      const { rig, rideFor } = await raceOn(hillRoute());
      await rideFor(6);
      expect(await endAndSave(rig)).toEqual([{ roomId: 'room-1', place: null, finishers: null }]);
      await rig.done();
    });

    it('says, in the room’s notice, that the recording under it is paused — and resumes nothing (N1)', async () => {
      const rig = await onTheBench(false);
      await rig.controller.start();
      await rig.controller.pause();
      const clock = new ManualClock();
      const room = new ScriptedRoom();
      mounted = await mount(
        <GameView
          port={pedallingPort(hillRoute())}
          trainer={gameTrainerPortOver(rig.controller)}
          renderer={() => Promise.resolve(capturingRenderer([]))}
          now={() => nowMs}
          room={roomPortOver(() => room.link(), { timers: clock, now: () => nowMs })}
          roomId="room-1"
          riderMass={kilograms(72)}
        />,
      );
      await settle();
      await clickThrough(buttonStarting('Ride '));
      await flush();
      room.accept();
      room.welcome(0);
      for (let index = 0; index < 4; index += 1) {
        await clock.advance(FRAME_MS);
        await pump(1);
      }
      expect(mounted?.container.textContent).toContain(ROOM_RECORDING_PAUSED_TEXT);
      // #516: only the rider's own Resume resumes a ride.
      expect(rig.controller.getSnapshot().phase).toBe('paused');
      await act(async () => {
        await rig.controller.resume();
      });
      await pump(1);
      expect(mounted?.container.textContent).not.toContain(ROOM_RECORDING_PAUSED_TEXT);
      await rig.done();
    });

    /** A room ride on the bench, its recording started and in the state `paused` asks for. */
    async function inARoom(pausedOnTheRideScreen: boolean) {
      const rig = await onTheBench(false);
      await rig.controller.start();
      if (pausedOnTheRideScreen) await rig.controller.pause();
      const clock = new ManualClock();
      const room = new ScriptedRoom();
      mounted = await mount(
        <GameView
          port={pedallingPort(hillRoute())}
          trainer={gameTrainerPortOver(rig.controller)}
          renderer={() => Promise.resolve(capturingRenderer([]))}
          now={() => nowMs}
          room={roomPortOver(() => room.link(), { timers: clock, now: () => nowMs })}
          roomId="room-1"
          riderMass={kilograms(72)}
        />,
      );
      await settle();
      await clickThrough(buttonStarting('Ride '));
      await flush();
      room.accept();
      room.welcome(0);
      for (let index = 0; index < 4; index += 1) {
        await clock.advance(FRAME_MS);
        await pump(1);
      }
      return rig;
    }

    it('pauses the recording on the HUD’s Pause and resumes it on its Resume, with no notice between (#2656)', async () => {
      const rig = await inARoom(false);
      expect(rig.controller.getSnapshot().phase).toBe('recording');
      await clickThrough(buttonStarting('Pause'));
      await flush();
      expect(rig.controller.getSnapshot().phase).toBe('paused');
      // The HUD's own Resume is in view, and it resumes this pause: the
      // notice that sends a rider to the Ride screen would be false.
      expect(mounted?.container.textContent).not.toContain(ROOM_RECORDING_PAUSED_TEXT);
      expect(
        queryAll(mounted?.container ?? document, '.oyl-status').filter((each) =>
          (each.textContent ?? '').includes('Room:'),
        ),
      ).toHaveLength(0);
      await clickThrough(buttonStarting('Resume'));
      await flush();
      expect(rig.controller.getSnapshot().phase).toBe('recording');
      await rig.done();
    });

    it('leaves a recording the rider paused on the Ride screen paused through the HUD’s Pause and Resume (#2656, #516)', async () => {
      const rig = await inARoom(true);
      expect(mounted?.container.textContent).toContain(ROOM_RECORDING_PAUSED_TEXT);
      await clickThrough(buttonStarting('Pause'));
      await flush();
      await clickThrough(buttonStarting('Resume'));
      await flush();
      await pump(1);
      // The game's Resume resumes only a pause its own Pause made.
      expect(rig.controller.getSnapshot().phase).toBe('paused');
      expect(mounted?.container.textContent).toContain(ROOM_RECORDING_PAUSED_TEXT);
      await rig.done();
    });
  });

  /**
   * #2381, the owner's ruling of 2026-11-08: a game ride is recorded by
   * default. #1221 found a game ride with no recording running ridden and
   * lost, with only the HUD's dashed *Moving* to say so, and offered *Record
   * this ride*; now the press of *Ride* starts the REAL controller's recording
   * (`recordGameRide` → `recordForRoom`), and *End ride* asks whether to save
   * or discard it (#2349). What is saved is read back through the library's
   * own list on the device's store — no instance anywhere in this rig (ADR
   * 0036 D-3); what is discarded leaves neither an activity nor a session.
   */
  describe('a game ride records by default — #2381', () => {
    /** The line under Ride, as a rider reads it. */
    const recordingLine = (): string =>
      mounted?.container.querySelector('.oyl-chooser__recording')?.textContent ?? '';
    /** One of the HUD's figures, as a rider reads it. */
    const field = (label: string): string => {
      const rows = queryAll(mounted?.container ?? document, '.oyl-hud__field');
      const row = rows.find((each) => each.querySelector('dt')?.textContent === label);
      return row?.querySelector('dd')?.textContent ?? '';
    };
    /** Seconds of riding: the bench moves, the controller ticks, the game draws. */
    const rideFor = async (
      rig: Awaited<ReturnType<typeof onTheBench>>,
      count: number,
    ): Promise<void> => {
      for (let index = 0; index < count; index += 1) {
        await pump(2);
        await act(async () => {
          rig.bench.advance(seconds(1));
          await rig.controller.tick(rig.bench.now);
        });
      }
      await pump(2);
    };
    /** The HUD's notice cell, as a rider reads it. */
    const notices = (): string =>
      mounted?.container.querySelector('.oyl-hud__notices')?.textContent ?? '';
    /** The HUD's one live region. */
    const region = (): string =>
      mounted?.container.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';
    const library = async (rig: Awaited<ReturnType<typeof onTheBench>>) =>
      rig.harness.read(async (store) => store.listActivitySummaries(ATHLETE_A));
    const sessions = async (rig: Awaited<ReturnType<typeof onTheBench>>) =>
      (await rig.harness.write(async (store) => store.readRecordingSessions(ATHLETE_A))).sessions;

    it('says before the press that Ride records, records on the press, shows the ride so far, and saves it to the library on the device', async () => {
      const rig = await onTheBench(false);
      await openTheGame(gameTrainerPortOver(rig.controller));
      expect(rig.controller.getSnapshot().phase).toBe('idle');
      // The owner's words of 2026-11-08, label and sentence.
      expect(recordingLine()).toBe(
        'Recording on · Pressing Ride records this ride. When you end it, you choose whether to save it or discard it.',
      );
      expect(recordingLine()).toContain(RECORDS_ON_RIDE_TEXT);
      expect(recordingLine()).not.toContain(NOT_RECORDING_TEXT);

      await clickThrough(buttonStarting('Ride '));
      await flush();
      expect(rig.controller.getSnapshot().phase).toBe('recording');
      await rideFor(rig, 10);
      // The owner's 2026-11-08 ride showed a dash in every one of these.
      for (const label of ['Moving', 'Elapsed', 'Distance', 'Climbed', 'Avg power']) {
        expect(field(label), label).not.toBe('');
        expect(field(label), label).not.toContain('—');
      }

      await endAndSaveOnTheHud(rig.controller);
      await flush();
      expect(rig.controller.getSnapshot().saveState).toBe('saved');
      expect((await library(rig)).map((summary) => summary.id)).toEqual([activityId('the-ride')]);
      await rig.done();
    });

    it('leaves no activity and no recording session when the rider discards it at the end', async () => {
      const rig = await onTheBench(false);
      await openTheGame(gameTrainerPortOver(rig.controller));
      await clickThrough(buttonStarting('Ride '));
      await flush();
      await rideFor(rig, 5);
      // The control: the ride was recorded, so there was something to discard.
      expect(await sessions(rig)).toHaveLength(1);

      await clickThrough(buttonStarting('End ride'));
      await clickThrough(endRideAnswer(document, 'Discard ride'));
      await clickThrough(endRideAnswer(document, 'Discard ride'));
      await flush();
      expect(rig.controller.getSnapshot().phase).not.toBe('recording');
      expect(await sessions(rig)).toEqual([]);
      expect(await library(rig)).toEqual([]);
      await rig.done();
    });

    it('carries on a recording started on the Ride screen, and says nothing under Ride', async () => {
      const rig = await onTheBench(false);
      await rig.controller.start();
      await openTheGame(gameTrainerPortOver(rig.controller));
      expect(mounted?.container.querySelector('.oyl-chooser__recording')).toBeNull();
      await clickThrough(buttonStarting('Ride '));
      await flush();
      expect(rig.controller.getSnapshot().phase).toBe('recording');
      // The same one recording, not a second.
      expect(await sessions(rig)).toHaveLength(1);
      await rig.done();
    });

    it('leaves a paused recording paused: only the rider’s own Resume resumes one (#516)', async () => {
      const rig = await onTheBench(false);
      await rig.controller.start();
      await rig.controller.pause();
      await openTheGame(gameTrainerPortOver(rig.controller));
      await clickThrough(buttonStarting('Ride '));
      await flush();
      expect(rig.controller.getSnapshot().phase).toBe('paused');
      await rig.done();
    });

    it('says Ride records again once the recording under it has stopped', async () => {
      const rig = await onTheBench(false);
      await rig.controller.start();
      await openTheGame(gameTrainerPortOver(rig.controller));
      expect(recordingLine()).toBe('');
      await act(async () => {
        rig.controller.armStop();
        await rig.controller.confirmStop();
      });
      await flush();
      expect(recordingLine()).toContain(RECORDS_ON_RIDE_TEXT);
      await rig.done();
    });

    it('says this browser cannot record, and offers nothing, where there is no ride controller', async () => {
      await openTheGame(gameTrainerPortOver(undefined));
      expect(recordingLine()).toContain(NOT_RECORDING_TEXT);
      expect(recordingLine()).toContain(CANNOT_RECORD_TEXT);
      expect(recordingLine()).not.toContain(RECORDS_ON_RIDE_TEXT);
    });

    it('asks the trainer for nothing when the rider left while the recording was starting (#509)', async () => {
      const rig = await onTheBench(false);
      const port = gameTrainerPortOver(rig.controller);
      let started: (running: boolean) => void = () => undefined;
      await openTheGame({
        ...port,
        recordGameRide: () =>
          new Promise<boolean>((resolve) => {
            started = resolve;
          }),
      });
      await clickThrough(buttonStarting('Ride '));
      mounted?.unmount();
      mounted = undefined;
      await act(async () => {
        started(true);
        await Promise.resolve();
      });
      await flush();
      // The press asked the machine for nothing: no Request Control, no grade.
      expect(rig.written).toEqual([]);
      await rig.done();
    });

    it('still starts the ride, unrecorded, when the recording cannot be started, and says so with no reason claimed', async () => {
      const rig = await onTheBench(false);
      await openTheGame({
        ...gameTrainerPortOver(rig.controller),
        recordGameRide: () => Promise.reject(new Error('the store is full')),
      });
      await clickThrough(buttonStarting('Ride '));
      await flush();
      expect(buttonStarting('End ride')).toBeDefined();
      expect(rig.controller.getSnapshot().phase).toBe('idle');
      await pump(2);
      expect(notices()).toContain(RIDE_NOT_RECORDED_TEXT.failed);
      // The thrown error is not the rider's to read.
      expect(notices()).not.toContain('the store is full');
      expect(region()).toBe(`${RIDE_NOT_RECORDED_TEXT.label}: ${RIDE_NOT_RECORDED_TEXT.failed}`);
      await rig.done();
    });

    /**
     * #2381, round 3: put the REAL controller's last ride into a stopped state
     * that `canStartNewRide` refuses — the fault turned on after a few
     * recorded seconds, then *Stop* — so `recordForRoom` refuses for that
     * cause and no other.
     */
    /** The faults that put the ride before into each refused state. */
    interface StopFaults {
      readonly chunk?: 'quota' | 'error' | 'hang';
      readonly save?: 'hang' | 'reject';
    }
    const FAULTS_FOR: Readonly<Record<GameNotRecordedReason, StopFaults>> = {
      'still-saving': { save: 'hang' },
      'not-saved': { save: 'reject' },
      'device-full': { chunk: 'quota' },
      'checkpoint-failed': { chunk: 'error' },
    };

    async function stoppedWith(
      cause: GameNotRecordedReason | StopFaults,
    ): Promise<Awaited<ReturnType<typeof onTheBench>>> {
      const wanted = typeof cause === 'string' ? FAULTS_FOR[cause] : cause;
      let on = false;
      const quota = Object.assign(new Error('no room'), { name: 'QuotaExceededError' });
      const rig = await onTheBench(false, {
        chunk: () =>
          !on
            ? undefined
            : wanted.chunk === 'quota'
              ? quota
              : wanted.chunk === 'error'
                ? new Error('the write was aborted')
                : wanted.chunk,
        save: () =>
          !on
            ? undefined
            : wanted.save === 'reject'
              ? new Error('the library refused it')
              : wanted.save,
      });
      await rig.controller.start();
      for (let second = 0; second < 3; second += 1) {
        rig.bench.advance(seconds(1));
        await rig.controller.tick(rig.bench.now);
      }
      on = true;
      rig.controller.armStop();
      // Not awaited: a save that never answers never settles it.
      void rig.controller.confirmStop().catch(() => undefined);
      for (let index = 0; index < 20; index += 1) await settle();
      expect(rig.controller.getSnapshot().phase).toBe('stopped');
      return rig;
    }

    /**
     * #2381, the owner's ruling of 2026-11-08 (item 3): when the automatic
     * start fails, the ride's HUD says this ride is not being recorded, and
     * why. Round 3: through the REAL controller, refusing because the ride
     * before is still saving — the approved sentence.
     */
    it('says on the HUD, and once through its one region, that a refused ride is not being recorded and why — then gives the cell back', async () => {
      const rig = await stoppedWith('still-saving');
      await openTheGame(gameTrainerPortOver(rig.controller));
      offered.length = 0;
      await clickThrough(buttonStarting('Ride '));
      await flush();
      await pump(2);
      expect(rig.controller.getSnapshot().phase).toBe('stopped');
      expect(notices()).toContain(RIDE_NOT_RECORDED_TEXT.label);
      expect(notices()).toContain(RIDE_NOT_RECORDED_TEXT['still-saving']);
      // Not a live region of its own: the HUD's one region says it (#445).
      const notice = queryAll(mounted?.container ?? document, '.oyl-hud__notices *').find((each) =>
        (each.textContent ?? '').includes(RIDE_NOT_RECORDED_TEXT['still-saving']),
      );
      expect(notice?.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
      // Said ONCE, with announcements off (the default): offered until said.
      expect(region()).toBe(
        `${RIDE_NOT_RECORDED_TEXT.label}: ${RIDE_NOT_RECORDED_TEXT['still-saving']}`,
      );
      expect(offered).toContain('not-recording');
      offered.length = 0;
      await pump(4);
      expect(offered).not.toContain('not-recording');
      // The ride's controls are still there to press.
      expect(buttonStarting('Pause')).toBeDefined();
      expect(buttonStarting('End ride')).toBeDefined();
      // Gone after the road notice's time open, on the ride's clock.
      await pump(2 * (STANDING_NOTICE_SECONDS + 1));
      expect(notices()).not.toContain(RIDE_NOT_RECORDED_TEXT['still-saving']);
      await rig.done();
    });

    it('says nothing of the last ride’s refusal on the next ride, whose recording started', async () => {
      const rig = await onTheBench(false);
      const port = gameTrainerPortOver(rig.controller);
      let refuse = true;
      await openTheGame({
        ...port,
        recordGameRide: () =>
          refuse ? Promise.resolve(false) : (port.recordGameRide?.() ?? Promise.resolve(false)),
      });
      await clickThrough(buttonStarting('Ride '));
      await flush();
      await pump(2);
      // A refusal with no cause the controller states claims no reason.
      expect(notices()).toContain(RIDE_NOT_RECORDED_TEXT.failed);
      await clickThrough(buttonStarting('End ride'));
      await clickThrough(endRideAnswer(document, 'End ride'));
      await flush();
      refuse = false;
      offered.length = 0;
      await clickThrough(buttonStarting('Ride '));
      await flush();
      await pump(4);
      expect(rig.controller.getSnapshot().phase).toBe('recording');
      expect(notices()).not.toContain(RIDE_NOT_RECORDED_TEXT.label);
      expect(offered).not.toContain('not-recording');
      await rig.done();
    });

    /**
     * #2381's review (round 3, medium): `recordForRoom` refuses whenever
     * `canStartNewRide` does, and "not finished saving" is true of only one
     * cause. Each other cause is said as itself, in the Ride screen's words,
     * through the real controller over the real store with the fault in it.
     */
    for (const cause of ['not-saved', 'device-full', 'checkpoint-failed'] as const) {
      it(`says why when the ride before is ${cause}, not that it is still saving`, async () => {
        const rig = await stoppedWith(cause);
        await openTheGame(gameTrainerPortOver(rig.controller));
        await clickThrough(buttonStarting('Ride '));
        await flush();
        await pump(2);
        expect(rig.controller.getSnapshot().phase).toBe('stopped');
        expect(notices()).toContain(RIDE_NOT_RECORDED_TEXT[cause]);
        expect(notices()).not.toContain(RIDE_NOT_RECORDED_TEXT['still-saving']);
        expect(region()).toBe(`${RIDE_NOT_RECORDED_TEXT.label}: ${RIDE_NOT_RECORDED_TEXT[cause]}`);
        await rig.done();
      });
    }

    /**
     * The review of round 3, finding 3: the storage is read FIRST, as the Ride
     * screen reads it (`StoppedNotice`) — a ride whose last seconds are only
     * in this tab must not be told "wait". Each case has a storage fault AND a
     * save that is still running or has failed, so the order decides.
     */
    for (const [faults, cause] of [
      [{ chunk: 'error', save: 'hang' }, 'checkpoint-failed'],
      [{ chunk: 'quota', save: 'reject' }, 'device-full'],
    ] as const) {
      it(`says ${cause} before the save's state when both are wrong (${faults.chunk} + ${faults.save})`, async () => {
        const rig = await stoppedWith(faults);
        const snapshot = rig.controller.getSnapshot();
        // The control: the save's state is wrong too, so the order decides.
        expect(
          snapshot.stopping || snapshot.saveState === 'saving' || snapshot.saveState === 'failed',
        ).toBe(true);
        await openTheGame(gameTrainerPortOver(rig.controller));
        await clickThrough(buttonStarting('Ride '));
        await flush();
        await pump(2);
        expect(notices()).toContain(RIDE_NOT_RECORDED_TEXT[cause]);
        await rig.done();
      });
    }

    /**
     * The review of round 3, finding 4: the `stopping`-only window (#565) —
     * *Stop* confirmed, the last checkpoint still being written, and the save
     * not yet begun, so `saveState` still holds the last value it had. It is
     * the still-saving sentence, not the no-reason one.
     */
    it('says the ride before is not finished saving while it is still stopping, before its save begins', async () => {
      const rig = await stoppedWith({ chunk: 'hang' });
      const snapshot = rig.controller.getSnapshot();
      expect(snapshot.stopping).toBe(true);
      expect(snapshot.saveState).not.toBe('saving');
      await openTheGame(gameTrainerPortOver(rig.controller));
      await clickThrough(buttonStarting('Ride '));
      await flush();
      await pump(2);
      expect(notices()).toContain(RIDE_NOT_RECORDED_TEXT['still-saving']);
      await rig.done();
    });

    it('says nothing of it on a ride whose recording started — the control', async () => {
      const rig = await onTheBench(false);
      await openTheGame(gameTrainerPortOver(rig.controller));
      offered.length = 0;
      await clickThrough(buttonStarting('Ride '));
      await flush();
      await pump(4);
      expect(rig.controller.getSnapshot().phase).toBe('recording');
      expect(notices()).not.toContain(RIDE_NOT_RECORDED_TEXT.label);
      expect(offered).not.toContain('not-recording');
      await rig.done();
    });

    /**
     * #2381's review (low): the recording starts BEFORE the course line's
     * `started`, so a course's first lap belongs to the recording. The ride
     * controller opens no lap with nothing recording (`noteCourseLine`), so a
     * recording started after the line would save the first lap as none and
     * begin counting at the second crossing.
     */
    it('starts the recording before the course line, so the first lap of a loop is the recording’s', async () => {
      const points: RoutePoint[] = [];
      for (let index = 0; index <= 30; index += 1) {
        const out = index <= 15 ? index : 30 - index;
        points.push({
          position: geographicPosition(
            degreesLatitude(51.5 + (out * 10) / 111_320),
            degreesLongitude(-0.12),
          ),
          elevation: altitudeMetres(20),
        });
      }
      const route: RidableRoute = {
        id: 'route-circuit',
        name: 'Test circuit',
        profile: routeProfile(points, { loop: true }),
        attempts: 0,
      };
      const rig = await onTheBench(false);
      mounted = await mount(
        <GameView
          port={pedallingPort(route)}
          trainer={gameTrainerPortOver(rig.controller)}
          renderer={() => Promise.resolve(capturingRenderer([]))}
          now={() => nowMs}
        />,
      );
      await settle();
      // Nothing is recording until the press.
      expect(rig.controller.getSnapshot().phase).toBe('idle');
      await clickThrough(buttonStarting('Ride '));
      await flush();
      const strip = (): string =>
        mounted?.container.querySelector('.oyl-hud__profile-text')?.textContent ?? '';
      const lapLabel = (): string | undefined => /of (lap \d+)/.exec(strip())?.[1];
      await rideFor(rig, 2);
      // A lap is open from the line: the lap's time is the recording's.
      const early = rig.controller.getSnapshot();
      expect(early.courseLapSeconds).toBeGreaterThan(0);
      expect(early.courseLapSeconds).toBe(early.movingSeconds);
      for (let second = 0; second < 400 && lapLabel() !== 'lap 2'; second += 1) {
        await rideFor(rig, 1);
      }
      expect(lapLabel()).toBe('lap 2');
      await endAndSaveOnTheHud(rig.controller);
      await flush();
      expect(rig.controller.getSnapshot().saveState).toBe('saved');
      const laps = await rig.harness.read(async (store) =>
        store.listLaps(ATHLETE_A, activityId('the-ride')),
      );
      // The first lap is whole — the course's first, from its line — and the
      // part lap after it is the second.
      expect(laps.map((lap) => [lap.ordinal, lap.partial])).toEqual([
        [0, undefined],
        [1, true],
      ]);
      expect(laps[0]?.distance).toBe(route.profile.totalDistance);
      await rig.done();
    });
  });

  it('records a lap each time the rider completes a loop, says it on the HUD, and saves a part lap as one (#1312)', async () => {
    // The lap is SAID only to a rider who chose announcements (third pass).
    turnAnnouncementsOn();
    /** 300 flat metres out and back, so its ends meet and it is honestly a loop. */
    const circuit = (): RidableRoute => {
      const points: RoutePoint[] = [];
      for (let index = 0; index <= 30; index += 1) {
        const out = index <= 15 ? index : 30 - index;
        points.push({
          position: geographicPosition(
            degreesLatitude(51.5 + (out * 10) / 111_320),
            degreesLongitude(-0.12),
          ),
          elevation: altitudeMetres(20),
        });
      }
      return {
        id: 'route-circuit',
        name: 'Test circuit',
        profile: routeProfile(points, { loop: true }),
        attempts: 0,
      };
    };
    const route = circuit();
    const rig = await onTheBench(false);
    await rig.controller.start();
    mounted = await mount(
      <GameView
        port={pedallingPort(route)}
        trainer={gameTrainerPortOver(rig.controller)}
        renderer={() => Promise.resolve(capturingRenderer([], true))}
        now={() => nowMs}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await flush();

    const hud = (): string => mounted?.container.textContent ?? '';
    const region = (): string =>
      mounted?.container.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';
    /** The strip's own sentence: which lap, and its time — `12% of lap 2 · 0:03`. */
    const strip = (): string =>
      mounted?.container.querySelector('.oyl-hud__profile-text')?.textContent ?? '';
    const lapLabel = (): string | undefined => /of (lap \d+)/.exec(strip())?.[1];
    /** One second of ride: two frames of the game, one tick of the recording. */
    const rideOneSecond = async (): Promise<void> => {
      await pump(1);
      // In `act`: the tick tells the HUD's lap time, which re-renders.
      await act(async () => {
        rig.bench.advance(seconds(1));
        await rig.controller.tick(rig.bench.now);
      });
      await pump(1);
    };
    const rideUntil = async (reached: () => boolean): Promise<void> => {
      for (let second = 0; second < 400 && !reached(); second += 1) {
        await rideOneSecond();
      }
      expect(reached()).toBe(true);
    };

    // On the first lap: the HUD says which lap, and nothing has ended.
    await rideOneSecond();
    await rideOneSecond();
    expect(lapLabel()).toBe('lap 1');
    // The lap's time is the RECORDING's moving time since the line — and the
    // recording began on the line here, so it is the ride's moving time.
    const early = rig.controller.getSnapshot();
    expect(early.courseLapSeconds).toBeGreaterThan(0);
    expect(early.courseLapSeconds).toBe(early.movingSeconds);
    expect(strip()).toMatch(new RegExp(`of lap 1 · 0:0${String(early.courseLapSeconds)}$`));
    expect(region()).not.toContain('Lap 1:');

    // The line, the first time: lap 1 is shown and said, with nothing to compare it with.
    await rideUntil(() => lapLabel() === 'lap 2');
    // And the lap's clock began again at the line.
    expect(strip()).toMatch(/of lap 2 · 0:0[0-2]$/);
    await rideUntil(() => region().startsWith('Lap 1:'));
    // The notice a rider reads: the lap, its time and its averages.
    expect(hud()).toMatch(/Lap 1: \d+:\d\d · \d+ W · /);
    expect(region()).not.toContain('than lap');
    // Said ONCE: offered until the region said it, and not again while its
    // notice is still up — or it would hold every reading off for ten seconds.
    expect(offered).toContain('lap-ended');
    offered.length = 0;
    await rideOneSecond();
    expect(offered).not.toContain('lap-ended');
    expect(hud()).toMatch(/Lap 1: \d+:\d\d · /);
    // The notice is for a few seconds of ride, and then the cell is given back.
    for (let second = 0; second < 12; second += 1) {
      await rideOneSecond();
    }
    expect(lapLabel()).toBe('lap 2');
    expect(hud()).not.toMatch(/Lap 1: \d+:\d\d · /);

    // The second time: compared with the first, in words.
    await rideUntil(() => lapLabel() === 'lap 3');
    await rideUntil(() => region().startsWith('Lap 2:'));
    expect(region()).toMatch(/(faster|slower) than lap 1\.|The same time as lap 1\./);
    expect(hud()).toMatch(/than lap 1\.|Same time as lap 1\./);

    // *End ride*, part-way round the third.
    for (let second = 0; second < 5; second += 1) {
      await rideOneSecond();
    }
    await endAndSaveOnTheHud(rig.controller);
    await flush();
    expect(rig.controller.getSnapshot().saveState).toBe('saved');

    // Read back on a fresh connection, as the ride's page reads them.
    const laps = await rig.harness.read(async (store) =>
      store.listLaps(ATHLETE_A, activityId('the-ride')),
    );
    const length: number = route.profile.totalDistance;
    expect(laps.map((lap) => [lap.ordinal, lap.partial])).toEqual([
      [0, undefined],
      [1, undefined],
      [2, true],
    ]);
    expect(laps[0]?.distance).toBe(length);
    expect(laps[1]?.distance).toBe(length);
    expect(laps[2]?.distance).toBeGreaterThan(0);
    expect(laps[2]?.distance).toBeLessThan(length);
    for (const lap of laps) {
      expect(lap.movingTime).toBeGreaterThan(0);
      // One clock for both: a lap never moved for longer than it lasted.
      expect(lap.movingTime).toBeLessThanOrEqual(lap.elapsedTime);
    }
    // The second lap began where the first ended.
    expect(laps[1]?.startedAt).toBe((laps[0]?.startedAt ?? 0) + (laps[0]?.elapsedTime ?? 0));
    await rig.done();
  });

  /**
   * #2080: the lap splits panel, read off the rendered HUD over the REAL ride
   * controller, its recorder and the #44 simulator, and then the saved ride's
   * laps read back from the store: the times and powers the panel showed are
   * the rows the ride's page lists.
   */
  it('shows lap splits on a loop that are the saved ride’s laps (#2080)', async () => {
    /** 300 flat metres out and back, so its ends meet and it is honestly a loop. */
    const points: RoutePoint[] = [];
    for (let index = 0; index <= 30; index += 1) {
      const out = index <= 15 ? index : 30 - index;
      points.push({
        position: geographicPosition(
          degreesLatitude(51.5 + (out * 10) / 111_320),
          degreesLongitude(-0.12),
        ),
        elevation: altitudeMetres(20),
      });
    }
    const route: RidableRoute = {
      id: 'route-circuit',
      name: 'Test circuit',
      profile: routeProfile(points, { loop: true }),
      attempts: 0,
    };
    const rig = await onTheBench(false);
    await rig.controller.start();
    mounted = await mount(
      <GameView
        port={pedallingPort(route)}
        trainer={gameTrainerPortOver(rig.controller)}
        renderer={() => Promise.resolve(capturingRenderer([], true))}
        now={() => nowMs}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await flush();

    /** The panel's rows as a rider reads them: label, lap, time, power. */
    const rows = (): string[][] =>
      [...(mounted?.container.querySelectorAll('.oyl-hud__laps-row') ?? [])].map((row) =>
        [...row.querySelectorAll('.oyl-hud__laps-label, .oyl-hud__laps-value')].map(
          (cell) => cell.textContent ?? '',
        ),
      );
    const rideOneSecond = async (): Promise<void> => {
      await pump(1);
      await act(async () => {
        rig.bench.advance(seconds(1));
        await rig.controller.tick(rig.bench.now);
      });
      await pump(1);
    };
    const rideUntil = async (reached: () => boolean): Promise<void> => {
      for (let second = 0; second < 400 && !reached(); second += 1) {
        await rideOneSecond();
      }
      expect(reached()).toBe(true);
    };

    // On the first lap the panel is there, with no lap finished to show.
    await rideOneSecond();
    expect(rows()[0]?.slice(0, 2)).toEqual(['Now', '1']);
    expect(rows().slice(1)).toEqual([
      ['Last', '—', '—', '—'],
      ['Best', '—', '—', '—'],
    ]);
    // Two laps, the second harder, and the panel as it stands on the third.
    await rideUntil(() => rows()[1]?.[1] === '1');
    rig.bench.rider.set({ power: watts(320) });
    await rideUntil(() => rows()[1]?.[1] === '2');
    const shown = rows();
    expect(shown[0]?.slice(0, 2)).toEqual(['Now', '3']);
    // #2263: and the lap in progress's average power, the recorder's own over
    // the third lap's readings — every one of them at 320 W.
    for (let second = 0; second < 3; second += 1) await rideOneSecond();
    expect(rows()[0]?.slice(1, 2)).toEqual(['3']);
    expect(rows()[0]?.[3]).toBe('320 W');

    await endAndSaveOnTheHud(rig.controller);
    await flush();
    expect(rig.controller.getSnapshot().saveState).toBe('saved');

    // Read back on a fresh connection, as the ride's page reads them.
    const laps = await rig.harness.read(async (store) =>
      store.listLaps(ATHLETE_A, activityId('the-ride')),
    );
    const [first, second] = laps;
    if (first === undefined || second === undefined) throw new Error('two laps were not saved');
    const row = (label: string, lap: typeof first): string[] => [
      label,
      String(lap.ordinal + 1),
      formatDuration(lap.movingTime),
      lap.averagePower === undefined ? '—' : `${String(lap.averagePower)} W`,
    ];
    expect(second.averagePower).toBeDefined();
    expect(shown[1]).toEqual(row('Last', second));
    const quicker = Math.floor(second.movingTime) < Math.floor(first.movingTime) ? second : first;
    expect(shown[2]).toEqual(row('Best', quicker));

    // And the next ride starts with none of them: its laps are its own.
    await clickThrough(buttonStarting('Ride '));
    await flush();
    await rideOneSecond();
    expect(rows().slice(1)).toEqual([
      ['Last', '—', '—', '—'],
      ['Best', '—', '—', '—'],
    ]);
    await rig.done();
  });

  /**
   * #2072: the HUD's two ride times, read off the rendered HUD over the REAL
   * ride controller, its recorder and the #44 simulator — nothing between
   * the recording and the screen is a double, so the difference read is the
   * pause the recording counted.
   */
  it('reads Elapsed 60 s greater than Moving across a 60 s pause, and no timer moves it', async () => {
    // Fake timers and a fake `Date` from the first render, so a timer anything
    // on the page set — at mount or later — is one the last step below can
    // run. They advance with real time too, so the page settles as it does
    // without them; `setImmediate` stays real, so the store's IndexedDB does.
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      advanceTimeDelta: 1,
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    const rig = await onTheBench(false);
    await rig.controller.start();
    await openTheGame(gameTrainerPortOver(rig.controller));
    await clickThrough(buttonStarting('Ride '));
    await flush();

    const field = (label: string): string => {
      const rows = queryAll(mounted?.container ?? document, '.oyl-hud__field');
      const row = rows.find((each) => each.querySelector('dt')?.textContent === label);
      return row?.querySelector('dd')?.textContent ?? '';
    };
    const inSeconds = (shown: string): number => {
      const [hours, minutes, secs] = shown.split(':').map(Number);
      return (hours ?? 0) * 3600 + (minutes ?? 0) * 60 + (secs ?? 0);
    };
    /** Seconds of the recording's own clock: the bench moves, the controller ticks. */
    const recordFor = async (count: number): Promise<void> => {
      for (let second = 0; second < count; second += 1) {
        await pump(1);
        await act(async () => {
          rig.bench.advance(seconds(1));
          await rig.controller.tick(rig.bench.now);
        });
        await pump(1);
      }
    };

    await recordFor(5);
    // Nothing paused yet: the two read the same, and neither is a dash.
    expect(inSeconds(field('Elapsed'))).toBeGreaterThan(0);
    expect(field('Elapsed')).toBe(field('Moving'));

    // The rider pauses the recording for exactly a minute of its clock. No
    // game frame is drawn meanwhile: a frame's gradient write is answered on
    // the simulator's clock and would lengthen the pause.
    await act(async () => {
      await rig.controller.pause();
    });
    for (let second = 0; second < 60; second += 1) {
      await act(async () => {
        rig.bench.advance(seconds(1));
        await rig.controller.tick(rig.bench.now);
      });
    }
    await act(async () => {
      await rig.controller.resume();
    });
    await recordFor(5);

    expect(inSeconds(field('Elapsed')) - inSeconds(field('Moving'))).toBe(60);
    // And both are the recorder's own figures, the ones the save writes.
    const snapshot = rig.controller.getSnapshot();
    expect(inSeconds(field('Elapsed'))).toBe(Math.floor(snapshot.elapsedSeconds));
    expect(inSeconds(field('Moving'))).toBe(Math.floor(snapshot.movingSeconds));

    // A minute of every timer on the page with no reading and no tick of the
    // recording: the elapsed time is the recording's instants, so it does not
    // move. (No game frame either: a frame's trainer write is answered on the
    // simulator's clock, which is a reading.)
    const before = field('Elapsed');
    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(field('Elapsed')).toBe(before);
    await rig.done();
  });

  it('starts the ride, writes no gradient and says so, when the trainer refuses', async () => {
    const rig = await onTheBench(true);
    await openTheGame(gameTrainerPortOver(rig.controller));

    await clickThrough(buttonStarting('Ride '));
    await flush();
    await pump(30);
    await flush();

    expect(rig.written.filter((write) => write[0] === 0x00)).toHaveLength(1);
    expect(rig.written.some((write) => write[0] === 0x11)).toBe(false);
    expect(rig.machine()?.simulation).toBeUndefined();
    const text = mounted?.container.textContent ?? '';
    expect(text).toContain('End ride');
    expect(text).toContain('did not grant control when you pressed Ride');
    // The refusal is also where the Ride screen reads it — and, since #509,
    // the game's own sentence carries the same reason.
    const reason = rig.controller.getSnapshot().trainer.refusal;
    expect(reason).toBeDefined();
    expect(text).toContain(reason ?? '<no reason recorded>');
    await rig.done();
  });
});

describe('a press on Ride while the trainer is being asked — #509', () => {
  /**
   * A trainer whose answer to the Ride press is the TEST's to give. Until
   * `grant()` the request stays pending — the FTMS procedure is bounded at
   * five seconds after the write, and the write itself can take longer — and
   * `readTrainer` goes on saying `no-control`, so a second press that reached
   * `askForControlOnRide` would be a second request.
   */
  function deferredPort(commands: Commands): {
    readonly port: GameTrainerPort;
    grant(): void;
    reads(): number;
  } {
    let granted = false;
    let reads = 0;
    const waiting: (() => void)[] = [];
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
    return {
      port: {
        readTrainer: () => {
          reads += 1;
          return granted ? { kind: 'ready', control } : { kind: 'no-control', control: undefined };
        },
        askForControlOnRide: () => {
          commands.requests.push(commands.written.length);
          return new Promise<void>((resolve) => {
            waiting.push(resolve);
          });
        },
        workoutRescue: () => undefined,
        recordingMayStop: () => false,
        gameRideEnded: () => undefined,
        rideMovingSeconds: () => undefined,
        watchRide: () => () => undefined,
      },
      grant: () => {
        granted = true;
        for (const resolve of waiting.splice(0)) resolve();
      },
      reads: () => reads,
    };
  }

  /** A screen lock that records every acquire and every release. */
  function lockSource(defer = false): {
    readonly source: ScreenLockSource;
    readonly acquired: number[];
    readonly released: number[];
    settle(): void;
  } {
    const acquired: number[] = [];
    const released: number[] = [];
    const waiting: (() => void)[] = [];
    return {
      source: {
        acquire: async () => {
          const id = acquired.length + 1;
          acquired.push(id);
          if (defer) {
            await new Promise<void>((resolve) => {
              waiting.push(resolve);
            });
          }
          return {
            held: true,
            release: async () => {
              released.push(id);
              return Promise.resolve();
            },
          };
        },
      },
      acquired,
      released,
      settle: () => {
        for (const resolve of waiting.splice(0)) resolve();
      },
    };
  }

  async function openTheGame(trainer: GameTrainerPort, lock: ScreenLockSource): Promise<void> {
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={trainer}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        screenLock={lock}
      />,
    );
    await settle();
  }

  beforeEach(() => {
    vi.mocked(createGradientSession).mockClear();
  });

  it('says it is asking, marks Ride unavailable, and starts ONE ride however often Ride is pressed', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    const trainer = deferredPort(commands);
    const lock = lockSource();
    await openTheGame(trainer.port, lock.source);

    await clickThrough(buttonStarting('Ride '));
    // Pending: the picker says so, and the control says it is unavailable.
    const picker = mounted?.container.textContent ?? '';
    expect(picker).toContain('Asking your trainer for control');
    expect(buttonStarting('Ride ')?.getAttribute('aria-disabled')).toBe('true');
    expect(commands.requests).toHaveLength(1);

    // ⚠️ `aria-disabled` is a promise to a screen reader and nothing to a
    // click, so the presses are made anyway.
    await clickThrough(buttonStarting('Ride '));
    await clickThrough(buttonStarting('Ride '));
    expect(commands.requests).toHaveLength(1);

    trainer.grant();
    await settle();
    await pump(10);
    await settle();

    const text = mounted?.container.textContent ?? '';
    expect(text).toContain('End ride');
    expect(text).not.toContain('Asking your trainer for control');
    // One request, one session, one lock — and the road reached the trainer.
    expect(commands.requests).toHaveLength(1);
    expect(vi.mocked(createGradientSession)).toHaveBeenCalledTimes(1);
    expect(lock.acquired).toHaveLength(1);
    expect(commands.written.length).toBeGreaterThan(0);
  });

  it('is ready for the next press once the trainer has answered', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    const trainer = deferredPort(commands);
    const lock = lockSource();
    await openTheGame(trainer.port, lock.source);
    await clickThrough(buttonStarting('Ride '));
    trainer.grant();
    await settle();
    await pump(4);
    await endTheRide();
    await settle();

    expect(buttonStarting('Ride ')?.getAttribute('aria-disabled')).toBeNull();
    await clickThrough(buttonStarting('Ride '));
    await pump(4);
    expect(mounted?.container.textContent ?? '').toContain('End ride');
    expect(vi.mocked(createGradientSession)).toHaveBeenCalledTimes(2);
  });

  it('leaving the screen while the trainer is being asked acquires no lock and builds no session', async () => {
    const commands: Commands = { written: [], releases: [], requests: [] };
    const trainer = deferredPort(commands);
    const lock = lockSource();
    await openTheGame(trainer.port, lock.source);
    await clickThrough(buttonStarting('Ride '));
    expect(commands.requests).toHaveLength(1);

    mounted?.unmount();
    mounted = undefined;
    // `teardown` itself reads the trainer once, for the audio (#447); what is
    // counted from here is whether `start` reads it AGAIN after the answer.
    const readsAfterLeaving = trainer.reads();
    trainer.grant();
    await settle();
    await settle();

    // Nothing after the answer ran: the trainer was not re-read, no session
    // was built, no lock was taken — the control, if it was granted, is simply
    // kept (#372). Without the check, `start` resumes into a component that
    // is gone and acquires a lock nothing will ever release.
    expect(lock.acquired).toHaveLength(0);
    expect(vi.mocked(createGradientSession)).not.toHaveBeenCalled();
    expect(trainer.reads()).toBe(readsAfterLeaving);
    expect(commands.written).toHaveLength(0);
  });

  it('releases a lock that arrives after the rider has left', async () => {
    // The same shape one await later: the lock's own `acquire` is in flight
    // when the rider navigates away, and `teardown` has already released the
    // placeholder. The lock that then arrives is released on the spot.
    const commands: Commands = { written: [], releases: [], requests: [] };
    const lock = lockSource(true);
    await openTheGame(trainerPort(READY, commands), lock.source);
    await clickThrough(buttonStarting('Ride '));
    expect(lock.acquired).toHaveLength(1);
    expect(lock.released).toHaveLength(0);

    mounted?.unmount();
    mounted = undefined;
    lock.settle();
    await settle();
    await settle();

    expect(lock.released).toEqual([1]);
  });

  it('leaving the screen while the ghost loads builds no session and takes no lock', async () => {
    // The shape #509 names as older than the control request: `start` awaited
    // `loadGhost` before it awaited anything else, and a rider who left during
    // that load got the same leaked lock. One await earlier, same check.
    const commands: Commands = { written: [], releases: [], requests: [] };
    const lock = lockSource();
    let releaseGhost: () => void = () => undefined;
    const route: RidableRoute = { ...hillRoute(), attempts: 1 };
    mounted = await mount(
      <GameView
        port={{
          ...pedallingPort(route),
          loadGhost: () =>
            new Promise((resolve) => {
              releaseGhost = () => {
                resolve(undefined);
              };
            }),
        }}
        trainer={trainerPort(READY, commands)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        screenLock={lock.source}
      />,
    );
    await settle();
    const ghost = queryAll<HTMLInputElement>(
      mounted.container,
      'input[type="checkbox"]:not([disabled])',
    ).find((box) => (box.parentElement?.textContent ?? '').includes('Race your own best attempt'));
    expect(ghost).toBeDefined();
    await clickThrough(ghost);
    await clickThrough(buttonStarting('Ride '));

    mounted.unmount();
    mounted = undefined;
    releaseGhost();
    await settle();
    await settle();

    expect(lock.acquired).toHaveLength(0);
    expect(vi.mocked(createGradientSession)).not.toHaveBeenCalled();
    expect(commands.written).toHaveLength(0);
  });
});

describe('the ride gives the screen back, and does not take it again — #566’s review', () => {
  /**
   * The real `browserScreenLockSource` over a page that can be hidden, with
   * each `release()` the component makes counted on the way through.
   *
   * ⚠️ Since #566 an unreleased lock takes itself back on every return to the
   * page, so a `GameView` that forgot to release it would keep the tablet
   * awake after every app switch for the rest of the tab's life. `wake-lock.test.ts`
   * proves the lock lets go when asked; this proves the component asks.
   */
  function watchedLock(): {
    readonly page: HideablePage;
    readonly source: ScreenLockSource;
    readonly released: () => number;
  } {
    const page = hideablePage();
    const real = browserScreenLockSource(page.api, page.page);
    let released = 0;
    return {
      page,
      source: {
        acquire: async () => {
          const lock = await real.acquire();
          return {
            get held() {
              return lock.held;
            },
            release: async () => {
              released += 1;
              return lock.release();
            },
          };
        },
      },
      released: () => released,
    };
  }

  async function rideWith(lock: ScreenLockSource): Promise<void> {
    const commands: Commands = { written: [], releases: [], requests: [] };
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={trainerPort(READY, commands)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        screenLock={lock}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await pump(4);
    await settle();
  }

  it('releases once when the rider presses End ride, and a page shown afterwards asks for nothing', async () => {
    const lock = watchedLock();
    await rideWith(lock.source);
    expect(lock.page.requests()).toBe(1);
    expect(lock.page.live()).toBe(1);
    // Mid-ride, a page hidden and shown takes the lock back — the control
    // that makes the "asks for nothing" below mean something.
    lock.page.hide();
    lock.page.show();
    await settle();
    expect(lock.page.requests()).toBe(2);
    expect(lock.page.live()).toBe(1);

    await endTheRide();
    await settle();
    expect(lock.released()).toBe(1);
    expect(lock.page.live()).toBe(0);
    expect(lock.page.watching()).toBe(0);

    lock.page.hide();
    lock.page.show();
    await settle();
    expect(lock.page.requests()).toBe(2);
    expect(lock.page.live()).toBe(0);
  });

  it('releases once when the rider leaves mid-ride, and never takes it back', async () => {
    const lock = watchedLock();
    await rideWith(lock.source);
    expect(lock.page.live()).toBe(1);

    mounted?.unmount();
    mounted = undefined;
    await settle();
    expect(lock.released()).toBe(1);
    expect(lock.page.live()).toBe(0);

    lock.page.hide();
    lock.page.show();
    await settle();
    expect(lock.page.requests()).toBe(1);
    expect(lock.page.live()).toBe(0);
  });
});

describe('a room’s correction reaches the trainer gently — #782', () => {
  it('changes the gradient sent to the trainer by at most the stated step a second while the rider is corrected', async () => {
    const writes: { readonly grade: number; readonly at: number }[] = [];
    const commands: Commands = { written: [], releases: [], requests: [] };
    const port = trainerPort(READY, commands);
    const timed: GameTrainerPort = {
      ...port,
      readTrainer: () => {
        const found = port.readTrainer();
        if (found.control === undefined) return found;
        const control = found.control;
        return {
          ...found,
          control: {
            ...control,
            setSimulationParameters: async (parameters) => {
              writes.push({ grade: parameters.grade, at: nowMs });
              return control.setSimulationParameters(parameters);
            },
          },
        };
      },
    };
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    const drawn: SceneFrame[] = [];
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={timed}
        renderer={() => Promise.resolve(capturingRenderer(drawn))}
        now={() => nowMs}
        room={roomPortOver(() => room.link(), { timers: clock, now: () => nowMs })}
        roomId="room-1"
        riderMass={kilograms(72)}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await flushRoom();
    room.accept();
    room.welcome(0);
    // A minute and a half up the 4 % climb, the trainer on the road's own grade.
    await pumpWith(clock, 180);
    const before = writes.length;
    expect(before).toBeGreaterThan(0);
    expect(writes.at(-1)?.grade).toBeGreaterThan(3);
    const along = (): number => drawn.at(-1)?.markers[0]?.z ?? 0;
    // Still on the climb, whose top is at 1 000 m.
    expect(along()).toBeLessThan(900);
    // The room puts the rider at 1 250 m — over the top and onto the 4 %
    // descent — in ONE frame: a two-second correction, and an 8 % change of
    // grade the trainer is then walked through at the stated rate, most of it
    // after the correction itself has finished. At a speed a rider could be
    // going (#928's review): since #922 a room may move the rider only as far
    // as the local speed, and the room's speed so far as the local one
    // explains it, account for since the ride began (`correction.ts`
    // §`explainableMetres`, §`admittedRoomSpeed`) — which, ninety seconds in,
    // is more than this.
    room.frame(1, [frameRider(0, 1_250, 8)]);
    await pumpWith(clock, 16);
    // …and on after the correction has finished, until the trainer is on the
    // road again: a write that fell short of the road is owed, not forgotten.
    await pumpWith(clock, 40);
    const during = writes.slice(before - 1);
    expect(during.length).toBeGreaterThan(3);
    for (let index = 1; index < during.length; index += 1) {
      const step = Math.abs((during[index]?.grade ?? 0) - (during[index - 1]?.grade ?? 0));
      const seconds = ((during[index]?.at ?? 0) - (during[index - 1]?.at ?? 0)) / 1000;
      // Seconds capped at one write interval (#928's review): the write before
      // the correction was 80 s earlier, and measured from it an 8 % jump
      // would pass.
      expect(step).toBeLessThanOrEqual(
        CORRECTION_GRADE_STEP_PERCENT_PER_SECOND *
          Math.min(seconds, SIMULATION_SETPOINT_INTERVAL_SECONDS) +
          1e-9,
      );
    }
    expect(writes.at(-1)?.grade).toBeLessThan(-3);
  });
});

describe('other riders never reach the trainer — #782 review (N8)', () => {
  /**
   * One ride up the hill in a room, and every grade the trainer was sent. The
   * room's frames about THIS rider (seat 0) are the same whatever `others`
   * adds, so any difference between two rides is the other riders' doing.
   */
  async function gradesSent(
    others: (tick: number) => readonly ReturnType<typeof frameRider>[],
  ): Promise<readonly number[]> {
    pending = [];
    nowMs = 1_000_000;
    const grades: number[] = [];
    const commands: Commands = { written: [], releases: [], requests: [] };
    const port = trainerPort(READY, commands);
    const recording: GameTrainerPort = {
      ...port,
      readTrainer: () => {
        const found = port.readTrainer();
        if (found.control === undefined) return found;
        const control = found.control;
        return {
          ...found,
          control: {
            ...control,
            setSimulationParameters: async (parameters) => {
              grades.push(parameters.grade);
              return control.setSimulationParameters(parameters);
            },
          },
        };
      },
    };
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    mounted = await mount(
      <GameView
        port={pedallingPort(hillRoute())}
        trainer={recording}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        room={roomPortOver(() => room.link(), { timers: clock, now: () => nowMs })}
        roomId="room-1"
        riderMass={kilograms(72)}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await flushRoom();
    room.accept();
    // A room with drafting OFF (#787): with it on, a rider level with this one
    // would rightly change how fast this one rides — and so where they are and
    // the grade there. What this holds is that other riders' positions never
    // reach the trainer by any other way.
    room.welcome(0, 'ride', 'off');
    for (let tick = 1; tick <= 30; tick += 1) {
      // This rider where the room would put them at 5 m/s from the start…
      room.frame(tick, [frameRider(0, tick * 2.5, 5), ...others(tick)]);
      await pumpWith(clock, 2);
    }
    mounted.unmount();
    mounted = undefined;
    return grades;
  }

  it('sends the trainer the same grades whether or not other riders jump kilometres about the room', async () => {
    const alone = await gradesSent(() => []);
    const crowded = await gradesSent((tick) => [
      // …and others teleporting kilometres forward and back every frame,
      // over the top of the climb and down the descent.
      frameRider(1, tick % 2 === 0 ? 5_000 : 0),
      frameRider(2, tick % 2 === 0 ? 0 : 900, 30),
      frameRider(3, 1_100 + tick * 400, 60),
    ]);
    expect(alone.length).toBeGreaterThan(3);
    expect(crowded).toEqual(alone);
  });
});

/**
 * #2349: *End ride*, then *Discard ride* twice — how a game ride with nothing
 * recorded under it ends now that *End ride* asks first.
 */
async function endTheRide(): Promise<void> {
  await clickThrough(buttonStarting('End ride'));
  await clickThrough(endRideAnswer(document, 'End ride'));
}

/**
 * #2349: *End ride*, then *Save ride* — the HUD's own way to the ride
 * controller's Stop and its save, through `gameTrainerPortOver`, rather than
 * a Stop pressed on the controller by the test. Waits for the save to settle.
 */
async function endAndSaveOnTheHud(controller: {
  getSnapshot(): { readonly saveState: string; readonly stopping: boolean };
}): Promise<void> {
  await clickThrough(buttonStarting('End ride'));
  await clickThrough(endRideAnswer(document, 'Save ride'));
  for (let index = 0; index < 100; index += 1) {
    const now = controller.getSnapshot();
    if (!now.stopping && now.saveState !== 'saving' && now.saveState !== 'unavailable') return;
    await settle();
  }
}

async function flushRoom(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await settle();
}

async function pumpWith(clock: ManualClock, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await clock.advance(FRAME_MS);
    await pump(1);
  }
}

/** 300 flat metres out and back: a loop (#1312's review tests). */
/** `climbPerPoint` metres up each point of the way out, and down again (#1419). */
function lapCircuit(climbPerPoint = 0): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 30; index += 1) {
    const out = index <= 15 ? index : 30 - index;
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (out * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(20 + out * climbPerPoint),
    });
  }
  return {
    id: 'route-circuit',
    name: 'Test circuit',
    profile: routeProfile(points, { loop: true }),
    attempts: 0,
  };
}

const LAP_FIGURES = {
  startedAt: unixSeconds(1_000),
  elapsedTime: seconds(60),
  movingTime: seconds(60),
  distance: metres(300),
  averagePower: watts(300),
};

/** A port that records every line event and answers each lap with one lap. */
function linePort(events: string[], said: CourseLineEvent[] = []): GameTrainerPort {
  return {
    ...gameTrainerPortOver(undefined),
    courseLine: (event) => {
      events.push(event.kind);
      said.push(event);
      return event.kind === 'lap' ? [LAP_FIGURES] : undefined;
    },
  };
}

async function mountCircuit(
  events: string[],
  said: CourseLineEvent[] = [],
  route: RidableRoute = lapCircuit(),
  // Blind, as #2524 rides a case that reads no frame, but for the one that is drawn past the line.
  blind = true,
): Promise<void> {
  mounted = await mount(
    <GameView
      port={pedallingPort(route)}
      trainer={linePort(events, said)}
      renderer={() => Promise.resolve(capturingRenderer([], blind))}
      now={() => nowMs}
    />,
  );
  await settle();
}

/** Frames of ride until the line has been reported `count` times as a lap. */
async function pumpUntilLaps(events: string[], count: number): Promise<number> {
  let frames = 0;
  while (events.filter((kind) => kind === 'lap').length < count && frames < 2_000) {
    await pump(1);
    frames += 1;
  }
  expect(events.filter((kind) => kind === 'lap').length).toBe(count);
  return frames;
}

const hudText = (): string => mounted?.container.textContent ?? '';

/**
 * #1312's review: `End ride` returns to the picker in the SAME mount, so what a
 * ride leaves in `GameView`'s refs outlives it. A second ride must begin with
 * no laps done, no lap notice and no sentence owed.
 */
describe('a second game ride in one mount begins with no lap of the first — #1312', () => {
  it('counts its own laps, and shows and says nothing the first ride owed', async () => {
    held.on = false;
    const events: string[] = [];
    await mountCircuit(events);

    await clickThrough(buttonStarting('Ride '));
    const first = await pumpUntilLaps(events, 1);
    await pumpUntilLaps(events, 2);
    // End ride with the second lap's notice on the HUD and its sentence owed.
    expect(hudText()).toMatch(/Lap 1: /);
    await endTheRide();
    await settle();

    events.length = 0;
    offered.length = 0;
    await clickThrough(buttonStarting('Ride '));
    // The previous ride's notice is not carried over, nor its sentence offered.
    await pump(2);
    expect(hudText()).not.toMatch(/Lap 1: /);
    expect(offered).not.toContain('lap-ended');
    // The second ride's first lap is its own: after about as long as the
    // first's, and not once the odometer passes the first ride's two laps.
    const second = await pumpUntilLaps(events, 1);
    expect(second).toBeLessThanOrEqual(first + 4);
  });
});

describe('the recording is told how far round the lap the rider is — #1322', () => {
  it('once a second of the ride, not every frame, and only after the lap began', async () => {
    held.on = false;
    const events: string[] = [];
    await mountCircuit(events);
    await clickThrough(buttonStarting('Ride '));

    const frames = await pumpUntilLaps(events, 1);

    const said = events.filter((kind) => kind === 'progress').length;
    expect(events[0]).toBe('started');
    // Before the line, and after it again: the new lap's progress, not the old one's.
    expect(events.indexOf('progress')).toBeLessThan(events.indexOf('lap'));
    await pump(6);
    expect(events.lastIndexOf('progress')).toBeGreaterThan(events.indexOf('lap'));
    // Frames are half a second apart here, so once a second is about half of them.
    expect(said).toBeGreaterThan(0);
    expect(said).toBeLessThanOrEqual(Math.ceil(frames / 2) + 1);
  });

  it('says the distance and the climb of the stretch ridden since the line — #1419', async () => {
    held.on = false;
    const events: string[] = [];
    const said: CourseLineEvent[] = [];
    // Two metres up for every ten of the way out: the climb said is not nought.
    const route = lapCircuit(2);
    const total = route.profile.totalDistance as number;
    await mountCircuit(events, said, route, false);
    await clickThrough(buttonStarting('Ride '));

    await pumpUntilLaps(events, 1);
    await pump(4);
    const line = said.findIndex((event) => event.kind === 'lap');
    const before = said.slice(0, line).filter((event) => event.kind === 'progress');
    const after = said.slice(line).filter((event) => event.kind === 'progress');
    const last = before.at(-1);
    const next = after[0];
    if (last?.kind !== 'progress' || next?.kind !== 'progress') {
      throw new Error('progress was not said on both sides of the line');
    }
    // The last said before the line: nearly the whole lap — said within the
    // last second of riding it, which is under 25 m here…
    expect(last.distance).toBeLessThan(total);
    expect(last.distance).toBeGreaterThan(total - 25);
    // …and the climb of THAT stretch, the profile's own figure for it: out to
    // the turn is 30 m up, less what the run rule leaves out.
    expect(last.ascent).toBeGreaterThan(20);
    expect(courseProgressEvent(route.profile, last.distance)).toStrictEqual(last);
    // The first said after it is of the new lap, measured from the line.
    expect(next.distance).toBeGreaterThan(0);
    expect(next.distance).toBeLessThan(25);
  });
});

describe('a lap’s summary respects the announcements setting — #1312', () => {
  it('is shown and not said with announcements off, which is the default', async () => {
    held.on = false;
    const events: string[] = [];
    await mountCircuit(events);
    await clickThrough(buttonStarting('Ride '));
    const region = (): string =>
      mounted?.container.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';

    await pumpUntilLaps(events, 1);

    // The notice is on the HUD, and the region is offered the sentence…
    expect(hudText()).toMatch(/Lap 1: /);
    expect(offered).toContain('lap-ended');
    // …and does not say it, now or for as long as the notice is shown.
    for (let frames = 0; frames < 8; frames += 1) {
      await pump(1);
      expect(region()).not.toMatch(/Lap 1:/);
    }
    // ⚠️ So the notice says it ITSELF (SC 4.1.3, #1316's fourth review): it is
    // a status message, and with the region silent nothing else exposes it.
    expect(lapNoticeRole()).toBe('status');
  });

  it('is said with announcements on', async () => {
    held.on = false;
    turnAnnouncementsOn();
    const events: string[] = [];
    await mountCircuit(events);
    await clickThrough(buttonStarting('Ride '));

    await pumpUntilLaps(events, 1);
    await pump(2);

    expect(
      mounted?.container.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '',
    ).toMatch(/^Lap 1:/);
    // And the notice is NOT a second live region: the lap is said once.
    expect(hudText()).toMatch(/Lap 1: /);
    expect(lapNoticeRole()).toBeNull();
  });
});

/** The `role` of the lap notice on the HUD, `null` when it has none, `undefined` when it is not shown. */
function lapNoticeRole(): string | null | undefined {
  const label = [...(mounted?.container.querySelectorAll('.oyl-status__label') ?? [])].find(
    (each) => each.textContent?.startsWith('Lap '),
  );
  const notice = label?.closest('.oyl-status');
  return notice === null || notice === undefined ? undefined : notice.getAttribute('role');
}

describe('the lap sentence is never said after its notice has gone — #1312', () => {
  it('is taken back once the notice has gone, however long a higher event held the region', async () => {
    const events: string[] = [];
    await mountCircuit(events);
    await clickThrough(buttonStarting('Ride '));
    held.on = true;
    try {
      await pumpUntilLaps(events, 1);
      // Held, so the sentence waits — and is offered while it can still be said.
      expect(offered).toContain('lap-ended');
      for (let frames = 0; frames < (LAP_NOTICE_SECONDS + 2) * 2; frames += 1) await pump(1);
      expect(hudText()).not.toMatch(/Lap 1: /);
      offered.length = 0;
      await pump(2);
      // The notice has gone, so the sentence is no longer offered.
      expect(offered).not.toContain('lap-ended');
    } finally {
      held.on = false;
    }
    // And the region, free again, does not say it late.
    await pump(4);
    expect(
      mounted?.container.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '',
    ).not.toMatch(/^Lap 1:/);
  });
});
