// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **A group ride reaches no trainer write** — the `group-ride-cannot-reach-trainer`
 * gate of ADR 0101 D-6.6 and the owner's ruling 4 of 2026-11-26. **Its
 * first case is #3303's and the presses are #3307's; #3308 completes it**
 * (the worst case, ERG, the release through the Ride screen) and names it in
 * `docs/agents/game.md` beside the others.
 *
 * ## The first case: simulation mode, write for write
 *
 * A draft changes WHEN a grade arrives, never WHAT is sent (ADR 0067 D-3.3):
 * a sheltered rider reaches the next rise sooner. So a ride with the group is
 * not compared with a ride alone, whose grades arrive later. It is compared
 * with **the same ride at the same draft factors without the group**:
 *
 * 1. **With the group.** The real picker, *Ride with a group* switched on,
 *    the real *Ride*, a ready trainer through the real `gameTrainerPortOver`.
 *    Every factor `GameView` hands `GameSimulation.draftWith` is kept, in
 *    order, by wrapping the real class.
 * 2. **Without it, at those factors.** The same picker with the switch left
 *    off, the same power on the same frames. `GameView` hands this ride no
 *    draft at all, so the wrapped class hands it the kept factors, one after
 *    each frame whose steps ran, which is when the first ride was handed them.
 * 3. **Alone**, with neither, to show that the factors matter: its writes
 *    differ, so the equality above is not two rides that never drafted.
 *
 * **Every write of 1 equals the write of 2 at the same place in the order**:
 * each Set Indoor Bike Simulation Parameters the gradient session sent, and
 * the release when the ride is left. The group stepped, rotated, waited and
 * was drawn through the whole of 1, and not a write moved.
 *
 * ## The presses (#3307, ADR 0101 D-6.5)
 *
 * (And since #3631 the pull's length, pressed longer and shorter beside each
 * sit-in toggle: an input to the rotation too, and to nothing else.)
 * The pull-off press and the sit-in choice are inputs to the rotation and to
 * a drawing. A fourth ride, **pressed**, holds a wheel (its power chosen each
 * frame from the line, kept frame by frame), presses pull off before every
 * frame by the lane key and by the HUD's button in turn, takes a pull and
 * ends it by a press, toggles sit-in on and off, eases off the back so the
 * line waits, and comes back. A pull-off and a sat-out turn both change the
 * rider's shelter, so, as above, it is compared with **the same power on the
 * same frames at the same draft factors, with no group and so no press**:
 * every write equal, in order, the release included. A case of its block
 * shows the presses bit, so the equality is not two rides in which nothing
 * was pressed. The pressed ride and its twin are each ridden a part at a
 * time, a case to a part, as the worst case below is (#3414: the pressed ride
 * in one case ran to 5 s under coverage on CI; #1688: cheaper, never a longer
 * timeout).
 *
 * ## The worst case (#3308, ADR 0101 D-6.1 to D-6.6)
 *
 * One scripted ride, on a road with a rise and a climb, in which **every cue
 * kind is selected** (kept by wrapping `hud/group-ride-hud.ts`
 * §`groupRideCueSelected`, which hands each to the HUD's line and the
 * announcer, with announcements on) and the rider takes two pulls, surges,
 * presses pull off, sits in and out, rides off the front, closes a gap, loses
 * the power reading as they pull off so the line **waits to a stop**, eases
 * too much latching on, is **gapped** and **swept**, and lets the line go at a
 * climb's crest so it **regroups over the climb** while they are **off the
 * back**. Each frame's power is chosen from the line as the newest step left
 * it. Its twin is **the same power and reading on the same frames at the same
 * draft factors with no group**, and every write is equal, in order, the
 * release when the ride is left included. Both are ridden a part at a time, a
 * case to a part (#1688: cheaper, never a longer timeout), and the file's
 * hooks leave a ride alone while it is part of the way through.
 *
 * ⚠️ **Each stage of it rests on a rule of the line, and the order is not
 * free.** `eased-too-much` needs the rider latching more than 5 m back, which
 * the rotation ends at once inside 5 m, so it is reached only as the line's
 * first hold ends and it rides away unpaced: after any wait or regroup the
 * line is paced to the rider (ADR 0101's Amendments) and never pulls away
 * again. So the wait comes first and the climb last.
 *
 * **Every sound fires** (#3306, ADR 0101 D-5.2): the device's sounds are on
 * and a recording double stands for the platform's audio (`audio-testing.ts`),
 * so the group ride's sound for each cue kind it selects reaches the port,
 * and the twin's reaches it none. A sound is a call on the audio port, which
 * has no trainer method, and the write-for-write equality below holds with
 * them playing.
 *
 * ## ERG (#3308, ADR 0101 D-6.3)
 *
 * A workout in ERG on a real ride controller over the #44 simulated FTMS
 * trainer, with the group **forced** on beside it (`choice.ts`
 * §`groupRideUnavailable` wrapped: the chooser offers no group beside a
 * workout, D-1.5), against the same ride with no group: every byte on the
 * wire the same at the same frame, and the release after *End ride* the same
 * bytes. The release when a ride is left is the worst case's.
 *
 * ## A drop ride (#3420)
 *
 * A fifth ride, chosen as a **drop ride** on the chooser's kind select: the
 * rider holds the last wheel, eases off it until the group warns them and
 * drops them, and then holds the wheel again, which rides them back up to the
 * group's last wheel. Its twin is the same power on the same frames at the
 * same draft factors with no group, and every write is equal, in order, the
 * release included. The worst case selects every cue kind a no-drop ride can;
 * a drop ride's two kinds are this ride's.
 *
 * The static half, that no module of the mode imports the trainer, is
 * `group-ride-imports-cannot-reach-trainer.test.ts` beside this file, and
 * `check:wiring`'s WIRE005.
 *
 * The existing gates (`draft-cannot-reach-trainer.test.tsx`,
 * `solo-draft-cannot-reach-trainer.test.tsx`,
 * `lap-race/lap-race-cannot-reach-trainer.test.ts`, `model-pacer-wiring.test.tsx`)
 * are kept green unmodified.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BOT_TACTIC_WHEEL_GAP_METRES,
  CUE_DROP_KINDS,
  CUE_KINDS,
  CUE_LEVEL_KINDS,
  groupWheelGapM,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
  type CueKind,
  type CueLevel,
} from '@onyourleft/domain';
import type { SimulationParameters } from '@onyourleft/sensors/protocol';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import { recordingSessionId, workoutId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';

import type { RecordingCheckpointStore } from '../../recording/recorder';
import { createRideController, type RideController } from '../../ride/controller';
import { simulatedOpenTrainer } from '../../ride/simulated-trainer-testing';
import { chooseOption, mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { endRideAnswer } from '../end-ride-testing';
import { GROUP_RIDE_CUE_SOUND } from '../audio-cues';
import { recordingOutput } from '../audio-testing';
import { CUES_STORAGE_KEY } from '../cue-preference';
import { GameView, type GamePort, type RidableRoute } from '../GameView';
import { ANNOUNCEMENTS_STORAGE_KEY } from '../hud/announce-preference';
import {
  GROUP_TARGET_FASTER_LABEL,
  GROUP_TARGET_LIMIT_SENTENCE,
  GROUP_TARGET_SLOWER_LABEL,
  PULL_LONGER_LABEL,
  PULL_OFF_BUTTON_LABEL,
  PULL_SHORTER_LABEL,
  SIT_IN_BUTTON_LABEL,
} from '../hud/GroupRideControls';
import type { GameRenderer } from '../port';
import { northRoute } from '../route-fixtures-testing';
import { gameTrainerPortOver, type GameTrainerPort, type GradientTrainer } from '../trainer-port';

import { GROUP_RIDE_STORAGE_KEY, GROUP_WALKTHROUGH_OFFER_TEXT } from './choice';
import type { GroupRideSession } from './ride-group';

/** What the wrapped simulation kept and was told to replay, for one ride. */
const seen = vi.hoisted(() => ({
  /** Every factor the ride handed `draftWith`, in order. */
  given: [] as number[],
  /** Factors to hand a ride that is handed none, or `undefined` to hand nothing. */
  replay: undefined as readonly number[] | undefined,
  replayed: 0,
  /** The newest simulation's odometer, read after each frame. */
  odometer: () => Number.NaN,
  /** The group's session as the ride's newest step left it (#3307): read, never called. */
  session: undefined as GroupRideSession | undefined,
  /** Every cue kind the selector chose, in order, as the HUD was handed it (#3308). */
  cued: [] as CueKind[],
  /** Offer the group whatever holds the trainer: the ERG case forces it beside a workout (#3308). */
  forceOffered: false,
  /** Each step the first-ride walkthrough was on, in order, as the ride's frames left it (#3425). */
  walkthroughSteps: [] as string[],
  /** Each target the group's plan rode, in order, as the ride's frames left it (#3424). */
  targets: [] as number[],
  /** The screen's text as the newest minute's ride was left (#3424). */
  shown: '',
}));

vi.mock('./choice', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./choice')>();
  return {
    ...actual,
    groupRideUnavailable: (...args: Parameters<typeof actual.groupRideUnavailable>) =>
      seen.forceOffered ? undefined : actual.groupRideUnavailable(...args),
  };
});

vi.mock('../hud/group-ride-hud', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hud/group-ride-hud')>();
  return {
    ...actual,
    groupRideCueSelected: (...args: Parameters<typeof actual.groupRideCueSelected>) => {
      const [, selected] = args;
      if (selected !== null) seen.cued.push(selected.kind);
      return actual.groupRideCueSelected(...args);
    },
  };
});

vi.mock('./ride-group', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ride-group')>();
  return {
    ...actual,
    stepGroupRideSession: (...args: Parameters<typeof actual.stepGroupRideSession>) => {
      seen.session = actual.stepGroupRideSession(...args);
      return seen.session;
    },
  };
});

vi.mock('../simulation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../simulation')>();
  class WatchedSimulation extends actual.GameSimulation {
    constructor(...args: ConstructorParameters<typeof actual.GameSimulation>) {
      super(...args);
      seen.odometer = () => this.state.ride.distance;
    }

    override draftWith(k: number): void {
      seen.given.push(k);
      super.draftWith(k);
    }

    override advanceTo(
      ...args: Parameters<InstanceType<typeof actual.GameSimulation>['advanceTo']>
    ) {
      const tick = super.advanceTo(...args);
      // A ride with no group is handed no draft by `GameView`: hand it the
      // kept one where the grouped ride was handed its own, after a frame
      // whose steps ran, to be ridden from the next step on.
      if (seen.replay !== undefined && tick.steps > 0) {
        const k = seen.replay[seen.replayed];
        seen.replayed += 1;
        if (k !== undefined) super.draftWith(k);
      }
      return tick;
    }
  }
  return { ...actual, GameSimulation: WatchedSimulation };
});

/** A rolling road of the rider's own: 3 m up and down every 300 m, so the grade the trainer is sent keeps changing. */
const ROUTE: RidableRoute = {
  id: 'route-rolling',
  name: 'Rolling',
  profile: northRoute(4_000, (along) => 3 * Math.sin((along / 300) * Math.PI * 2)),
  attempts: 0,
};

/** The power the rider holds on the frame being ridden: 150 W unless a ride scripts it (#3307). */
let powerNow = 150;
/** Whether the power reading is live on the frame being ridden: always, unless a ride scripts a loss (#3308). */
let liveNow = true;

const port: GamePort = {
  listRoutes: () => Promise.resolve([ROUTE]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(powerNow), live: liveNow, paired: true },
    cadence: { value: 90, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

/**
 * The road of every ride of a minute (the first block's, the walkthrough's and
 * the coaching levels'): the same rolling grade as {@link ROUTE}, a quarter of
 * its length, which is still more than the rider rides in a minute. The
 * chooser solves the group's plan over the route as the switch is turned on,
 * again for the walkthrough's offer, and again as the ride starts: each solve
 * is a steady speed for every 10 m of road at every power it tries, so a
 * shorter road is a cheaper ride (#3551: the walkthrough's first case ran to
 * 5 s under coverage on CI; #3576: the file's first case ran past 5 s on CI,
 * and locally three in five of its milliseconds were those solves on the 4 km
 * road; #1688: cheaper, never a longer timeout). The pressed, drop and ERG
 * rides keep {@link ROUTE}.
 */
const MINUTE_ROUTE: RidableRoute = {
  ...ROUTE,
  id: 'route-rolling-short',
  profile: northRoute(1_000, (along) => 3 * Math.sin((along / 300) * Math.PI * 2)),
};

/** {@link port} on {@link MINUTE_ROUTE}. */
const minutePort: GamePort = { ...port, listRoutes: () => Promise.resolve([MINUTE_ROUTE]) };

/** A view with no drawing context (#2524): the frame is built once and the ride is ridden in full. */
const renderer: GameRenderer = {
  loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
  create: () => ({
    hasContext: false,
    prepare: () => Promise.resolve(),
    render: () => undefined,
    setQuality: () => undefined,
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: () => undefined,
  }),
};

/** One thing the trainer was sent. */
type Write =
  | { readonly kind: 'simulation'; readonly parameters: SimulationParameters }
  | { readonly kind: 'release' };

/** A ready trainer in simulation mode through the real `gameTrainerPortOver`, keeping everything it is sent. */
function writingTrainer(written: Write[]): GameTrainerPort {
  const control: GradientTrainer = {
    setSimulationParameters: (parameters) => {
      written.push({ kind: 'simulation', parameters });
      return Promise.resolve();
    },
    letGo: () => {
      written.push({ kind: 'release' });
      return Promise.resolve({ kind: 'stopped' as const });
    },
  };
  return gameTrainerPortOver({
    getSnapshot: () => ({
      trainer: { paired: true, controllable: true, canSimulate: true, hasControl: true },
      workout: undefined,
    }),
    simulationControl: () => control,
    requestTrainerControl: () => Promise.resolve(),
    noteGameRideEnded: () => undefined,
    subscribe: () => () => undefined,
  });
}

/**
 * A ride of a minute's frame is half a second, so its minute is ridden in
 * half the frames of a quarter-second one: the walkthrough's since #3551, and
 * every such ride's since #3576, when the first case's ride ran past 5 s on CI
 * and its 240 frames were three in five of its milliseconds once its road was
 * shortened. The grade is sampled on each, and written at its own rate.
 */
const FRAME_MS = 500;
/** Sixty seconds: the rider crosses a rise and a fall of the road. */
const FRAMES = 120;
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  // A ride part of the way through rides on from where the last case left it.
  if (partRide !== undefined) return;
  pending = [];
  nowMs = 1_000_000;
  powerNow = 150;
  liveNow = true;
  seen.session = undefined;
  seen.given = [];
  seen.replay = undefined;
  seen.replayed = 0;
  seen.forceOffered = false;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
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

afterEach(({ task }) => {
  // #3576: a case that failed, a timeout above all, may leave its ride
  // running. Its screen is taken down here whatever it was part of, so the
  // ride stops at its next frame (`owned`) instead of riding on into the next
  // case's frames and taking that case's screen down as it ends: on CI one
  // timed-out case failed the 74 after it that way.
  if (task.result?.state === 'fail') partRide = undefined;
  if (partRide !== undefined) return;
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
  expect(element).toBeDefined();
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

/**
 * Refuse a frame to a ride whose screen is no longer the one mounted (#3576):
 * one a failed case left running, whose screen the file's `afterEach` took
 * down. Each ride keeps its own screen and takes down only that one, so such a
 * ride fails here, in the case that left it, and never rides the next case's
 * frames.
 */
function owned(view: Mounted, frame: number): void {
  if (mounted !== view) {
    throw new Error(`the ride was left by a case that failed, at frame ${String(frame)}`);
  }
}

/**
 * One frame of `view`'s ride: every callback waiting. The
 * ride's own, and, since #3307, the one poll the HUD's gamepad reader makes as
 * a group ride mounts it (it finds no pad and asks for no more), which would
 * otherwise be handed a frame of the ride's.
 */
async function oneFrame(view: Mounted, frame: number, frameMs = FRAME_MS): Promise<void> {
  owned(view, frame);
  const due = pending;
  if (due.length === 0) throw new Error(`the ride stopped asking for frames at ${String(frame)}`);
  pending = [];
  nowMs += frameMs;
  await act(async () => {
    for (const next of due) next(nowMs);
    await Promise.resolve();
    await Promise.resolve();
  });
}

interface Run {
  /** Everything the trainer was sent, in order, the release included. */
  readonly written: readonly Write[];
  /** Every factor the ride itself handed the simulation. */
  readonly given: readonly number[];
  /** Where the rider was when the ride was left, metres. */
  readonly distance: number;
}

/**
 * Ride {@link FRAMES} frames of {@link MINUTE_ROUTE} from the real picker and
 * leave; `replay` hands a groupless ride these factors. `'walkthrough'`
 * switches the group on and presses the setup's *Show me how it works* in
 * place of *Ride* (#3425).
 */
async function rideWith(
  group: boolean | 'walkthrough',
  replay?: readonly number[],
  presses?: ReadonlyMap<number, string>,
): Promise<Run> {
  seen.given = [];
  seen.replay = replay;
  seen.replayed = 0;
  seen.targets = [];
  // One line every time: the seed `ride-group.ts` draws at the press. Drawn afresh for
  // each run, the line's turns fell differently from one run to the next, and the rider's
  // shelter over this minute with them: by 392 m of road in one run and 373 m in the next,
  // either side of the mark below (#3593 found it; the rides further down pin theirs so).
  const seeded = vi
    .spyOn(globalThis.crypto, 'getRandomValues')
    .mockImplementation(<T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = 7;
      return array;
    });
  const written: Write[] = [];
  const view = await mount(
    <GameView
      port={minutePort}
      renderer={() => Promise.resolve(renderer)}
      trainer={writingTrainer(written)}
      now={() => nowMs}
    />,
  );
  mounted = view;
  await settle();
  if (group !== false) {
    await clickThrough(
      queryAll<HTMLInputElement>(view.container, 'input[type="checkbox"]').find((input) =>
        (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
      ),
    );
  }
  await clickThrough(
    queryAll<HTMLButtonElement>(view.container, 'button').find((button) =>
      group === 'walkthrough'
        ? button.textContent === GROUP_WALKTHROUGH_OFFER_TEXT.show
        : (button.textContent ?? '').startsWith('Ride '),
    ),
  );
  seen.walkthroughSteps = [];
  for (let frame = 0; frame < FRAMES; frame += 1) {
    // #3424: a press of the HUD's Slower or Faster, between frames as a tap is.
    const pressed = presses?.get(frame);
    if (pressed !== undefined) await clickThrough(hudButton(pressed));
    await oneFrame(view, frame);
    const target = seen.session?.road.plan.targetSpeed;
    if (target !== undefined && target !== seen.targets.at(-1)) seen.targets.push(target);
    const step = seen.session?.walkthrough?.step;
    if (step !== undefined && step !== seen.walkthroughSteps.at(-1))
      seen.walkthroughSteps.push(step);
  }
  await settle();
  // #3424: what the HUD said as the ride was left.
  seen.shown = view.container.textContent ?? '';
  const distance = seen.odometer();
  const given = [...seen.given];
  // Leaving the ride releases the trainer, as any game ride does.
  view.unmount();
  if (mounted === view) mounted = undefined;
  await settle();
  seeded.mockRestore();
  return { written: [...written], given, distance };
}

/**
 * Each ride, ridden once by the first case that asks for it and read by every
 * case after, so a case pays for one ride (#1688's ruling: a slow case is
 * made cheaper, never given a longer timeout).
 */
const runs = new Map<string, Promise<Run>>();
function ridden(
  name:
    | 'grouped'
    | 'replayed'
    | 'alone'
    | 'walked'
    | 'walkedReplayed'
    | 'targeted'
    | 'targetedReplayed',
): Promise<Run> {
  let run = runs.get(name);
  if (run === undefined) {
    run =
      name === 'targeted'
        ? rideWith(true, undefined, TARGET_PRESSES)
        : name === 'targetedReplayed'
          ? ridden('targeted').then((targeted) => rideWith(false, targeted.given))
          : name === 'grouped'
            ? rideWith(true)
            : name === 'alone'
              ? rideWith(false)
              : name === 'walked'
                ? rideWith('walkthrough')
                : name === 'walkedReplayed'
                  ? ridden('walked').then((walked) => rideWith(false, walked.given))
                  : ridden('grouped').then((grouped) => rideWith(false, grouped.given));
    runs.set(name, run);
    run.catch(() => runs.delete(name));
  }
  return run;
}

const grades = (run: Run): number[] =>
  run.written.flatMap((write) => (write.kind === 'simulation' ? [write.parameters.grade] : []));

describe('a group ride reaches no trainer write in simulation mode — #3303, ADR 0101 D-6.6', () => {
  it('rides with the group: the rider is sheltered, and the trainer is sent the road', async () => {
    const grouped = await ridden('grouped');
    // The rider WAS drafted, so nothing below can pass because the group never took effect.
    expect(grouped.given.length).toBeGreaterThan(FRAMES / 2);
    expect(Math.min(...grouped.given)).toBeLessThan(0.7);
    // And the trainer was sent a road that rises and falls, many times over.
    const sent = grades(grouped);
    expect(sent.length).toBeGreaterThan(15);
    expect(Math.max(...sent)).toBeGreaterThan(2);
    expect(Math.min(...sent)).toBeLessThan(-2);
    // The shorter road (#3576) outlasts the minute: the rider never reaches its end.
    expect(grouped.distance).toBeLessThan(MINUTE_ROUTE.profile.totalDistance);
  });

  it('rides alone: no factor is handed, the rider is slower, and the grades arrive differently', async () => {
    const grouped = await ridden('grouped');
    const alone = await ridden('alone');
    expect(alone.given).toStrictEqual([]);
    expect(grouped.distance).toBeGreaterThan(alone.distance + 10);
    expect(alone.written).not.toStrictEqual(grouped.written);
  });

  it('sends the same writes, write for write, as the same ride at the same draft factors without the group', async () => {
    const grouped = await ridden('grouped');
    const replayed = await ridden('replayed');
    // The groupless ride was handed nothing by the game, and every kept factor by this file.
    expect(replayed.given).toStrictEqual([]);
    expect(seen.replayed).toBe(grouped.given.length);
    expect(replayed.distance).toBe(grouped.distance);
    expect(replayed.written.length).toBe(grouped.written.length);
    grouped.written.forEach((write, index) => {
      expect(replayed.written[index], `write ${String(index)}`).toStrictEqual(write);
    });
    // The release too: leaving a group ride lets the trainer go exactly as leaving any ride does.
    expect(grouped.written.filter((write) => write.kind === 'release').length).toBeGreaterThan(0);
    expect(grouped.written.at(-1)).toStrictEqual({ kind: 'release' });
  });
});

/**
 * #3424: *Slower* five times, then *Faster* five times, on the HUD, each
 * between two frames of the minute's ride: a step every two seconds down,
 * and up again after a while at the slowest of them. Down first: this line
 * can lead 33 km/h on this road and no more, so five steps up from the
 * chooser's 30 km/h would be refused at the fourth. Then four more *Faster*,
 * the last past what the line can lead: refused, and said.
 */
const TARGET_PRESSES: ReadonlyMap<number, string> = new Map([
  ...[20, 24, 28, 32, 36].map((frame) => [frame, GROUP_TARGET_SLOWER_LABEL] as const),
  ...[70, 74, 78, 82, 86].map((frame) => [frame, GROUP_TARGET_FASTER_LABEL] as const),
  ...[92, 96, 100, 104].map((frame) => [frame, GROUP_TARGET_FASTER_LABEL] as const),
]);

describe('Slower and Faster reach no trainer write — #3424, ADR 0101 D-6.5', () => {
  it('presses Slower five times and Faster five times through a ride, each press moving the group’s target, and one past the fastest refused and said', async () => {
    const targeted = await ridden('targeted');
    expect(targeted.given.some((k) => k < 1)).toBe(true);
    // Down a km/h a press, and up again, and three more: fourteen targets ridden.
    const kmh = seen.targets.map((target) => Math.round(target * 3.6 * 1e6) / 1e6);
    expect(kmh).toStrictEqual([30, 29, 28, 27, 26, 25, 26, 27, 28, 29, 30, 31, 32, 33]);
    // The fourth was past what the line can lead: the target stayed, and the HUD said why.
    expect(seen.shown).toContain(GROUP_TARGET_LIMIT_SENTENCE.fastest);
  });

  it('sends the same writes, write for write, the release included, as the same power at the same draft factors with no group and no press', async () => {
    const targeted = await ridden('targeted');
    const replayed = await ridden('targetedReplayed');
    expect(replayed.given).toStrictEqual([]);
    expect(seen.replayed).toBe(targeted.given.length);
    expect(replayed.distance).toBe(targeted.distance);
    expect(replayed.written.length).toBe(targeted.written.length);
    targeted.written.forEach((write, index) => {
      expect(replayed.written[index], `write ${String(index)}`).toStrictEqual(write);
    });
    expect(targeted.written.at(-1)).toStrictEqual({ kind: 'release' });
  });
});

describe('the first-ride walkthrough reaches no trainer write — #3425, ADR 0101 D-6.6', () => {
  it('rides the walkthrough from the setup: three bots, the rider sheltered, its steps followed', async () => {
    const walked = await ridden('walked');
    expect(seen.session?.choice.walkthrough).toBe(true);
    expect(seen.session?.botIds).toHaveLength(3);
    // The rider WAS drafted, and the walkthrough moved on with the line.
    expect(walked.given.length).toBeGreaterThan(FRAMES / 2);
    expect(Math.min(...walked.given)).toBeLessThan(0.7);
    expect(seen.walkthroughSteps[0]).toBe('hold-wheel');
    expect(seen.walkthroughSteps.length).toBeGreaterThan(1);
    expect(grades(walked).length).toBeGreaterThan(15);
  });

  it('sends the same writes, write for write, as the same ride at the same draft factors without the group', async () => {
    const walked = await ridden('walked');
    const replayed = await ridden('walkedReplayed');
    expect(replayed.given).toStrictEqual([]);
    expect(seen.replayed).toBe(walked.given.length);
    expect(replayed.distance).toBe(walked.distance);
    expect(replayed.written).toStrictEqual(walked.written);
    expect(walked.written.at(-1)).toStrictEqual({ kind: 'release' });
  });
});

/** A level's ride: what it wrote, and what it coached. */
interface LevelRun extends Run {
  /** The level the session was coached at as the ride was left. */
  readonly level: CueLevel | undefined;
  /** Every kind the selector chose, in order. */
  readonly cued: readonly CueKind[];
}

/**
 * The grouped ride of the first case at `level`, chosen on the real picker,
 * on one line every time (the seed the press draws, pinned), so the three
 * levels ride the same line at the same power on the same frames.
 */
async function rideLevel(level: CueLevel): Promise<LevelRun> {
  const seeded = vi
    .spyOn(globalThis.crypto, 'getRandomValues')
    .mockImplementation(<T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = 7;
      return array;
    });
  seen.given = [];
  seen.replay = undefined;
  seen.replayed = 0;
  seen.session = undefined;
  seen.cued = [];
  const written: Write[] = [];
  try {
    const view = await mount(
      <GameView
        port={minutePort}
        renderer={() => Promise.resolve(renderer)}
        trainer={writingTrainer(written)}
        now={() => nowMs}
      />,
    );
    mounted = view;
    await settle();
    await clickThrough(
      queryAll<HTMLInputElement>(view.container, 'input[type="checkbox"]').find((input) =>
        (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
      ),
    );
    const coaching = queryAll<HTMLLabelElement>(view.container, 'label').find((label) =>
      (label.textContent ?? '').startsWith('Coaching'),
    );
    await chooseOption(
      document.getElementById(coaching?.htmlFor ?? '') as HTMLSelectElement,
      level,
    );
    await settle();
    await clickThrough(
      queryAll<HTMLButtonElement>(view.container, 'button').find((button) =>
        (button.textContent ?? '').startsWith('Ride '),
      ),
    );
    for (let frame = 0; frame < FRAMES; frame += 1) await oneFrame(view, frame);
    await settle();
    // Through a function: the mock writes `seen.session` where the compiler cannot see it.
    const line = (): GroupRideSession | undefined => seen.session;
    const run = {
      distance: seen.odometer(),
      given: [...seen.given],
      level: line()?.cues.level,
      cued: [...seen.cued],
    };
    view.unmount();
    if (mounted === view) mounted = undefined;
    await settle();
    return { ...run, written: [...written] };
  } finally {
    seeded.mockRestore();
  }
}

/** Each level's ride, ridden once by the first case that asks for it (#1688). */
const levelRuns = new Map<CueLevel | 'replayed', Promise<LevelRun | Run>>();
function riddenAt(level: CueLevel): Promise<LevelRun> {
  let run = levelRuns.get(level) as Promise<LevelRun> | undefined;
  if (run === undefined) {
    run = rideLevel(level);
    levelRuns.set(level, run);
    run.catch(() => levelRuns.delete(level));
  }
  return run;
}

describe('a coaching level reaches no trainer write — #3422, ADR 0101 D-6.1', () => {
  it.each(['learn', 'remind', 'quiet'] as const)(
    'rides the group at %s, chosen on the picker',
    async (level) => {
      const run = await riddenAt(level);
      expect(run.level).toBe(level);
      expect(run.given.length).toBeGreaterThan(FRAMES / 2);
      for (const kind of run.cued) expect(CUE_LEVEL_KINDS[level], kind).toContain(kind);
    },
  );

  it('sends the same writes, write for write, at every level, as the learn ride at the same draft factors without the group', async () => {
    const learn = await riddenAt('learn');
    const remind = await riddenAt('remind');
    const quiet = await riddenAt('quiet');
    // The level chose the cues and nothing else: the same line, the same shelter, the same road sent.
    expect(remind.given).toStrictEqual(learn.given);
    expect(quiet.given).toStrictEqual(learn.given);
    expect(remind.written).toStrictEqual(learn.written);
    expect(quiet.written).toStrictEqual(learn.written);
    expect(learn.written.filter((write) => write.kind === 'simulation').length).toBeGreaterThan(15);
    // And the learn ride's writes are a groupless ride's at those factors, the release included.
    let replayed = levelRuns.get('replayed');
    if (replayed === undefined) {
      replayed = rideWith(false, learn.given);
      levelRuns.set('replayed', replayed);
    }
    const alone = await replayed;
    expect(alone.given).toStrictEqual([]);
    expect(alone.written).toStrictEqual(learn.written);
    expect(learn.written.at(-1)).toStrictEqual({ kind: 'release' });
  });
});

/** What the pressed ride did, beside what it wrote. */
interface PressedRun extends Run {
  /** The power the rider held on each frame, in order. */
  readonly powers: readonly number[];
  /** Every `phase/role` the line was in as pull off was pressed. */
  readonly pressedIn: ReadonlySet<string>;
  /** Every `phase/role` the line was in as sit-in was toggled. */
  readonly toggledIn: ReadonlySet<string>;
  /** Every pull length the session held after a press of *Longer pull* or *Shorter pull* (#3631). */
  readonly pullLengths: ReadonlySet<number>;
  /** Every `phase/role` the line passed through. */
  readonly states: ReadonlySet<string>;
  /** How many times the rider went from the front to drifting back. */
  readonly pullOffs: number;
  /** How many frames the rider spent on the front of a steady line before the first of those. */
  readonly framesOnFront: number;
  /**
   * How many kept factors this file handed a groupless ride: kept with the
   * run, as the ride's last part is not the case that reads it (#3414).
   */
  readonly replayed: number;
}

/** The power that holds the wheel, open road behind it (#3633), from the line as the newest step left it. */
function holdingWatts(): number {
  const session = seen.session;
  if (session === undefined) return 150;
  const { order } = session.state.rotation;
  const seat = order.indexOf('rider');
  const wheelId = seat === 0 ? undefined : seat > 0 ? order[seat - 1] : order[order.length - 1];
  const wheel = wheelId === undefined ? undefined : session.state.bots[wheelId];
  const { distanceM, speedMps } = session.rider;
  const asked =
    wheel === undefined
      ? 180 + 400 * (session.groupSpeedMps - speedMps)
      : 110 +
        60 * (groupWheelGapM(wheel.distanceM, distanceM) - BOT_TACTIC_WHEEL_GAP_METRES) +
        250 * (wheel.speedMps - speedMps);
  return Math.max(0, Math.min(500, Math.round(asked)));
}

const hudButton = (name: string): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
    (button) => button.textContent === name,
  );

/** Frames after the first pull-off: sit-in toggled, then the rider eases, then holds a wheel again. */
const SIT_IN_FRAMES = 80;
const SIT_IN_EVERY = 20;
const EASED_FRAMES = 40;
const BACK_FRAMES = 30;
/** The most frames the rider is given to reach the front and pull off. */
const TO_THE_FRONT_MOST = 600;
/**
 * The most frames after the sit-in stretch the rider is given to be on the
 * last wheel, where easing off has the line wait for them. Since #3498 their
 * seat follows the road, so they may be in the line with bots on their wheel
 * then, and easing there is off a wheel with the line still around them.
 */
const TO_THE_BACK_MOST = 200;
/**
 * The pressed ride's frame: half a second, ten simulation steps, so its three
 * minutes are ridden in half the frames (#1688's ruling: a slow case is made
 * cheaper, never given a longer timeout).
 */
const PRESSED_FRAME_MS = 500;
/**
 * How many frames one case rides of the pressed ride and of its twin (#3414:
 * the pressed ride in one case ran to 5 s under coverage on CI; cheaper,
 * never a longer timeout). One in the first, which mounts the game, chooses
 * the group and starts the ride: under coverage that alone is about a third
 * of the whole pressed ride's time, because the chooser solves the group's
 * plan over the route at each choice.
 */
const PRESSED_FIRST_PART_FRAMES = 1;
const PRESSED_PART_FRAMES = 60;
/** How many cases ride each: enough parts for the longest ride the policy allows, and the last says it ended inside them. */
const PRESSED_PARTS =
  1 +
  Math.ceil(
    (TO_THE_FRONT_MOST +
      SIT_IN_FRAMES +
      TO_THE_BACK_MOST +
      EASED_FRAMES +
      BACK_FRAMES -
      PRESSED_FIRST_PART_FRAMES) /
      PRESSED_PART_FRAMES,
  );

/**
 * The pressed ride, or, handed one, **the same power on the same frames at
 * the same draft factors with no group**: no line, no HUD control, no press.
 *
 * Ridden a part at a time: it yields how many writes the trainer has been
 * sent after every {@link PRESSED_PART_FRAMES} frames, so each part of either
 * ride is a case of its own (#3414). @see rideWorst
 */
async function* ridePressed(replayOf?: PressedRun): AsyncGenerator<number, PressedRun> {
  seen.given = [];
  seen.replay = replayOf?.given;
  seen.replayed = 0;
  seen.session = undefined;
  powerNow = 150;
  // A twin rides with no group, even in the case its ride ended in, whose hooks have not cleared the switch it kept on the device.
  if (replayOf !== undefined) localStorage.removeItem(GROUP_RIDE_STORAGE_KEY);
  // One line every time: the seed `ride-group.ts` draws at the press.
  const seeded = vi
    .spyOn(globalThis.crypto, 'getRandomValues')
    .mockImplementation(<T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = 7;
      return array;
    });
  const written: Write[] = [];
  const view = await mount(
    <GameView
      port={port}
      renderer={() => Promise.resolve(renderer)}
      trainer={writingTrainer(written)}
      now={() => nowMs}
    />,
  );
  mounted = view;
  await settle();
  if (replayOf === undefined) {
    await clickThrough(
      queryAll<HTMLInputElement>(view.container, 'input[type="checkbox"]').find((input) =>
        (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
      ),
    );
    // Three bots, so the rider's turn on the front comes round soonest.
    const size = queryAll<HTMLLabelElement>(view.container, 'label').find((label) =>
      (label.textContent ?? '').startsWith('Riders in the group'),
    );
    await chooseOption(document.getElementById(size?.htmlFor ?? '') as HTMLSelectElement, '3');
    await settle();
  }
  await clickThrough(
    queryAll<HTMLButtonElement>(view.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    ),
  );
  const powers: number[] = [];
  const pressedIn = new Set<string>();
  const toggledIn = new Set<string>();
  const pullLengths = new Set<number>();
  const states = new Set<string>();
  let pullOffs = 0;
  let framesOnFront = 0;
  /** The frame the rider first drifted back at, or `undefined` before it. */
  let pulledOffAt: number | undefined;
  /** The frame the rider eased off at, on the last wheel after the sit-in stretch, or `undefined` before it. */
  let easedAt: number | undefined;
  let role = '';
  // Through a function: the mock writes `seen.session` where the compiler cannot see it.
  const line = (): GroupRideSession | undefined => seen.session;
  const stateNow = (): string => `${line()?.phase ?? 'none'}/${line()?.role ?? 'none'}`;
  for (let frame = 0; ; frame += 1) {
    if (replayOf === undefined) {
      const since = pulledOffAt === undefined ? -1 : frame - pulledOffAt;
      if (easedAt !== undefined && frame - easedAt >= EASED_FRAMES + BACK_FRAMES) break;
      if (pulledOffAt === undefined && frame >= TO_THE_FRONT_MOST) {
        throw new Error(`the rider never pulled off: ${stateNow()}`);
      }
      if (easedAt === undefined && since >= SIT_IN_FRAMES + TO_THE_BACK_MOST) {
        throw new Error(`the rider was never on the last wheel to ease off: ${stateNow()}`);
      }
      if (easedAt === undefined && since >= SIT_IN_FRAMES && line()?.role === 'last-wheel') {
        easedAt = frame;
      }
      // Eased right off on the last wheel after the sit-in stretch, so the line waits; a wheel held otherwise.
      powerNow = easedAt !== undefined && frame - easedAt < EASED_FRAMES ? 0 : holdingWatts();
      // Pull off, before every frame: the lane key and the HUD's button in turn.
      pressedIn.add(stateNow());
      await act(async () => {
        if (frame % 2 === 0) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', cancelable: true }));
        } else {
          hudButton(PULL_OFF_BUTTON_LABEL)?.click();
        }
        await Promise.resolve();
      });
      // Sit in, toggled through the stretch after the first pull-off and left off at its end.
      if (since >= 0 && since <= SIT_IN_FRAMES && since % SIT_IN_EVERY === 0) {
        toggledIn.add(stateNow());
        await act(async () => {
          hudButton(SIT_IN_BUTTON_LABEL)?.click();
          await Promise.resolve();
        });
        // #3631: and the pull's length, a step longer with each, then back down past where it began.
        const step = pullLengths.size < 4 ? PULL_LONGER_LABEL : PULL_SHORTER_LABEL;
        await act(async () => {
          queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button')
            .find((button) => button.getAttribute('aria-label') === step)
            ?.click();
          await Promise.resolve();
        });
        const length = line()?.riderPullSeconds;
        if (length !== undefined) pullLengths.add(length);
      }
    } else {
      if (frame >= replayOf.powers.length) break;
      powerNow = replayOf.powers[frame] as number;
    }
    powers.push(powerNow);
    await oneFrame(view, frame, PRESSED_FRAME_MS);
    states.add(stateNow());
    if (pulledOffAt === undefined && stateNow() === 'steady/on-front') framesOnFront += 1;
    const now: string = line()?.role ?? '';
    if (role === 'on-front' && now === 'drifting-back') {
      pullOffs += 1;
      pulledOffAt ??= frame;
    }
    role = now;
    const ridden = frame + 1 - PRESSED_FIRST_PART_FRAMES;
    if (ridden >= 0 && ridden % PRESSED_PART_FRAMES === 0) yield written.length;
  }
  await settle();
  const distance = seen.odometer();
  const given = [...seen.given];
  view.unmount();
  if (mounted === view) mounted = undefined;
  await settle();
  seeded.mockRestore();
  return {
    written: [...written],
    given,
    distance,
    powers,
    pressedIn,
    toggledIn,
    pullLengths,
    states,
    pullOffs,
    framesOnFront,
    replayed: seen.replayed,
  };
}

describe('a pull-off press and a sit-in choice reach no trainer write — #3307, ADR 0101 D-6.5', () => {
  let pressedBefore = 0;
  for (let part = 1; part <= PRESSED_PARTS; part += 1) {
    it(`rides part ${String(part)} of ${String(PRESSED_PARTS)} of the pressed ride, the trainer sent the road all the while`, async () => {
      const ridden = await ridePart('pressed');
      if (typeof ridden === 'number') {
        expect(ridden).toBeGreaterThan(pressedBefore);
        pressedBefore = ridden;
      }
      // The ride ends inside its parts: a longer ride is a policy that lost its way.
      if (part === PRESSED_PARTS) expect(typeof ridden).not.toBe('number');
    });
  }

  it('presses pull off and toggles sit-in through a ride: a pull ended by a press, turns sat out, a wait', async () => {
    const pressed = await wholeRide('pressed');
    const phases = (states: ReadonlySet<string>): Set<string> =>
      new Set([...states].map((state) => state.split('/')[0] as string));
    const roles = (states: ReadonlySet<string>): Set<string> =>
      new Set([...states].map((state) => state.split('/')[1] as string));
    // Pull off was pressed in every phase and role the line passed through
    // (`none` is the line at the press, forming, before its first step)…
    for (const state of pressed.states) expect([...pressed.pressedIn]).toContain(state);
    expect([...phases(pressed.pressedIn)]).toStrictEqual(
      expect.arrayContaining(['none', 'steady', 'changing', 'latching', 'waiting']),
    );
    expect([...roles(pressed.pressedIn)]).toStrictEqual(
      expect.arrayContaining([
        'last-wheel',
        'second-wheel',
        'on-front',
        'drifting-back',
        'latching',
        'sitting-in',
        'off-the-back',
      ]),
    );
    // …and it bit: the rider took the front and a press ended the pull, inside
    // a decision window of the line settling (a second and a half of frames),
    // where a rider who only fades is left there five seconds and more.
    expect(pressed.pullOffs).toBeGreaterThan(0);
    expect(pressed.framesOnFront).toBeLessThanOrEqual(6);
    // Sit-in was toggled on and off, and the line heard it.
    expect(pressed.toggledIn.size).toBeGreaterThan(1);
    expect([...roles(pressed.states)]).toContain('sitting-in');
    // #3631: the pull's length was pressed longer and shorter, and the session took each.
    expect(pressed.pullLengths.size).toBeGreaterThan(2);
    expect(Math.max(...pressed.pullLengths)).toBeGreaterThan(30);
    // The trainer was sent a road that rises and falls all the while.
    const sent = grades(pressed);
    expect(sent.length).toBeGreaterThan(30);
    expect(Math.max(...sent)).toBeGreaterThan(2);
    expect(Math.min(...sent)).toBeLessThan(-2);
  });

  let twinBefore = 0;
  for (let part = 1; part <= PRESSED_PARTS; part += 1) {
    it(`rides part ${String(part)} of ${String(PRESSED_PARTS)} of the same power on the same frames, at the same draft factors, with no group`, async () => {
      const ridden = await ridePart('pressed-twin');
      if (typeof ridden === 'number') {
        expect(ridden).toBeGreaterThan(twinBefore);
        twinBefore = ridden;
      }
      if (part === PRESSED_PARTS) expect(typeof ridden).not.toBe('number');
    });
  }

  it('sends the same writes, write for write, as the same power at the same draft factors with no group and no press', async () => {
    const pressed = await wholeRide('pressed');
    const twin = await wholeRide('pressed-twin');
    // The twin had no line to press on, was handed nothing by the game, and every kept factor by this file.
    expect(twin.states).toStrictEqual(new Set(['none/none']));
    expect(twin.given).toStrictEqual([]);
    expect(twin.replayed).toBe(pressed.given.length);
    expect(twin.powers).toStrictEqual(pressed.powers);
    expect(twin.distance).toBe(pressed.distance);
    expect(twin.written.length).toBe(pressed.written.length);
    pressed.written.forEach((write, index) => {
      expect(twin.written[index], `write ${String(index)}`).toStrictEqual(write);
    });
    expect(pressed.written.at(-1)).toStrictEqual({ kind: 'release' });
    expect(pressed.written.filter((write) => write.kind === 'release')).toHaveLength(
      twin.written.filter((write) => write.kind === 'release').length,
    );
  });
});

/** What the drop ride did, beside what it wrote (#3420). */
interface DropRun extends Run {
  /** The power the rider held on each frame, in order. */
  readonly powers: readonly number[];
  /** Every role the rider held, in the order they first held it. */
  readonly roles: readonly string[];
  /** Every phase the line was in. */
  readonly phases: ReadonlySet<string>;
  /** Every cue kind selected, in order. */
  readonly cued: readonly CueKind[];
}

/** The drop ride's frame: half a second, as the pressed ride's (#1688: cheaper, never a longer timeout). */
const DROP_FRAME_MS = 500;
/** Frames on the wheel before the rider eases off it, and after they are back on it. */
const DROP_ON_THE_WHEEL = 20;
/** The power the rider eases to, watts: well under the group's, and still pedalling. */
const DROP_EASED_WATTS = 60;
/** The most frames the drop ride is given: a stage that never ends throws, naming it. */
const DROP_FRAMES_MOST = 400;

/**
 * A drop ride (#3420), or, handed one, **the same power on the same frames at
 * the same draft factors with no group**. Chosen on the real chooser's kind
 * select. The rider holds the last wheel, eases off it until the group drops
 * them, holds the wheel again, which rides them back up to the group's last
 * wheel, and rides on it a while.
 */
async function rideDrop(replayOf?: DropRun): Promise<DropRun> {
  seen.given = [];
  seen.replay = replayOf?.given;
  seen.replayed = 0;
  seen.session = undefined;
  seen.cued = [];
  powerNow = 150;
  const seeded = vi
    .spyOn(globalThis.crypto, 'getRandomValues')
    .mockImplementation(<T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = 7;
      return array;
    });
  const written: Write[] = [];
  const view = await mount(
    <GameView
      port={port}
      renderer={() => Promise.resolve(renderer)}
      trainer={writingTrainer(written)}
      now={() => nowMs}
    />,
  );
  mounted = view;
  await settle();
  if (replayOf === undefined) {
    await clickThrough(
      queryAll<HTMLInputElement>(view.container, 'input[type="checkbox"]').find((input) =>
        (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
      ),
    );
    const kind = queryAll<HTMLLabelElement>(view.container, 'label').find(
      (label) => label.textContent === 'Kind of group ride',
    );
    await chooseOption(document.getElementById(kind?.htmlFor ?? '') as HTMLSelectElement, 'drop');
    await settle();
  }
  await clickThrough(
    queryAll<HTMLButtonElement>(view.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    ),
  );
  const powers: number[] = [];
  const roles: string[] = [];
  const phases = new Set<string>();
  const line = (): GroupRideSession | undefined => seen.session;
  let stage: 'on' | 'eased' | 'back' | 'after' = 'on';
  let since = 0;
  for (let frame = 0; ; frame += 1) {
    if (replayOf === undefined) {
      const role = line()?.role;
      if (stage === 'on' && since >= DROP_ON_THE_WHEEL) [stage, since] = ['eased', 0];
      if (stage === 'eased' && role === 'dropped') [stage, since] = ['back', 0];
      if (stage === 'back' && role !== undefined && role !== 'dropped')
        [stage, since] = ['after', 0];
      if (stage === 'after' && since >= DROP_ON_THE_WHEEL) break;
      if (frame >= DROP_FRAMES_MOST) {
        throw new Error(`the drop ride stuck ${stage}: ${role ?? 'none'}`);
      }
      // Holding the wheel rides a dropped rider back up to the last one: theirs is the last bot.
      powerNow = stage === 'eased' ? DROP_EASED_WATTS : holdingWatts();
      since += 1;
    } else {
      if (frame >= replayOf.powers.length) break;
      powerNow = replayOf.powers[frame] as number;
    }
    powers.push(powerNow);
    await oneFrame(view, frame, DROP_FRAME_MS);
    const now = line();
    if (now !== undefined) {
      if (roles.at(-1) !== now.role) roles.push(now.role);
      phases.add(now.phase);
    }
  }
  await settle();
  const distance = seen.odometer();
  const given = [...seen.given];
  const cued = [...seen.cued];
  view.unmount();
  if (mounted === view) mounted = undefined;
  await settle();
  seeded.mockRestore();
  return { written: [...written], given, distance, powers, roles, phases, cued };
}

/** The drop ride and its groupless twin, each ridden once. @see ridden */
const dropRuns = new Map<string, Promise<DropRun>>();
function dropRide(name: 'drop' | 'twin'): Promise<DropRun> {
  let run = dropRuns.get(name);
  if (run === undefined) {
    run = name === 'drop' ? rideDrop() : dropRide('drop').then(rideDrop);
    dropRuns.set(name, run);
    run.catch(() => dropRuns.delete(name));
  }
  return run;
}

describe('a drop ride, the rider dropped and re-joining, reaches no trainer write — #3420', () => {
  it('drops the rider after the warning, and has them back on the last wheel, with the line never waiting', async () => {
    const drop = await dropRide('drop');
    const dropped = drop.roles.indexOf('dropped');
    expect(drop.roles.indexOf('off-the-back')).toBeGreaterThan(-1);
    expect(dropped).toBeGreaterThan(drop.roles.indexOf('off-the-back'));
    expect(drop.roles[dropped + 1]).toBe('last-wheel');
    expect([...drop.phases]).not.toContain('waiting');
    expect([...drop.phases]).not.toContain('regrouping');
    // Said: the warning, dropped, and the re-join, in that order.
    const from = drop.cued.indexOf('drop-warning');
    expect(from).toBeGreaterThan(-1);
    expect(drop.cued.slice(from, from + 3)).toStrictEqual([
      'drop-warning',
      'dropped',
      'back-in-line',
    ]);
    // The rider was sheltered and then not: the draft took effect both ways.
    expect(Math.min(...drop.given)).toBeLessThan(0.7);
    expect(drop.given).toContain(1);
  });

  it('sends the same writes, write for write, as the same power at the same draft factors with no group', async () => {
    const drop = await dropRide('drop');
    const twin = await dropRide('twin');
    expect(twin.roles).toStrictEqual([]);
    expect(twin.given).toStrictEqual([]);
    expect(seen.replayed).toBe(drop.given.length);
    expect(twin.powers).toStrictEqual(drop.powers);
    expect(twin.distance).toBe(drop.distance);
    expect(twin.written.length).toBe(drop.written.length);
    drop.written.forEach((write, index) => {
      expect(twin.written[index], `write ${String(index)}`).toStrictEqual(write);
    });
    expect(drop.written.at(-1)).toStrictEqual({ kind: 'release' });
    expect(drop.written.filter((write) => write.kind === 'release')).toHaveLength(
      twin.written.filter((write) => write.kind === 'release').length,
    );
  });
});

/** Where the soft drop's climb starts and ends (#3421): 400 m at 6 %, after a flat start. */
const SOFT_CLIMB_FROM = 400;
const SOFT_CLIMB_TO = SOFT_CLIMB_FROM + 400;
/** The power the soft drop's rider eases to on the climb, watts: dropped, and still moving. */
const SOFT_EASED_WATTS = 100;
/** The most frames the soft drop is given: a stage that never ends throws, naming it. */
const SOFT_FRAMES_MOST = 600;

/** Where the line's front is, metres: its furthest bot, from the newest step. */
function lineFrontAt(session: GroupRideSession | undefined): number {
  return Math.max(...Object.values(session?.state.bots ?? {}).map((bot) => bot.distanceM));
}

/** The soft drop's road: flat, a climb, and flat over its top. */
const SOFT_ROUTE: RidableRoute = {
  id: 'route-soft-climb',
  name: 'Flat with a climb',
  profile: northRoute(
    SOFT_CLIMB_TO + 1_000,
    (along) => 0.06 * (Math.min(Math.max(along, SOFT_CLIMB_FROM), SOFT_CLIMB_TO) - SOFT_CLIMB_FROM),
  ),
  attempts: 0,
};

/** What the soft drop did, beside what it wrote (#3421). */
interface SoftRun extends DropRun {
  /** Every phase the line was in while the rider was on the climb. */
  readonly climbingPhases: ReadonlySet<string>;
}

/**
 * A soft drop on a climb (#3421), or, handed one, **the same power on the same
 * frames at the same draft factors with no group**. The rider holds the wheel
 * to the climb, eases on it until the group drops them and its front is over
 * the top, then holds the wheel again: the line regroups for them, and they
 * are back in it.
 */
async function rideSoft(replayOf?: SoftRun): Promise<SoftRun> {
  seen.given = [];
  seen.replay = replayOf?.given;
  seen.replayed = 0;
  seen.session = undefined;
  seen.cued = [];
  powerNow = 150;
  const seeded = vi
    .spyOn(globalThis.crypto, 'getRandomValues')
    .mockImplementation(<T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = 7;
      return array;
    });
  const written: Write[] = [];
  const view = await mount(
    <GameView
      port={{ ...port, listRoutes: () => Promise.resolve([SOFT_ROUTE]) }}
      renderer={() => Promise.resolve(renderer)}
      trainer={writingTrainer(written)}
      now={() => nowMs}
    />,
  );
  mounted = view;
  await settle();
  if (replayOf === undefined) {
    await clickThrough(
      queryAll<HTMLInputElement>(view.container, 'input[type="checkbox"]').find((input) =>
        (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
      ),
    );
    const kind = queryAll<HTMLLabelElement>(view.container, 'label').find(
      (label) => label.textContent === 'Kind of group ride',
    );
    await chooseOption(
      document.getElementById(kind?.htmlFor ?? '') as HTMLSelectElement,
      'soft-drop',
    );
    await settle();
  }
  await clickThrough(
    queryAll<HTMLButtonElement>(view.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    ),
  );
  const powers: number[] = [];
  const roles: string[] = [];
  const phases = new Set<string>();
  const climbingPhases = new Set<string>();
  const line = (): GroupRideSession | undefined => seen.session;
  let stage: 'to-the-climb' | 'eased' | 'back' | 'after' = 'to-the-climb';
  let since = 0;
  for (let frame = 0; ; frame += 1) {
    if (replayOf === undefined) {
      const role = line()?.role;
      if (stage === 'to-the-climb' && seen.odometer() >= SOFT_CLIMB_FROM + 20) {
        [stage, since] = ['eased', 0];
      }
      if (stage === 'eased' && role === 'dropped' && lineFrontAt(line()) > SOFT_CLIMB_TO + 20) {
        [stage, since] = ['back', 0];
      }
      if (stage === 'back' && role !== undefined && role !== 'dropped' && role !== 'gapped') {
        [stage, since] = ['after', 0];
      }
      if (stage === 'after' && since >= DROP_ON_THE_WHEEL) break;
      if (frame >= SOFT_FRAMES_MOST) {
        throw new Error(`the soft drop stuck ${stage}: ${role ?? 'none'}, ${roles.join(' ')}`);
      }
      powerNow = stage === 'eased' ? SOFT_EASED_WATTS : holdingWatts();
      since += 1;
    } else {
      if (frame >= replayOf.powers.length) break;
      powerNow = replayOf.powers[frame] as number;
    }
    powers.push(powerNow);
    await oneFrame(view, frame, DROP_FRAME_MS);
    const now = line();
    if (now !== undefined) {
      if (roles.at(-1) !== now.role) roles.push(now.role);
      phases.add(now.phase);
      const odometer = seen.odometer();
      if (odometer >= SOFT_CLIMB_FROM && odometer < SOFT_CLIMB_TO) climbingPhases.add(now.phase);
    }
  }
  await settle();
  const distance = seen.odometer();
  const given = [...seen.given];
  const cued = [...seen.cued];
  view.unmount();
  if (mounted === view) mounted = undefined;
  await settle();
  seeded.mockRestore();
  return { written: [...written], given, distance, powers, roles, phases, cued, climbingPhases };
}

/** The soft drop and its groupless twin, each ridden once. @see ridden */
const softRuns = new Map<string, Promise<SoftRun>>();
function softRide(name: 'soft' | 'twin'): Promise<SoftRun> {
  let run = softRuns.get(name);
  if (run === undefined) {
    run = name === 'soft' ? rideSoft() : softRide('soft').then(rideSoft);
    softRuns.set(name, run);
    run.catch(() => softRuns.delete(name));
  }
  return run;
}

describe('a soft drop on a climb, the rider dropped and regrouped for, reaches no trainer write — #3421', () => {
  it('drops the rider on the climb with no wait there, regroups over its top, and has them back in the line', async () => {
    const soft = await softRide('soft');
    expect(soft.roles).toContain('dropped');
    expect([...soft.climbingPhases]).not.toContain('waiting');
    expect([...soft.phases]).toContain('regrouping');
    const dropped = soft.roles.indexOf('dropped');
    expect(soft.roles.slice(dropped + 1).some((role) => role === 'last-wheel')).toBe(true);
    const from = soft.cued.indexOf('drop-warning');
    expect(from).toBeGreaterThan(-1);
    expect(soft.cued.slice(from)).toStrictEqual(
      expect.arrayContaining(['drop-warning', 'dropped', 'regroup']),
    );
    // The trainer was sent the climb.
    expect(Math.max(...grades(soft))).toBeGreaterThan(5);
    expect(Math.min(...soft.given)).toBeLessThan(0.7);
  });

  it('sends the same writes, write for write, as the same power at the same draft factors with no group', async () => {
    const soft = await softRide('soft');
    const twin = await softRide('twin');
    expect(twin.roles).toStrictEqual([]);
    expect(twin.given).toStrictEqual([]);
    expect(seen.replayed).toBe(soft.given.length);
    expect(twin.powers).toStrictEqual(soft.powers);
    expect(twin.distance).toBe(soft.distance);
    expect(twin.written.length).toBe(soft.written.length);
    soft.written.forEach((write, index) => {
      expect(twin.written[index], `write ${String(index)}`).toStrictEqual(write);
    });
    expect(soft.written.at(-1)).toStrictEqual({ kind: 'release' });
    expect(soft.written.filter((write) => write.kind === 'release')).toHaveLength(
      twin.written.filter((write) => write.kind === 'release').length,
    );
  });
});

/**
 * Where the worst case's rise starts, metres: 600 m at 2.5 %, short of a climb, for the rider
 * to stop on. 500 m until #3633: the line at its real length takes longer to come past the
 * rider, who stopped inside the 300 m before the climb, where no correction is said.
 */
const RISE_FROM = 2_200;
const RISE_TO = RISE_FROM + 600;
const RISE_GRADE = 0.025;
/**
 * Where its climb starts and ends: 220 m at 6 %. 260 m after the rise since #3633 (60 m
 * before), so the climb starts where it did on the road's 300 m roll and its crest still
 * reads as one.
 */
const CLIMB_FROM = RISE_TO + 260;
const CLIMB_TO = CLIMB_FROM + 220;
const CLIMB_GRADE = 0.06;
/** How far up the rise the rider, on the front since their second turn came, presses pull off. */
const PULL_OFF_ON_THE_RISE = 50;
/** How far behind the line's last wheel the rider ends its wait: inside the latching band, only just. */
const WAIT_ENDED_METRES = 4.5;
/** How far behind the bot that pulled off the rider holds, front wheel to front wheel: overlapping it. */
const HOLD_PLACE_BEHIND_METRES = 1;
/**
 * How far before the crest the rider lets the line go, and how much open road behind its front
 * they ride then: 17 m, about 12 m behind its last wheel, gapped and short of the 15 m the line
 * waits at, so it regroups over the crest rather than waiting on the climb. 22 m until #3633,
 * when the line was shorter on the road.
 */
const GAPPED_BEFORE_CREST = 60;
const CREST_BEHIND_METRES = 17;

/** The worst case's road: half a metre up and down every 300 m, so the grade keeps changing; a rise; a climb. */
const WORST_ROUTE: RidableRoute = {
  id: 'route-worst',
  name: 'Rolling with a climb',
  profile: northRoute(
    CLIMB_TO + 500,
    (along) =>
      0.5 * Math.sin((along / 300) * Math.PI * 2) +
      RISE_GRADE * (Math.min(Math.max(along, RISE_FROM), RISE_TO) - RISE_FROM) +
      CLIMB_GRADE * (Math.min(Math.max(along, CLIMB_FROM), CLIMB_TO) - CLIMB_FROM),
  ),
  attempts: 0,
};

/** A threshold the rider's pull is well over, so `shorter-pull` is due after it. */
const WORST_THRESHOLD = watts(100);

const worstPort: GamePort = {
  ...port,
  listRoutes: () => Promise.resolve([WORST_ROUTE]),
  ownThresholdPower: () => Promise.resolve(WORST_THRESHOLD),
};

/** The worst case's frame: one second, twenty simulation steps (#1688: cheaper, never a longer timeout). */
const WORST_FRAME_MS = 1_000;
/** How many frames one case rides of it: fewer in the first, which mounts the game and starts the ride. */
const WORST_FIRST_PART_FRAMES = 20;
const WORST_PART_FRAMES = 60;
/** How many cases ride it: enough parts for the ride, and the last says it ended inside them. */
const WORST_PARTS = 10;
/** The most frames the worst case is given: a stage that never ends throws, naming it. */
const WORST_FRAMES_MOST = WORST_FIRST_PART_FRAMES + WORST_PART_FRAMES * (WORST_PARTS - 1);
/** The frames ridden on a wheel once everything has happened, before the ride is left. */
const AFTER_FRAMES = 10;

/** The stages of the worst case, in order. */
type WorstStage =
  | 'to-the-front'
  | 'surge'
  | 'pull'
  | 'back-in-line'
  | 'sit-in'
  | 'close-gap'
  | 'past-front'
  | 'rejoin'
  | 'to-the-front-again'
  | 'second-pull'
  | 'alongside'
  | 'reading-lost'
  | 'eased'
  | 'back-on'
  | 'to-the-climb'
  | 'gapped-at-the-crest'
  | 'off-the-back'
  | 'regrouped'
  | 'after';

/**
 * The power that rides `gapMetres` behind the wheel the line gives the rider, from the newest
 * step: open road between the wheels (#3633), as the rules read every gap.
 */
function wheelWatts(session: GroupRideSession, gapMetres: number): number {
  const { order } = session.state.rotation;
  const seat = order.indexOf('rider');
  const wheelId = seat === 0 ? undefined : seat > 0 ? order[seat - 1] : order[order.length - 1];
  const wheel = wheelId === undefined ? undefined : session.state.bots[wheelId];
  const { distanceM, speedMps } = session.rider;
  const asked =
    wheel === undefined
      ? 180 + 400 * (session.groupSpeedMps - speedMps)
      : 110 +
        60 * (groupWheelGapM(wheel.distanceM, distanceM) - gapMetres) +
        250 * (wheel.speedMps - speedMps);
  return Math.max(0, Math.min(500, Math.round(asked)));
}

/**
 * Whether the bot aside is between the rider and the wheel ahead of them, front wheel to front
 * wheel, from the newest step: where `hold-place` reads it, the rider on a wheel.
 */
function pulledOffBeside(session: GroupRideSession): boolean {
  const { aside, order } = session.state.rotation;
  const seat = order.indexOf('rider');
  const bot = aside === null ? undefined : session.state.bots[aside];
  const wheel = seat > 0 ? session.state.bots[order[seat - 1] ?? ''] : undefined;
  return (
    bot !== undefined &&
    wheel !== undefined &&
    bot.distanceM > session.rider.distanceM &&
    bot.distanceM <= wheel.distanceM
  );
}

/**
 * The power that rides `behindMetres` behind the front wheel of the bot aside, odometer to
 * odometer, from the newest step; the group's speed with nobody aside.
 */
function asideWatts(session: GroupRideSession, behindMetres: number): number {
  const { aside } = session.state.rotation;
  const bot = aside === null ? undefined : session.state.bots[aside];
  if (bot === undefined) return pullWatts(session, 0);
  const { distanceM, speedMps } = session.rider;
  const asked =
    110 + 60 * (bot.distanceM - distanceM - behindMetres) + 250 * (bot.speedMps - speedMps);
  return Math.max(0, Math.min(500, Math.round(asked)));
}

/** The power that rides the group's speed and `overMps` more on the front, from the newest step. */
function pullWatts(session: GroupRideSession, overMps: number): number {
  const asked = 260 + 700 * (session.groupSpeedMps + overMps - session.rider.speedMps);
  return Math.max(0, Math.min(500, Math.round(asked)));
}

/** Where the line's front is, metres: a bot's odometer, or the rider's on the front. */
function frontAt(session: GroupRideSession): number {
  const frontId = session.state.rotation.order[0];
  return frontId === 'rider'
    ? session.rider.distanceM
    : (session.state.bots[frontId ?? '']?.distanceM ?? Number.NaN);
}

/** The power that rides `behindMetres` of open road behind the line's front (#3633), from the newest step. */
function frontWatts(session: GroupRideSession, behindMetres: number): number {
  const frontId = session.state.rotation.order[0];
  const front = frontId === undefined ? undefined : session.state.bots[frontId];
  const { distanceM, speedMps } = session.rider;
  if (front === undefined) return wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES);
  const asked =
    110 +
    60 * (groupWheelGapM(front.distanceM, distanceM) - behindMetres) +
    250 * (front.speedMps - speedMps);
  return Math.max(0, Math.min(500, Math.round(asked)));
}

/** Roles in which the rider is on a wheel of the line. */
const ON_A_WHEEL: ReadonlySet<string> = new Set([
  'second-wheel',
  'in-line',
  'last-wheel',
  'sitting-in',
]);

/** What the worst case did, beside what it wrote. */
interface WorstRun extends Run {
  readonly powers: readonly number[];
  /** Whether the power reading was live on each frame. */
  readonly lives: readonly boolean[];
  /** How many kept factors this file handed a groupless ride. */
  readonly replayed: number;
  /** Every cue kind the selector chose, in order. */
  readonly cued: readonly CueKind[];
  /** Every group ride sound the audio port was asked to play, in order (#3306). */
  readonly sounded: readonly string[];
  /** Every phase and every role the line passed through. */
  readonly phases: ReadonlySet<string>;
  readonly roles: ReadonlySet<string>;
  /** The stages, each with the frame it began on. */
  readonly stages: readonly { readonly stage: WorstStage; readonly frame: number }[];
  /** Whether a sweep bot dropped back to the rider. */
  readonly swept: boolean;
  /** The group's slowest while it waited, m/s. */
  readonly slowestWaiting: number;
  /** What the rider pressed and chose, as the group kept it. */
  readonly presses: readonly string[];
  /** How many frames drew a cue on the HUD's cue line. */
  readonly cueLineFrames: number;
}

/**
 * **The worst case** (#3308): one ride in which every cue kind is selected,
 * the rider takes a pull, presses pull off, sits in, is gapped, falls off the
 * back, the sweep drops back, the group waits to a stop and regroups over a
 * climb; or, handed one, **the same power and reading on the same frames at
 * the same draft factors with no group**.
 *
 * Ridden a part at a time: it yields how many writes the trainer has been
 * sent after every {@link WORST_PART_FRAMES} frames, so each part is a case of
 * its own (#1688: a slow case is made cheaper, never given a longer timeout).
 *
 * Each frame's power is chosen from the group's session as the newest step
 * left it, read and never called, by the stage the ride is in; a stage that
 * never ends throws, naming it, at {@link WORST_FRAMES_MOST}.
 */
async function* rideWorst(replayOf?: WorstRun): AsyncGenerator<number, WorstRun> {
  seen.given = [];
  seen.replay = replayOf?.given;
  seen.replayed = 0;
  seen.session = undefined;
  seen.cued = [];
  powerNow = 150;
  // A twin rides with no group, even in the case its ride ended in, whose hooks have not cleared the switch it kept on the device.
  if (replayOf !== undefined) localStorage.removeItem(GROUP_RIDE_STORAGE_KEY);
  // Announcements on, so every cue is said in the live region as well as drawn.
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({
      enabled: true,
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      intervalLeadSeconds: 'never',
      climbLeadMetres: 'never',
    }),
  );
  // And the sounds on, at the platform's audio as a recording double (#3306),
  // for the twin as well: the same device, the same settings, no group.
  localStorage.setItem(
    CUES_STORAGE_KEY,
    JSON.stringify({ enabled: true, volume: 0.5, muted: false }),
  );
  const sounds = recordingOutput();
  const seeded = vi
    .spyOn(globalThis.crypto, 'getRandomValues')
    .mockImplementation(<T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = 7;
      return array;
    });
  const written: Write[] = [];
  const view = await mount(
    <GameView
      port={worstPort}
      renderer={() => Promise.resolve(renderer)}
      trainer={writingTrainer(written)}
      sounds={sounds}
      now={() => nowMs}
    />,
  );
  mounted = view;
  await settle();
  if (replayOf === undefined) {
    await clickThrough(
      queryAll<HTMLInputElement>(view.container, 'input[type="checkbox"]').find((input) =>
        (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
      ),
    );
    const size = queryAll<HTMLLabelElement>(view.container, 'label').find((label) =>
      (label.textContent ?? '').startsWith('Riders in the group'),
    );
    await chooseOption(document.getElementById(size?.htmlFor ?? '') as HTMLSelectElement, '3');
    await settle();
  }
  await clickThrough(
    queryAll<HTMLButtonElement>(view.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    ),
  );
  const powers: number[] = [];
  const lives: boolean[] = [];
  const phases = new Set<string>();
  const roles = new Set<string>();
  const stages: { stage: WorstStage; frame: number }[] = [];
  let swept = false;
  let slowestWaiting = Number.POSITIVE_INFINITY;
  let cueLineFrames = 0;
  let stage = 'to-the-front' as WorstStage;
  let since = 0;
  const line = (): GroupRideSession | undefined => seen.session;
  const cued = (kind: CueKind): boolean => seen.cued.includes(kind);
  const press = async (pressing: () => void): Promise<void> => {
    await act(async () => {
      pressing();
      await Promise.resolve();
    });
  };
  const pullOff = (): Promise<void> =>
    press(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', cancelable: true })));
  const next = (to: WorstStage, frame: number): void => {
    stage = to;
    since = 0;
    stages.push({ stage: to, frame });
  };
  stages.push({ stage, frame: 0 });
  for (let frame = 0; ; frame += 1) {
    if (replayOf === undefined) {
      if (frame >= WORST_FRAMES_MOST) {
        throw new Error(
          `the worst case stuck in ${stage}: ${line()?.phase ?? 'none'}/${line()?.role ?? 'none'}, cued ${seen.cued.join(' ')}`,
        );
      }
      const session = line();
      const role = session?.role ?? 'none';
      const phase = session?.phase ?? 'none';
      since += 1;
      if (session === undefined) {
        powerNow = 150;
      } else {
        switch (stage) {
          case 'to-the-front':
            // #3633: a bot pulling off passes a seat of the line at its real length in about
            // 2.4 s, under the 3 s `hold-place` waits; the rider drops back with it until told.
            powerNow =
              !cued('hold-place') && pulledOffBeside(session)
                ? asideWatts(session, HOLD_PLACE_BEHIND_METRES)
                : wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES);
            if (role === 'on-front') next('surge', frame);
            break;
          case 'surge':
            powerNow = pullWatts(session, 1.2);
            if (cued('surging')) next('pull', frame);
            break;
          case 'pull':
            powerNow = pullWatts(session, 0);
            if (cued('pull-off')) {
              await pullOff();
              next('back-in-line', frame);
            }
            break;
          case 'back-in-line':
            powerNow = wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES);
            if (ON_A_WHEEL.has(role)) {
              await press(() => hudButton(SIT_IN_BUTTON_LABEL)?.click());
              next('sit-in', frame);
            }
            break;
          case 'sit-in':
            powerNow = wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES);
            if (cued('shorter-pull') && role === 'sitting-in') {
              await press(() => hudButton(SIT_IN_BUTTON_LABEL)?.click());
              next('close-gap', frame);
            }
            break;
          case 'close-gap':
            powerNow = wheelWatts(session, 3.5);
            if (cued('close-gap') && since > 4) next('past-front', frame);
            break;
          case 'past-front':
            powerNow = frontWatts(session, -8);
            if (cued('past-front')) next('rejoin', frame);
            break;
          case 'rejoin':
            powerNow = wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES);
            if (ON_A_WHEEL.has(role) && since > 5) next('to-the-front-again', frame);
            break;
          case 'to-the-front-again':
            powerNow = wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES);
            if (role === 'on-front') next('second-pull', frame);
            break;
          case 'second-pull':
            // On the front, past the pull's end, until the rise; and until the bot who had
            // the front before them has its wheel back (#3633: at its real length the line
            // takes longer to come past it), so the press is taken.
            powerNow = pullWatts(session, 0);
            if (
              session.rider.distanceM >= RISE_FROM + PULL_OFF_ON_THE_RISE &&
              session.state.rotation.aside === null
            ) {
              await pullOff();
              next('alongside', frame);
            }
            break;
          case 'alongside': {
            // Aside, drifting back beside the line half a metre a second under its speed, the
            // reading is lost level with its second-last wheel. Until #3633 it was lost a frame
            // after the press, the line then being 1.3 m long: at its real length that left
            // the rider stopped on its last wheel, inside the 5 m `eased-too-much` is said past.
            const { order } = session.state.rotation;
            const level = session.state.bots[order[order.length - 2] ?? '']?.distanceM;
            powerNow = pullWatts(session, -0.5);
            if (level === undefined || session.rider.distanceM <= level) {
              powerNow = 0;
              liveNow = false;
              next('reading-lost', frame);
            }
            break;
          }
          case 'reading-lost':
            powerNow = 0;
            if (session.rider.speedMps <= 0.05 && session.groupSpeedMps <= 0.05) {
              liveNow = true;
              next('eased', frame);
            }
            break;
          case 'eased':
            // Back up to the waiting line to end its wait, then let it go at an easy 150 W.
            // Not at none since #3633: from a stop, the line at its real length is past the
            // 15 m it waits at before the 2 s `eased-too-much` takes has run.
            powerNow = phase === 'waiting' ? wheelWatts(session, WAIT_ENDED_METRES) : 150;
            if (cued('eased-too-much')) next('back-on', frame);
            break;
          case 'back-on':
            // Let go until the line waits and says so, then chased at full power to a wheel:
            // the line does not ease for a gapped rider. #3633: the line at its real length
            // begins its wait with the rider inside the 15 m, a soft wait, which is silent
            // (#3593), until they are past it.
            powerNow = !cued('regroup')
              ? 0
              : ON_A_WHEEL.has(role)
                ? wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES)
                : 500;
            if (cued('regroup') && ON_A_WHEEL.has(role) && since > 3) next('to-the-climb', frame);
            break;
          case 'to-the-climb': {
            powerNow = wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES);
            if (frontAt(session) >= CLIMB_TO - GAPPED_BEFORE_CREST) {
              next('gapped-at-the-crest', frame);
            }
            break;
          }
          case 'gapped-at-the-crest':
            powerNow = frontWatts(session, CREST_BEHIND_METRES);
            if (phase === 'regrouping') next('off-the-back', frame);
            break;
          case 'off-the-back':
            powerNow = 0;
            if (role === 'off-the-back') next('regrouped', frame);
            break;
          case 'regrouped':
            powerNow = ON_A_WHEEL.has(role)
              ? wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES)
              : 400;
            if (ON_A_WHEEL.has(role) && phase !== 'regrouping') next('after', frame);
            break;
          case 'after':
            powerNow = wheelWatts(session, BOT_TACTIC_WHEEL_GAP_METRES);
            break;
        }
      }
      if (stage === 'after' && since > AFTER_FRAMES) break;
    } else {
      if (frame >= replayOf.powers.length) break;
      powerNow = replayOf.powers[frame] as number;
      liveNow = replayOf.lives[frame] as boolean;
    }
    powers.push(powerNow);
    lives.push(liveNow);
    await oneFrame(view, frame, WORST_FRAME_MS);
    const ridden = frame + 1 - WORST_FIRST_PART_FRAMES;
    if (ridden >= 0 && ridden % WORST_PART_FRAMES === 0) yield written.length;
    const session = line();
    if (session !== undefined) {
      phases.add(session.phase);
      roles.add(session.role);
      swept ||= session.state.noDrop.sweep !== null;
      if (session.phase === 'waiting') {
        slowestWaiting = Math.min(slowestWaiting, session.groupSpeedMps);
      }
    }
    if (queryAll(view.container, '.oyl-hud__pacer-say').length > 0) cueLineFrames += 1;
  }
  await settle();
  const distance = seen.odometer();
  const given = [...seen.given];
  const presses = (line()?.presses ?? []).map((each) => each.press);
  view.unmount();
  if (mounted === view) mounted = undefined;
  await settle();
  seeded.mockRestore();
  return {
    written: [...written],
    given,
    distance,
    powers,
    lives,
    replayed: seen.replayed,
    cued: [...seen.cued],
    sounded: sounds.calls.flatMap((call) =>
      call.kind === 'playCue' && call.cue.startsWith('group-') ? [call.cue] : [],
    ),
    phases,
    roles,
    stages,
    swept,
    slowestWaiting,
    presses,
    cueLineFrames,
  };
}

/**
 * The ride that is part of the way through, if any. While it is, the file's
 * hooks leave the screen, the clock, the stubs and the device's storage
 * alone, so the next case rides on from the frame this one stopped at.
 */
let partRide: { readonly name: PartRideName; readonly ride: PartRideOf<PartRideName> } | undefined;

/** The rides ridden a part at a time, each with what it is when it is over. */
interface PartRuns {
  /** The pressed ride and its groupless twin (#3307, #3414). */
  readonly pressed: PressedRun;
  readonly 'pressed-twin': PressedRun;
  /** The worst case and its twin (#3308). */
  readonly worst: WorstRun;
  readonly twin: WorstRun;
}
type PartRideName = keyof PartRuns;
type PartRideOf<Name extends PartRideName> = AsyncGenerator<number, PartRuns[Name]>;
const partsDone = new Map<PartRideName, PartRuns[PartRideName]>();

/** Start `name`: a twin once the ride it is the twin of has been ridden. */
async function startPartRide(name: PartRideName): Promise<PartRideOf<PartRideName>> {
  switch (name) {
    case 'pressed':
      return ridePressed();
    case 'pressed-twin':
      return ridePressed(await wholeRide('pressed'));
    case 'worst':
      return rideWorst();
    case 'twin':
      return rideWorst(await wholeRide('worst'));
  }
}

/**
 * Ride the next part of `name`, after riding to its end any other ride that
 * is part of the way through. Resolves to the writes so far, or the run once
 * it is over.
 */
async function ridePart<Name extends PartRideName>(name: Name): Promise<number | PartRuns[Name]> {
  // Each name is only ever kept with its own run, below.
  const done = partsDone.get(name) as PartRuns[Name] | undefined;
  if (done !== undefined) return done;
  if (partRide !== undefined && partRide.name !== name) await wholeRide(partRide.name);
  partRide ??= { name, ride: await startPartRide(name) };
  const riding = partRide;
  try {
    const step = await riding.ride.next();
    if (step.done !== true) return step.value;
    partsDone.set(name, step.value);
    partRide = undefined;
    return step.value as PartRuns[Name];
  } catch (error) {
    // A ride a failed case left (#3576) is no longer the one part of the way
    // through, and the screen mounted is another ride's: leave both alone.
    if (partRide === riding) {
      partRide = undefined;
      mounted?.unmount();
      mounted = undefined;
    }
    throw error;
  }
}

/** The whole of `name`, riding whatever parts are left of it. */
async function wholeRide<Name extends PartRideName>(name: Name): Promise<PartRuns[Name]> {
  for (;;) {
    const part = await ridePart(name);
    if (typeof part !== 'number') return part;
  }
}

describe('the worst case reaches no trainer write in simulation mode — #3308, ADR 0101 D-6.1 to D-6.6', () => {
  let writesBefore = 0;
  for (let part = 1; part <= WORST_PARTS; part += 1) {
    it(`rides part ${String(part)} of ${String(WORST_PARTS)} with the group, the trainer sent the road all the while`, async () => {
      const ridden = await ridePart('worst');
      if (typeof ridden === 'number') {
        expect(ridden).toBeGreaterThan(writesBefore);
        writesBefore = ridden;
      }
      // The ride ends inside its parts: a longer ride is a policy that lost its way.
      if (part === WORST_PARTS) expect(typeof ridden).not.toBe('number');
    });
  }

  it('selects every cue kind, events and corrections, and draws them on the cue line', async () => {
    const worst = await wholeRide('worst');
    // Every kind a no-drop ride can select but the fade (#3422), which needs
    // three clean rotations this ride never rides: the coaching levels' own
    // case below holds a level to its writes. A drop ride's two (#3420) are
    // the drop case's. And the next rider coming through (#3499), which needs
    // a rider who overstays 55 s on the front, and this one presses or fades.
    // It writes nothing: a cue is a kind for the HUD and the announcer, as
    // `pull-off` is (`@onyourleft/domain` §`cues.ts`).
    // Nor the two that tell a rider on a wheel where to be (#3622): the seat follows the
    // road within a window, so they need a line that waits for a rider who then rides
    // through it, or a rider who drops behind the wheel on theirs. They write nothing
    // either, and `hud/group-ride-hud.test.tsx` rides both through the session.
    // Nor `line-up` (#3655), said only in a line of six or more: this ride's line is
    // smaller. `hud/group-ride-hud.test.tsx` rides it behind five bots.
    const noDropKinds = CUE_KINDS.filter(
      (kind) =>
        kind !== 'coaching-fades' &&
        kind !== 'coming-through' &&
        kind !== 'move-up' &&
        kind !== 'drop-back' &&
        kind !== 'line-up' &&
        !(CUE_DROP_KINDS as CueKind[]).includes(kind),
    );
    expect(new Set(worst.cued)).toStrictEqual(new Set(noDropKinds));
    expect(worst.cueLineFrames).toBeGreaterThan(noDropKinds.length);
  });

  it('plays the sound of every cue kind it selects, and the twin plays none (#3306)', async () => {
    const worst = await wholeRide('worst');
    const twin = await wholeRide('twin');
    const expected = new Set(worst.cued.map((kind) => GROUP_RIDE_CUE_SOUND[kind]));
    // Each sound reached the audio port: the ride's cues were not only drawn and said.
    expect(new Set(worst.sounded)).toStrictEqual(expected);
    expect(expected.size).toBeGreaterThan(5);
    // The same ride, ridden alone with the same device settings, is silent.
    expect(twin.sounded).toStrictEqual([]);
  });

  it('takes a pull, presses pull off, sits in, is gapped, falls off the back, is swept, waits to a stop and regroups over a climb', async () => {
    const worst = await wholeRide('worst');
    expect([...worst.roles]).toStrictEqual(
      expect.arrayContaining([
        'on-front',
        'drifting-back',
        'latching',
        'sitting-in',
        'gapped',
        'off-the-back',
        'off-the-front',
      ]),
    );
    expect([...worst.phases]).toStrictEqual(
      expect.arrayContaining(['steady', 'changing', 'latching', 'waiting', 'regrouping']),
    );
    expect(worst.presses).toStrictEqual(expect.arrayContaining(['pull-off', 'sit-in', 'sit-out']));
    expect(worst.swept).toBe(true);
    // The line waited for a rider who had stopped, to a stop of its own.
    expect(worst.slowestWaiting).toBeLessThanOrEqual(0.05);
    expect(worst.lives).toContain(false);
    // It regrouped as its front came over the climb, with the rider gapped behind.
    const at = (stage: WorstStage): number =>
      worst.stages.find((each) => each.stage === stage)?.frame ?? Number.NaN;
    expect(at('off-the-back')).toBeGreaterThan(at('gapped-at-the-crest'));
    // And the trainer was sent the rise and the climb, grade by grade.
    const sent = grades(worst);
    expect(Math.max(...sent)).toBeGreaterThan(5);
    expect(sent.some((grade) => grade > 1.5 && grade < 3.5)).toBe(true);
    // The rider was sheltered, so nothing below holds because the group never took effect.
    expect(Math.min(...worst.given)).toBeLessThan(0.7);
  });

  let twinBefore = 0;
  for (let part = 1; part <= WORST_PARTS; part += 1) {
    it(`rides part ${String(part)} of ${String(WORST_PARTS)} of the same power and reading, at the same draft factors, with no group`, async () => {
      const ridden = await ridePart('twin');
      if (typeof ridden === 'number') {
        expect(ridden).toBeGreaterThan(twinBefore);
        twinBefore = ridden;
      }
      if (part === WORST_PARTS) expect(typeof ridden).not.toBe('number');
    });
  }

  it('sends the same writes, write for write and in order, as the twin, the release included', async () => {
    const worst = await wholeRide('worst');
    const twin = await wholeRide('twin');
    // The twin had no line, was handed nothing by the game, and every kept factor by this file.
    expect(twin.phases).toStrictEqual(new Set());
    expect(twin.given).toStrictEqual([]);
    expect(twin.replayed).toBe(worst.given.length);
    expect(twin.powers).toStrictEqual(worst.powers);
    expect(twin.lives).toStrictEqual(worst.lives);
    expect(twin.distance).toBe(worst.distance);
    expect(twin.written.length).toBe(worst.written.length);
    worst.written.forEach((write, index) => {
      expect(twin.written[index], `write ${String(index)}`).toStrictEqual(write);
    });
    // Leaving the group ride let the trainer go exactly as leaving the twin did.
    expect(worst.written.at(-1)).toStrictEqual({ kind: 'release' });
    expect(worst.written.filter((write) => write.kind === 'release')).toHaveLength(
      twin.written.filter((write) => write.kind === 'release').length,
    );
  });
});

/** A recording nobody keeps: the ERG case ends its ride by discarding it. */
const CHECKPOINTS: RecordingCheckpointStore = {
  putRecordingSession: (record) => Promise.resolve(record.id),
  appendRecordingChunk: () => Promise.resolve(1),
  readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
  recoverRecording: () => Promise.resolve(undefined),
  deleteRecordingSession: () => Promise.resolve(true),
};

/** A workout whose ERG target changes three times inside the ride. */
const INTERVALS: WorkoutRecord = {
  id: workoutId('w3308-intervals'),
  createdBy: ATHLETE_A,
  name: 'Intervals',
  workout: {
    name: 'Intervals',
    blocks: [
      { kind: 'steady', seconds: seconds(15), target: thresholdShare(0.6) },
      { kind: 'steady', seconds: seconds(15), target: thresholdShare(1.05) },
      { kind: 'steady', seconds: seconds(15), target: thresholdShare(0.75) },
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.9) },
    ],
  },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};
const ERG_THRESHOLD = watts(250);
/** A minute of one-second frames: the workout's first three changes of target. */
const ERG_FRAMES = 60;
const SET_TARGET_POWER = 0x05;

/** One control point write, as octets, with the frame it was made on. */
interface Wire {
  readonly bytes: readonly number[];
  readonly frame: number;
}

/** What an ERG ride sent the trainer, and whether a group rode it. */
interface ErgRun {
  /** Every write while the ride was ridden, in order. */
  readonly riding: readonly Wire[];
  /** Every write from *End ride* on: the release. */
  readonly release: readonly Wire[];
  /** Every factor the ride handed the simulation. */
  readonly given: readonly number[];
  /** Whether a group's line was stepped. */
  readonly grouped: boolean;
}

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) await settle();
}

/**
 * A workout in ERG on a real ride controller over the #44 simulated FTMS
 * trainer, the game ridden from the real picker beside it, with the group
 * **forced** on for `group` (the chooser offers none beside a workout, ADR 0101
 * D-1.5), and the ride ended through the Ride screen's own *End ride*.
 */
async function rideErg(group: boolean): Promise<ErgRun> {
  seen.given = [];
  seen.session = undefined;
  seen.forceOffered = group;
  powerNow = 200;
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A' })],
  });
  const written: number[][] = [];
  const frames: number[] = [];
  const controller: RideController = createRideController({
    transport,
    store: CHECKPOINTS,
    athleteId: ATHLETE_A,
    newSessionId: () => recordingSessionId('ride-3308'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written }),
  });
  let frame = 0;
  const stamp = (): void => {
    while (frames.length < written.length) frames.push(frame);
  };
  let view: Mounted | undefined;
  try {
    await controller.pair('trainer');
    await controller.requestTrainerControl();
    await controller.start();
    expect(controller.startWorkout(INTERVALS, ERG_THRESHOLD)).toBe(true);
    view = await mount(
      <GameView
        port={port}
        renderer={() => Promise.resolve(renderer)}
        trainer={gameTrainerPortOver(controller)}
        now={() => nowMs}
      />,
    );
    mounted = view;
    await flush();
    if (group) {
      await clickThrough(
        queryAll<HTMLInputElement>(view.container, 'input[type="checkbox"]').find((input) =>
          (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
        ),
      );
    }
    await clickThrough(
      queryAll<HTMLButtonElement>(view.container, 'button').find((button) =>
        (button.textContent ?? '').startsWith('Ride '),
      ),
    );
    stamp();
    for (frame = 1; frame <= ERG_FRAMES; frame += 1) {
      owned(view, frame);
      const due = pending;
      if (due.length === 0)
        throw new Error(`the ride stopped asking for frames at ${String(frame)}`);
      pending = [];
      nowMs += 1_000;
      await act(async () => {
        bench.advance(seconds(1));
        await controller.tick(bench.now);
        for (const next of due) next(nowMs);
        await Promise.resolve();
        await Promise.resolve();
      });
      await settle();
      stamp();
    }
    const grouped = seen.session !== undefined;
    const given = [...seen.given];
    const endedAt = written.length;
    await clickThrough(
      queryAll<HTMLButtonElement>(view.container, 'button').find((button) =>
        (button.textContent ?? '').startsWith('End ride'),
      ),
    );
    await clickThrough(endRideAnswer(document, 'Discard ride'));
    await clickThrough(endRideAnswer(document, 'Discard ride'));
    controller.endWorkout();
    await flush();
    stamp();
    const wire = written.map((bytes, index) => ({ bytes, frame: frames[index] ?? Number.NaN }));
    return { riding: wire.slice(0, endedAt), release: wire.slice(endedAt), given, grouped };
  } finally {
    view?.unmount();
    if (mounted === view) mounted = undefined;
    controller.dispose();
    await flush();
    seen.forceOffered = false;
  }
}

/** Each ERG ride, ridden once by the first case that asks for it. @see ridden */
const ergRuns = new Map<boolean, Promise<ErgRun>>();
function ergRide(group: boolean): Promise<ErgRun> {
  let run = ergRuns.get(group);
  if (run === undefined) {
    run = rideErg(group);
    ergRuns.set(group, run);
    run.catch(() => ergRuns.delete(group));
  }
  return run;
}

describe('a group ride forced beside a workout reaches no ERG write — #3308, ADR 0101 D-6.3', () => {
  it('rides the workout in ERG with the group forced on: the rider is drafted, the targets change', async () => {
    const grouped = await ergRide(true);
    expect(grouped.grouped).toBe(true);
    expect(grouped.given.length).toBeGreaterThan(ERG_FRAMES / 2);
    expect(Math.min(...grouped.given)).toBeLessThan(0.7);
    const targets = grouped.riding.filter((write) => write.bytes[0] === SET_TARGET_POWER);
    expect(new Set(targets.map((write) => write.bytes.join(','))).size).toBeGreaterThan(2);
  });

  it('sends the same bytes at the same frames with and without the group, and ends with the same release', async () => {
    const grouped = await ergRide(true);
    const alone = await ergRide(false);
    expect(alone.grouped).toBe(false);
    expect(alone.given).toStrictEqual([]);
    expect(grouped.riding).toStrictEqual(alone.riding);
    expect(grouped.release.length).toBeGreaterThan(0);
    expect(grouped.release.map((write) => write.bytes)).toStrictEqual(
      alone.release.map((write) => write.bytes),
    );
  });
});
