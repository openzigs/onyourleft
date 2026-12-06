// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **The Ride screen keeps the screen on for the whole ride** — #3830.
 *
 * Found on the owner's tablet on 2026-12-06: only the trainer game and the
 * side-camera pairing took the wake lock, so the system's screen timeout put
 * the tablet to sleep partway through a ramp test on the Ride screen (#3827,
 * #3828).
 *
 * The REAL controller against the #44 simulator's trainer, the REAL Ride
 * screen, and the REAL `browserScreenLockSource` over a page that can be
 * hidden (`wake-lock-testing.ts`): what is asserted is how many sentinels the
 * platform holds and how many it was asked for, never what a stub was handed.
 *
 * ⚠️ **Release is the half that matters** (`wake-lock.ts`'s own emphasis): a
 * lock that is never given back keeps a tablet awake in a pocket until its
 * battery is flat, and nothing about that looks like this screen's fault. Each
 * exit path is its own case for that reason.
 */

import {
  BUILT_IN_WORKOUTS,
  rampInWatts,
  revolutionsPerMinute,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
  type WorkoutBlock,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import { createSimulator, ftmsTrainer, type SimulatorBench } from '@onyourleft/sensors/simulator';
import {
  activityId,
  lapId,
  recordingSessionId,
  workoutId,
  type WorkoutRecord,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { browserScreenLockSource } from '../game/hud/wake-lock';
import { hideablePage, type HideablePage } from '../game/hud/wake-lock-testing';
import { AppShell } from '../shell/AppShell';
import { hrefFor, matchHash, routeById } from '../shell/routes';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { mount, settle, type Mounted } from '../testing/mount';
import { RideView } from '../views/RideView';
import {
  builtInRideFromQuery,
  hrefForRidingBuiltIn,
  offeredWorkout,
} from '../workouts/built-in-ride';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import { createRideController, type RideController } from './controller';
import { simulatedOpenTrainer } from './simulated-trainer-testing';
import { ridingSnapshot, stubRideController } from './testing';

const SET_TARGET_POWER = 0x05;
const THRESHOLD = 250;
const FLOOR = 50;

let harness: StoreHarness;
let mounted: Mounted | undefined;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
  await harness.destroy();
});

interface Rig {
  readonly controller: RideController;
  readonly bench: SimulatorBench;
  readonly written: number[][];
  /** Ride `count` more seconds at 90 rpm, ticking the controller each one. */
  readonly ride: (count: number) => Promise<void>;
  /** Every Set Target Power since `from`, in watts. */
  readonly targets: (from?: number) => number[];
}

/**
 * A paired trainer under control, and nothing started. `saveGate`, when
 * given, holds the finished ride's write until the test resolves it.
 */
async function rig(saveGate?: Promise<void>): Promise<Rig> {
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A', minTargetPower: watts(FLOOR) })],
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
      recoverRecording: async (owner, recording) =>
        harness.write(async (store) => store.recoverRecording(owner, recording)),
      deleteRecordingSession: async (owner, recording) =>
        harness.write(async (store) => store.deleteRecordingSession(owner, recording)),
    },
    athleteId: ATHLETE_A,
    newSessionId: () => recordingSessionId('the-ride'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written }),
    rideSave: {
      newActivityId: () => activityId('the-saved-ride'),
      newLapId: () => lapId('the-lap'),
      timeZone: 'Europe/London',
      store: {
        putFinishedRide: async (saved) => {
          await saveGate;
          return harness.write(async (store) => store.putFinishedRide(saved));
        },
      },
    },
  });
  await controller.pair('trainer');
  await controller.requestTrainerControl();
  return {
    controller,
    bench,
    written,
    ride: async (count) => {
      for (let each = 0; each < count; each += 1) {
        bench.rider.set({ cadence: revolutionsPerMinute(90) });
        bench.advance(seconds(1));
        await controller.tick(bench.now);
      }
    },
    targets: (from = 0) =>
      written
        .slice(from)
        .filter((octets) => octets[0] === SET_TARGET_POWER)
        .map((octets) => (octets[1] ?? 0) + ((octets[2] ?? 0) << 8)),
  };
}

/** The real browser source, over a page the test can hide and show. */
function platform(): {
  readonly page: HideablePage;
  readonly source: ReturnType<typeof browserScreenLockSource>;
} {
  const page = hideablePage();
  return { page, source: browserScreenLockSource(page.api, page.page) };
}

/** The Ride screen, with the screen lock the app hands it. */
async function rideScreen(on: Rig, source: ReturnType<typeof browserScreenLockSource>) {
  mounted = await mount(<RideView controller={on.controller} screenLock={source} />);
  await settle();
}

/** Let a controller call's render and the lock's own promises land. */
async function landed(): Promise<void> {
  await settle();
  await settle();
}

/** Whether the platform holds exactly one sentinel and is watching for the page's return. */
function held(page: HideablePage): boolean {
  return page.live() === 1 && page.watching() === 1;
}

/** Whether nothing is held and nothing is left watching the page. */
function givenBack(page: HideablePage): boolean {
  return page.live() === 0 && page.watching() === 0;
}

const steady = (blocks: readonly WorkoutBlock[]): WorkoutRecord => ({
  id: workoutId('w3830'),
  createdBy: ATHLETE_A,
  name: 'Short steady',
  workout: { name: 'Short steady', blocks },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
});

describe('the Ride screen holds the lock for the whole ride — #3830', () => {
  it('takes nothing while idle, takes it at Start, and keeps it through a workout and after it ends', async () => {
    const on = await rig();
    const { page, source } = platform();
    await rideScreen(on, source);
    // An open Ride screen with no ride under way asks for nothing.
    expect(page.requests()).toBe(0);

    await act(async () => {
      await on.controller.start();
    });
    await landed();
    expect(held(page)).toBe(true);
    expect(page.requests()).toBe(1);

    expect(
      on.controller.startWorkout(
        steady([{ kind: 'steady', seconds: seconds(20), target: thresholdShare(0.6) }]),
        watts(THRESHOLD),
      ),
    ).toBe(true);
    await act(async () => {
      await on.ride(10);
    });
    await landed();
    expect(on.controller.getSnapshot().workout?.status).toBe('running');
    expect(held(page)).toBe(true);

    // The workout ends; the ride keeps recording, and the screen stays on.
    await act(async () => {
      await on.ride(20);
    });
    await landed();
    expect(on.controller.getSnapshot().workout?.status).toBe('finished');
    await act(async () => {
      on.controller.endWorkout();
      await on.ride(5);
    });
    await landed();
    expect(on.controller.getSnapshot().workout).toBeUndefined();
    expect(on.controller.getSnapshot().phase).toBe('recording');
    expect(held(page)).toBe(true);
    // One lock for the whole ride: not given back and taken again on the way.
    expect(page.requests()).toBe(1);
    on.controller.dispose();
  });

  it('keeps it while the ride is paused by hand', async () => {
    const on = await rig();
    const { page, source } = platform();
    await rideScreen(on, source);
    await act(async () => {
      await on.controller.start();
      await on.ride(5);
      await on.controller.pause();
    });
    await landed();
    expect(on.controller.getSnapshot().phase).toBe('paused');
    expect(held(page)).toBe(true);
    on.controller.dispose();
  });
});

describe('the Ride screen gives the lock back on every exit path — #3830', () => {
  it('Save: given back once the ride is saved', async () => {
    const on = await rig();
    const { page, source } = platform();
    await rideScreen(on, source);
    await act(async () => {
      await on.controller.start();
      await on.ride(10);
    });
    await landed();
    expect(held(page)).toBe(true);

    await act(async () => {
      on.controller.armStop();
      await on.controller.confirmStop();
    });
    await landed();
    expect(on.controller.getSnapshot().saveState).toBe('saved');
    expect(givenBack(page)).toBe(true);
    // And it stays given back: the stopped screen asks for nothing more.
    act(() => {
      page.hide();
      page.show();
    });
    await landed();
    expect(page.requests()).toBe(1);
    expect(givenBack(page)).toBe(true);
    on.controller.dispose();
  });

  it('Save: held while the save is still being written, then given back', async () => {
    let letSaveLand: (() => void) | undefined;
    const on = await rig(
      new Promise<void>((resolve) => {
        letSaveLand = resolve;
      }),
    );
    const { page, source } = platform();
    await rideScreen(on, source);
    await act(async () => {
      await on.controller.start();
      await on.ride(10);
    });
    await landed();

    let saving: Promise<void> | undefined;
    act(() => {
      on.controller.armStop();
      saving = on.controller.confirmStop();
    });
    await landed();
    // Stopped, and the save not yet landed: the screen stays on for it.
    expect(on.controller.getSnapshot().phase).toBe('stopped');
    expect(on.controller.getSnapshot().stopping).toBe(true);
    expect(held(page)).toBe(true);

    await act(async () => {
      letSaveLand?.();
      await saving;
    });
    await landed();
    expect(on.controller.getSnapshot().saveState).toBe('saved');
    expect(givenBack(page)).toBe(true);
    on.controller.dispose();
  });

  it('Discard: given back once the ride is discarded', async () => {
    const on = await rig();
    const { page, source } = platform();
    await rideScreen(on, source);
    await act(async () => {
      await on.controller.start();
      await on.ride(10);
    });
    await landed();
    expect(held(page)).toBe(true);

    let discarded = false;
    await act(async () => {
      on.controller.armStop();
      on.controller.armDiscard();
      discarded = await on.controller.confirmDiscard();
    });
    await landed();
    expect(discarded).toBe(true);
    expect(on.controller.getSnapshot().saveState).toBe('discarded');
    expect(givenBack(page)).toBe(true);
    on.controller.dispose();
  });

  it('leaving the Ride screen mid-ride: given back, while the ride records on', async () => {
    const on = await rig();
    const { page, source } = platform();
    await rideScreen(on, source);
    await act(async () => {
      await on.controller.start();
      await on.ride(10);
    });
    await landed();
    expect(held(page)).toBe(true);

    mounted?.unmount();
    mounted = undefined;
    await landed();
    expect(givenBack(page)).toBe(true);
    expect(on.controller.getSnapshot().phase).toBe('recording');
    on.controller.dispose();
  });

  it('a screen left before the platform answered gives the late lock straight back', async () => {
    const on = await rig();
    const page = hideablePage();
    let answer: (() => void) | undefined;
    const slow = browserScreenLockSource(
      {
        request: async (kind) => {
          await new Promise<void>((resolve) => {
            answer = resolve;
          });
          return page.api.request(kind);
        },
      },
      page.page,
    );
    await rideScreen(on, slow);
    await act(async () => {
      await on.controller.start();
    });
    await landed();
    expect(answer).toBeDefined();

    mounted?.unmount();
    mounted = undefined;
    answer?.();
    await landed();
    expect(page.requests()).toBe(1);
    expect(givenBack(page)).toBe(true);
    on.controller.dispose();
  });
});

describe('the Ride screen takes the lock again when the page comes back — #3830', () => {
  it('recording: hidden then visible asks for a new lock, and holds it', async () => {
    const on = await rig();
    const { page, source } = platform();
    await rideScreen(on, source);
    await act(async () => {
      await on.controller.start();
      await on.ride(5);
    });
    await landed();
    expect(page.requests()).toBe(1);

    // The platform lets every sentinel go while the page is hidden…
    act(() => {
      page.hide();
    });
    expect(page.live()).toBe(0);
    // …and the Ride screen's lock asks again when it is shown.
    act(() => {
      page.show();
    });
    await landed();
    expect(page.requests()).toBe(2);
    expect(held(page)).toBe(true);
    on.controller.dispose();
  });

  it('idle: the same hidden then visible asks for nothing', async () => {
    const on = await rig();
    const { page, source } = platform();
    await rideScreen(on, source);
    act(() => {
      page.hide();
      page.show();
    });
    await landed();
    expect(page.requests()).toBe(0);
    expect(page.watching()).toBe(0);
    on.controller.dispose();
  });
});

describe('the Ride screen’s lock is the one the shell is handed — #3830', () => {
  // ⚠️ Through `AppShell` at the Ride route: `screenLock` is an optional prop
  // threaded through JSX, and `check:wiring` cannot see a shell that stops
  // passing it. `main.tsx` hands the shell `browserScreenLockSource(
  // platformWakeLock())`, the same source the game is given.
  const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

  it('a ride under way on the shell’s Ride route holds the shell’s lock, and leaving gives it back', async () => {
    globalThis.location.hash = hrefFor(routeById('ride'));
    const { page, source } = platform();
    const stub = stubRideController(ridingSnapshot());
    mounted = await mount(
      <AppShell capabilities={NO_BLUETOOTH} rideController={stub.controller} screenLock={source} />,
    );
    await landed();
    expect(document.querySelector('.oyl-ride')).not.toBeNull();
    expect(held(page)).toBe(true);

    mounted.unmount();
    mounted = undefined;
    await landed();
    expect(givenBack(page)).toBe(true);
  });
});

// --- What the trainer holds across a screen-off ------------------------------

/** The ramp's warm-up, and where its nth step (from 1) begins. */
const WARM_UP = 480;
const stepStarts = (n: number): number => WARM_UP + (n - 1) * 60;

function template(id: string): WorkoutTemplate {
  const found = BUILT_IN_WORKOUTS.find((each) => each.id === id);
  if (found === undefined) throw new Error(`no built-in ${id}`);
  return found;
}

/** Built-in `id`, made from *Ride it*'s address as the Ride screen makes it. */
function builtIn(id: string): WorkoutRecord {
  const ride = builtInRideFromQuery(
    matchHash(hrefForRidingBuiltIn(template(id), EMPTY_TAILOR_DRAFT)).query,
  );
  if (ride === undefined) throw new Error('the address asks for no built-in');
  const offered = offeredWorkout(ride, ATHLETE_A, undefined, 1_800_000_000, undefined);
  if (offered.status !== 'offered') throw new Error(offered.message);
  return offered.record;
}

const elapsed = (controller: RideController): number =>
  controller.getSnapshot().workout?.elapsedSeconds ?? 0;

/** The ramp step the workout's own clock is in, from 1. */
const stepAt = (at: number): number => Math.floor((at - WARM_UP) / 60) + 1;

describe('a ramp resumed after the app was suspended writes no burst of missed targets — #3830', () => {
  // ⚠️ Trainer control is a safety class (CLAUDE.md §6). What the owner saw on
  // 2026-12-06 with the screen off (#3827): the trainer kept the last target,
  // and the ramp stopped stepping up. A suspended WebView runs no ticks, so
  // here three whole minutes pass on the bench with no tick at all; then ONE
  // tick, as the browser's interval fires on the way back.
  //
  // ⚠️ What this does NOT hold: the workout's clock runs on through the
  // suspension, so that one write can be several steps above the last (180 W
  // to 225 W here). That is #3842, which owns changing it; this case holds
  // only that no target for a missed minute is ever written.
  const ramp = rampInWatts(watts(THRESHOLD));
  const targetOfStep = (n: number): number => ramp.startWatts + (n - 1) * ramp.stepWatts;

  it('the first tick back writes at most one target, the current step’s, and never one per missed minute', async () => {
    expect(ramp.exact).toBe(true);
    const on = await rig();
    await on.controller.start();
    expect(on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD))).toBe(true);
    for (let guard = 0; elapsed(on.controller) < stepStarts(3) + 30; guard += 1) {
      if (guard > 2000) throw new Error('the workout did not move on');
      await on.ride(1);
    }
    expect(on.targets().at(-1)).toBe(targetOfStep(3));
    const before = on.controller.getSnapshot().workout?.elapsedSeconds ?? 0;

    // The app is suspended: the trainer goes on, nothing in the page runs.
    const mark = on.written.length;
    on.bench.rider.set({ cadence: revolutionsPerMinute(90) });
    on.bench.advance(seconds(180));
    expect(on.written.length).toBe(mark);
    // What the trainer holds meanwhile: the last target written.
    expect(on.bench.device(deviceId('kickr')).inspect().ftms?.targetPower).toBe(targetOfStep(3));

    // The page comes back: one tick.
    await on.controller.tick(on.bench.now);
    for (let flush = 0; flush < 20; flush += 1) await Promise.resolve();
    const now = elapsed(on.controller);
    const current = targetOfStep(stepAt(now));
    const afterOne = on.targets(mark);
    expect(afterOne.length).toBeLessThanOrEqual(1);
    for (const target of afterOne) expect(target).toBe(current);

    // And the seconds after it: still only the current step, never the
    // steps the suspension skipped.
    await on.ride(5);
    const skipped = [];
    for (let step = stepAt(before) + 1; step < stepAt(now); step += 1) {
      skipped.push(targetOfStep(step));
    }
    for (const target of on.targets(mark)) {
      expect(skipped).not.toContain(target);
      expect(target).toBe(current);
    }
    on.controller.dispose();
  });
});
