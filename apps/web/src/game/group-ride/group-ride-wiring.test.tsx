// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **A group ride chosen on the picker is a group in the ride** — #3303, epic
 * #3296, ADR 0101. The named failure is state a control writes and nothing
 * reads: a switch, a speed and a size on *Your ride* that start an ordinary
 * ride.
 *
 * Every case drives the real `GameView` through the real picker, presses the
 * real *Ride*, and rides the real simulation on frames this file hands out.
 * What it reads back is what a consumer reads:
 *
 * - **the simulation's own draft factor** (`GameSimulation.draftFactor`, the
 *   multiplier the rider's next step is ridden at), kept by wrapping the real
 *   class and calling nothing on it;
 * - **the frame's scene input** (`sceneFrame`'s argument): the bots the pack
 *   layout drew, and the rider's own drawn place;
 * - **what the ride is handed for the recording** through the game's port:
 *   the group's fact, and the draft that marks the ride as drafted;
 * - **the picker itself** after a remount, for what the device remembers.
 *
 * `check:wiring` covers the seam between the modules
 * (`group-ride/choice.ts`, `group-ride/ride-group.ts` and the port's
 * `groupRideStepped`); it cannot see a call deleted from the tick, and these
 * cases can.
 */

import { act } from 'react';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it as vitestIt,
  vi,
} from 'vitest';

import {
  BOT_TACTIC_WHEEL_GAP_METRES,
  ROTATION_WINDOW_MS,
  watts,
  type CueKind,
} from '@onyourleft/domain';
import type { GroupRideFact } from '@onyourleft/store';

import { chooseOption, mount, queryAll, settle, typeInto, type Mounted } from '../../testing/mount';
import { RIDE_MAY_STOP_SPOKEN } from '../../ride/controller';
import { GROUP_RIDE_CUE_SOUND, GROUP_RIDE_WALKTHROUGH_SOUND, RIDE_CUE_LEVEL } from '../audio-cues';
import type { CueOutput } from '../audio-port';
import { recordingOutput, type RecordedCall } from '../audio-testing';
import { CUES_STORAGE_KEY } from '../cue-preference';
import { endRideAnswer } from '../end-ride-testing';
import { GameView, type GamePort, type RidableRoute } from '../GameView';
import { ANNOUNCEMENTS_STORAGE_KEY } from '../hud/announce-preference';
import type { PadSnapshot } from '../gamepad-port';
import { GROUP_RIDE_PAUSED_TEXT } from '../hud/group-ride-hud';
import {
  PULL_OFF_AHEAD_SENTENCE,
  PULL_OFF_BUTTON_LABEL,
  PULL_LONGER_LABEL,
  PULL_SHORTER_LABEL,
  SIT_IN_BUTTON_LABEL,
} from '../hud/GroupRideControls';
import { LANE_OFFSETS_METRES } from '../lanes';
import { CAMERA_ABOVE_METRES, CAMERA_BEHIND_METRES, cameraRig, GROUP_RIDE_CAMERA } from '../camera';
import type { GameRenderer, SceneFrame } from '../port';
import { DEFAULT_LAP_RACE_CHOICE } from '../lap-race/choice';
import { circuitRoute, northRoute } from '../route-fixtures-testing';
import type { SceneInput } from '../scene';
import { DELIVERY_SETUP_TEXT } from '../StageChooser';
import type { GameSensors } from '../sensors';
import type { GameSimulation } from '../simulation';
import { RIDER_DRAFT_STORAGE_KEY } from '../rider-draft-preference';
import { SOLO_DRAFT_STORAGE_KEY } from '../solo-draft-preference';
import type { SoloDraftState } from '../solo-draft';
import { NO_GAME_TRAINER, type GameTrainerPort } from '../trainer-port';
import { REALISTIC_WORLD_STORAGE_KEY } from '../world-preference';

import {
  GROUP_RIDE_AHEAD_SENTENCE,
  GROUP_RIDE_CUE_TEXT,
  GROUP_RIDE_WALKTHROUGH_TEXT,
} from '../hud/group-ride-hud';

import {
  GROUP_RIDE_STORAGE_KEY,
  GROUP_RIDE_UNAVAILABLE_TEXT,
  GROUP_WALKTHROUGH_FALLBACK_SPEED,
  GROUP_WALKTHROUGH_OFFER_TEXT,
} from './choice';
import type { GroupRideSession } from './ride-group';

/** What the wrapped seams saw, for one case. Reset before each. */
const seen = vi.hoisted(() => ({
  /** Every `GameSimulation` built, newest last: read, never called. */
  simulations: [] as Pick<GameSimulation, 'draftFactor' | 'state'>[],
  /** Every frame's scene input, in order. */
  frames: [] as Pick<
    SceneInput,
    | 'raceBots'
    | 'steeredLateral'
    | 'botDistance'
    | 'state'
    | 'groupRide'
    | 'pullOffWithin'
    | 'sceneryCyclists'
    | 'movingCars'
  >[],
  /** The group's session as the ride's newest step left it (#3307): read, never called. */
  session: undefined as GroupRideSession | undefined,
  /** Each cue the group's steps selected (#3306), and the frame whose steps selected it. */
  selected: [] as { readonly kind: CueKind; readonly frame: number }[],
  /** How many frames {@link frames} has run, for {@link selected}. */
  frame: 0,
  /** Every frame the renderer was handed, in order (#3371): its camera and its riders. */
  drawn: [] as Pick<SceneFrame, 'camera' | 'markers'>[],
  /** #3425: end the first-ride walkthrough at its next step, as a whole rotation ridden would. */
  completeWalkthrough: false,
  /** Every cue sentence offered the announcer, in order (#3422): where #3306 requests its sound. */
  offered: [] as string[],
}));

vi.mock('./walkthrough', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./walkthrough')>();
  return {
    ...actual,
    stepWalkthrough: (...args: Parameters<typeof actual.stepWalkthrough>) =>
      seen.completeWalkthrough
        ? { step: 'done' as const, ended: 'completed' as const }
        : actual.stepWalkthrough(...args),
  };
});

vi.mock('../hud/group-ride-hud', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hud/group-ride-hud')>();
  return {
    ...actual,
    groupRideCueEvent: (...args: Parameters<typeof actual.groupRideCueEvent>) => {
      const offer = actual.groupRideCueEvent(...args);
      if (offer.event !== undefined) seen.offered.push(offer.event.text);
      return offer;
    },
  };
});

vi.mock('./ride-group', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ride-group')>();
  return {
    ...actual,
    stepGroupRideSession: (...args: Parameters<typeof actual.stepGroupRideSession>) => {
      seen.session = actual.stepGroupRideSession(...args);
      const cue = seen.session.cue;
      if (cue !== undefined && cue !== args[0].cue) {
        seen.selected.push({ kind: cue.kind, frame: seen.frame });
      }
      return seen.session;
    },
  };
});

vi.mock('../simulation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../simulation')>();
  class WatchedSimulation extends actual.GameSimulation {
    constructor(...args: ConstructorParameters<typeof actual.GameSimulation>) {
      super(...args);
      seen.simulations.push(this);
    }
  }
  return { ...actual, GameSimulation: WatchedSimulation };
});

vi.mock('../scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scene')>();
  return {
    ...actual,
    sceneFrame: (...args: Parameters<typeof actual.sceneFrame>) => {
      seen.frames.push(args[0]);
      return actual.sceneFrame(...args);
    },
  };
});

/** Five level kilometres of the rider's own: a road a group's plan is solved on. */
const ROUTE: RidableRoute = {
  id: 'route-level',
  name: 'Level',
  profile: northRoute(5_000, () => 0),
  attempts: 0,
};

/** A loop of about 250 m of the rider's own, where a lap race and a group are both offered (#3369). */
const LOOP: RidableRoute = {
  id: 'route-loop',
  name: 'Loop',
  profile: circuitRoute(40, () => 0),
  attempts: 0,
};

/**
 * A loop of about 125 m, half of {@link LOOP}: the lap line a group is ridden
 * past (#3369). Its lap line is behind the rider in about 25 s rather than 42 s
 * of quarter-second frames, which under coverage was the case's whole cost
 * (#3540).
 */
const SHORT_LOOP: RidableRoute = {
  id: 'route-short-loop',
  name: 'Short loop',
  profile: circuitRoute(20, () => 0),
  attempts: 0,
};

/** A short level road with a finish, reached inside a minute: where the group ride ends. */
const SHORT: RidableRoute = {
  id: 'route-short',
  name: 'Short',
  profile: northRoute(300, () => 0),
  attempts: 0,
};

/** The power the rider holds: under the group's, so they sit on a wheel and do not ride off the front. */
const RIDER_WATTS = 120;

function sensors(live = true, power = RIDER_WATTS): GameSensors {
  return {
    rider: { power: watts(live ? power : 0), live, paired: true },
    cadence: { value: 90, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  };
}

/**
 * A rider who can stop pedalling with the reading still live: since #3621 the
 * way a case has the line wait for them and say so. A paused ride freezes the
 * group and says nothing, and with no reading no cue is selected.
 */
function easingRider(): {
  readonly read: () => GameSensors;
  readonly ease: () => void;
  readonly pedal: () => void;
} {
  let pedalling = true;
  return {
    read: () => sensors(true, pedalling ? RIDER_WATTS : 0),
    ease: () => {
      pedalling = false;
    },
    pedal: () => {
      pedalling = true;
    },
  };
}

const renderer: GameRenderer = {
  loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
  create: () => ({
    hasContext: true,
    prepare: () => Promise.resolve(),
    render: (frame) => {
      // Only the camera and the rider: a whole frame kept for every step of a
      // long ride is memory this file's slowest cases do not need to carry.
      seen.drawn.push({
        camera: frame.camera,
        markers: frame.markers.filter((marker) => marker.kind === 'rider'),
      });
    },
    setQuality: () => undefined,
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: () => undefined,
  }),
};

const FRAME_MS = 250;
/**
 * The frame a long stretch of ride is ridden in, ms: the rotation's decision
 * window, **one second**. A ride covers the same time whatever the frame: the
 * simulation and the line are stepped in twentieths of a second for the time
 * a frame covers (`simulation.ts` §`SIMULATION_STEP_SECONDS`), and the
 * rotation decides once a window. What a longer frame saves is the scene and
 * the HUD drawn on frames no case reads, about four fifths of a
 * quarter-second frame's cost (#4233). In quarter-second frames the ride to
 * the front was 402 frames, over half of Vitest's 5 s under coverage (#4233),
 * and a ride that cues was 200 to 260 (#4432).
 *
 * ⚠️ A ride in these frames ends ON a window's boundary, where a press is
 * taken by the decision itself: a case that presses after one rides an
 * ordinary frame first (`rideToTheFront`, #3307). A case reads frame by frame
 * (a camera's ease, the frame after a finish) in quarter-second frames still.
 */
const WINDOW_FRAME_MS = ROTATION_WINDOW_MS;
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
/** Every group fact the game handed the recording, frame by frame. */
let facts: GroupRideFact[];
/** Every solo draft the game handed the recording, frame by frame. */
let drafts: SoloDraftState[];

/**
 * A recording under the ride as the ride controller's is to the HUD's *Pause*
 * (#2656): paused at the press, and resumed only once the case lets the
 * controller's own `resume()` answer, as its checkpoint write does on a
 * device, frames after the press.
 */
interface PausableRecording {
  readonly paused: () => boolean;
  readonly pause: () => Promise<boolean>;
  readonly resume: () => Promise<void>;
  /** Let a resume asked for answer. */
  readonly answerResume: () => void;
  /** Told of each pause and resume, as the controller's subscribers are. */
  readonly watch: (listener: () => void) => () => void;
}

function pausableRecording(): PausableRecording {
  let paused = false;
  let answer: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const changed = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    paused: () => paused,
    pause: () => {
      paused = true;
      changed();
      return Promise.resolve(true);
    },
    resume: () =>
      new Promise<void>((resolve) => {
        answer = () => {
          paused = false;
          changed();
          resolve();
        };
      }),
    answerResume: () => answer?.(),
    watch: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The game's port to the ride, keeping what it is handed. */
function ridePort(
  options: {
    readonly workout?: boolean;
    readonly autoPaused?: () => boolean;
    /** A recording the HUD's own *Pause* pauses and its *Resume* resumes (#2656). */
    readonly recording?: PausableRecording;
    /** Whether the ride may stop with the screen off (#647); never unless said. */
    readonly mayStop?: () => boolean;
  } = {},
): GameTrainerPort {
  return {
    readTrainer: () =>
      options.workout === true ? { kind: 'workout', control: undefined } : NO_GAME_TRAINER,
    askForControlOnRide: () => Promise.resolve(),
    workoutRescue: () => undefined,
    recordingMayStop: options.mayStop ?? (() => false),
    gameRideEnded: () => undefined,
    soloDraftStepped: (draft) => {
      drafts.push(draft);
    },
    groupRideStepped: (fact) => {
      facts.push(fact);
    },
    ...(options.autoPaused === undefined ? {} : { recordingPaused: options.autoPaused }),
    ...(options.recording === undefined
      ? {}
      : {
          recordingPaused: options.recording.paused,
          // The HUD's *Pause* is the controller's own `pause()`: the rider's.
          recordingPausedByRider: options.recording.paused,
          pauseRecording: options.recording.pause,
          resumeRecording: options.recording.resume,
        }),
    rideMovingSeconds: () => undefined,
    // A recording begun at the press, as a game ride's is: the group's clock is tied to it.
    rideElapsedSeconds: () => 0,
    watchRide: options.recording?.watch ?? (() => () => undefined),
  };
}

/**
 * #4432: **a case that times out does not take the next case with it.** A
 * timeout ends a case in the middle of a ride, and the ride runs on: its
 * frames ran the next case's callbacks, and what followed it (a `leave()`, a
 * second mount) unmounted the next case's screen or took its place. On CI the
 * case after a timed-out one failed in 21 ms with nothing on its picker
 * (the merge queue's runs of 2026-12-16).
 *
 * Two halves, as `model-pacer-wiring.test.tsx` has them (#4257):
 *
 * - **the case's own body is kept** ({@link it}), and the teardown waits for
 *   it ({@link leaveCase}), so the next case starts only once it has stopped;
 * - **it stops at its next step**: once its teardown has begun
 *   ({@link caseOver}), every step a case takes through this file's helpers
 *   throws ({@link stillRiding}) rather than riding on to its end.
 *
 * `caseOver` is one flag for the file and needs no more: the next case cannot
 * begin, and clear it, until the body before it has finished.
 */
let caseOver = false;
/** The body of the case that is running, or of the last one that ran. */
let caseBody: Promise<unknown> = Promise.resolve();

/** Throws in a case whose teardown has begun: before each step, and after each frame. */
function stillRiding(): void {
  if (caseOver) throw new Error('the case that took this step has ended');
}

/** Vitest's `it`, keeping the case's body so that its teardown can wait for it (#4432). */
function it(name: string, body: () => void | Promise<void>): void {
  vitestIt(name, () => {
    const running = (async () => {
      await body();
    })();
    caseBody = running.catch(() => undefined);
    return running;
  });
}

/** A screen as a case finds it: no ride, the clock at its start, announcements silenced. */
function freshScreen(): void {
  caseOver = false;
  seen.simulations.length = 0;
  seen.frames.length = 0;
  seen.session = undefined;
  seen.selected.length = 0;
  seen.frame = 0;
  seen.drawn.length = 0;
  seen.completeWalkthrough = false;
  pending = [];
  nowMs = 1_000_000;
  facts = [];
  drafts = [];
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
}

/** Leave a case's ride: unmounted, and nothing it kept on the device or stubbed. */
function leaveScreen(): void {
  caseOver = true;
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
  globalThis.location.hash = '';
  vi.unstubAllGlobals();
}

/**
 * Leave the case: at once, so the teardown is never left undone, then wait
 * for a body a timeout left running, and leave again whatever it did on its
 * way to its next step (#4432).
 */
async function leaveCase(): Promise<void> {
  leaveScreen();
  await caseBody;
  leaveScreen();
}

beforeEach(freshScreen);
afterEach(leaveCase);

/**
 * A ride ridden once for the describe it is called in, before its cases: on a
 * screen as a case finds it, and left as a case leaves it. Under the same
 * guard as a case's body (#4432, the review of PR #4475): a hook that reaches
 * its own stop is left riding as a timed-out case is, and Vitest fails the
 * describe's cases without running them, then runs its `afterAll`. That hook
 * waits for the ride here, so the next describe's first case starts only once
 * it has stopped, and it stops at its next step.
 */
function riddenOnce(body: () => Promise<void>): void {
  beforeAll(() => {
    const running = (async () => {
      freshScreen();
      try {
        await body();
      } finally {
        leaveScreen();
      }
    })();
    caseBody = running.catch(() => undefined);
    return running;
  });
  afterAll(leaveCase);
}

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
  stillRiding();
  expect(element).toBeDefined();
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

const root = (): ParentNode => mounted?.container ?? document;

const toggle = (text: string): HTMLInputElement | undefined =>
  queryAll<HTMLInputElement>(root(), 'input[type="checkbox"]').find((input) =>
    (input.closest('label')?.textContent ?? '').includes(text),
  );

const groupSwitch = (): HTMLInputElement | undefined => toggle('Ride with a group');

const labelled = <T extends HTMLElement>(text: string): T | undefined => {
  const label = queryAll<HTMLLabelElement>(root(), 'label').find((each) =>
    (each.textContent ?? '').startsWith(text),
  );
  return label?.htmlFor === undefined || label.htmlFor === ''
    ? undefined
    : ((document.getElementById(label.htmlFor) as T | null) ?? undefined);
};

const speedBox = (): HTMLInputElement | undefined => labelled('Group average speed');
const sizeSelect = (): HTMLSelectElement | undefined => labelled('Riders in the group');
const coachingSelect = (): HTMLSelectElement | undefined => labelled('Coaching');
const fadeSwitch = (): HTMLInputElement | undefined => toggle('Fade the coaching');
/** #3700: the rider's pull, chosen in the setup. */
const pullSelect = (): HTMLSelectElement | undefined => labelled('Your pull on the front');

const rideButton = (): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(root(), 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );

/** The value a HUD field shows, by its label; `undefined` when the field is absent. */
function field(label: string): string | undefined {
  const term = queryAll(root(), 'dt').find((dt) => dt.textContent === label);
  return term === undefined ? undefined : (term.nextElementSibling?.textContent ?? '');
}

interface Setup {
  /** Switch the group ride on at the picker. Off leaves the switch as the device kept it. */
  readonly group?: boolean;
  readonly speed?: string;
  readonly size?: string;
  /** The coaching level to choose (#3422); as the device kept it unless said. */
  readonly coaching?: 'learn' | 'remind' | 'quiet';
  /** Turn *Fade the coaching* to this (#3422); as the device kept it unless said. */
  readonly fade?: boolean;
  readonly port?: GameTrainerPort | undefined;
  /** The rider's readings on each frame; live at {@link RIDER_WATTS} unless said. */
  readonly read?: () => GameSensors;
  /** The route on the picker; {@link ROUTE} unless said. */
  readonly route?: RidableRoute;
  /** The rider's own solo pace, metres a second, as the suggest port reports it (#3423). */
  readonly soloPace?: number;
  /** Props the shell or a test hands the screen, beside the picker. */
  readonly shell?: Pick<Parameters<typeof GameView>[0], 'roomId' | 'delivery' | 'lapRace'>;
  /** Where the ride's sounds go (#3306): the platform's no-op in jsdom unless said. */
  readonly sounds?: CueOutput;
}

async function open(setup: Setup = {}): Promise<void> {
  stillRiding();
  const port: GamePort = {
    listRoutes: () => Promise.resolve([setup.route ?? ROUTE]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: setup.read ?? (() => sensors()),
    ...(setup.soloPace === undefined
      ? {}
      : { groupRideSuggest: { soloPace: () => Promise.resolve(setup.soloPace) } }),
  };
  mounted = await mount(
    <GameView
      port={port}
      renderer={() => Promise.resolve(renderer)}
      {...(setup.port === undefined ? {} : { trainer: setup.port })}
      {...setup.shell}
      {...(setup.sounds === undefined ? {} : { sounds: setup.sounds })}
      now={() => nowMs}
    />,
  );
  await settle();
  if (setup.group === true) await clickThrough(groupSwitch());
  if (setup.speed !== undefined) {
    await typeInto(speedBox() as HTMLInputElement, setup.speed);
    await settle();
  }
  if (setup.size !== undefined) {
    await chooseOption(sizeSelect() as HTMLSelectElement, setup.size);
    await settle();
  }
  if (setup.fade !== undefined && fadeSwitch()?.checked !== setup.fade) {
    await clickThrough(fadeSwitch());
  }
  if (setup.coaching !== undefined) {
    await chooseOption(coachingSelect() as HTMLSelectElement, setup.coaching);
    await settle();
  }
}

/**
 * Run `count` frames of the ride in progress, a quarter of a second each
 * unless said ({@link WINDOW_FRAME_MS} for a long stretch nothing reads frame
 * by frame); the draft factor after each.
 */
async function frames(count: number, ms = FRAME_MS): Promise<number[]> {
  const factors: number[] = [];
  for (let frame = 0; frame < count; frame += 1) {
    stillRiding();
    // Every callback waiting: the ride's, and since #3307 the one poll the
    // HUD's gamepad reader makes as a group ride mounts it.
    const due = pending;
    if (due.length === 0) break;
    pending = [];
    nowMs += ms;
    seen.frame += 1;
    await act(async () => {
      for (const next of due) next(nowMs);
      await Promise.resolve();
    });
    stillRiding();
    factors.push(seen.simulations.at(-1)?.draftFactor ?? Number.NaN);
  }
  return factors;
}

/**
 * Open the picker, press *Ride* on {@link SHORT}, and ride a group over its
 * finish: the draft factor after each frame. To within 60 m of the finish in
 * frames of a second ({@link WINDOW_FRAME_MS}), which no case reads one by
 * one, and from there for 15 s in quarter-second frames, which the cases do
 * read: the frame the group ends on, the frames the camera eases over, the
 * frames ridden alone. All of it in quarter-second frames was 240 of them,
 * 2.9 and 3.3 s of two cases' 5 s under coverage on CI (#4432).
 */
async function rideOverTheFinish(): Promise<number[]> {
  const factors = await ride({ group: true, route: SHORT, port: ridePort() }, 1);
  const near = SHORT.profile.totalDistance - 60;
  for (let frame = 0; frame < 120 && (lastFrame()?.state.ride.distance ?? 0) < near; frame += 1) {
    factors.push(...(await frames(1, WINDOW_FRAME_MS)));
  }
  expect(lastFrame()?.state.ride.distance).toBeLessThan(SHORT.profile.totalDistance);
  factors.push(...(await frames(60)));
  return factors;
}

/** Open the picker, press *Ride*, and ride `count` frames, a quarter of a second each unless said. */
async function ride(setup: Setup, count: number, ms = FRAME_MS): Promise<number[]> {
  await open(setup);
  await clickThrough(rideButton());
  return frames(count, ms);
}

const lastFrame = () => seen.frames.at(-1);

/**
 * Ride on until the line waits for the rider and says so: the frames it took.
 * A rider who has eased off ({@link easingRider}) is past the wait's 15 m in
 * about twelve seconds; at most `most` frames, a quarter of a second each
 * unless said.
 */
async function untilRegroup(most = 100, ms = FRAME_MS): Promise<number> {
  let ridden = 0;
  while (seen.session?.cue?.kind !== 'regroup' && ridden < most) {
    await frames(1, ms);
    ridden += 1;
  }
  expect(seen.session?.cue?.kind).toBe('regroup');
  // The HUD draws a cue on the frame after the steps that selected it.
  await frames(1, ms);
  return ridden + 1;
}

describe('a group ride started from Your ride puts the group in the ride — #3303', () => {
  it('drafts the rider on a wheel, draws the bots, and hands the ride its group and its draft', async () => {
    const factors = await ride({ group: true, port: ridePort() }, 80);
    // The simulation's own factor: alone at the press, sheltered once on a wheel.
    expect(factors).toHaveLength(80);
    expect(factors[0]).toBe(1);
    expect(Math.min(...factors)).toBeLessThan(0.7);
    expect(factors.at(-1)).toBeLessThan(1);
    // The HUD's Draft field reads the same draft, as on any drafted solo ride.
    expect(field('Draft')).toMatch(/^[1-9]\d? ?%/);
    // The frame draws the default five bots through the pack layout, and the
    // rider at their own odometer, in the line's lane.
    const frame = lastFrame();
    expect(frame?.raceBots).toHaveLength(5);
    expect(frame?.raceBots?.every((bot) => bot.laidOut === true)).toBe(true);
    expect(frame?.steeredLateral).toBe(0);
    // No pacer rides beside a group.
    expect(frame?.botDistance).toBeUndefined();
    const odometer = frame?.state.ride.distance ?? 0;
    for (const bot of frame?.raceBots ?? []) {
      expect(Math.abs(bot.distanceMetres - odometer)).toBeLessThan(60);
    }
    // The recording is handed the group: the default average and size, and a log.
    const fact = facts.at(-1);
    expect(fact?.bots).toBe(5);
    expect(fact?.targetSpeed).toBeCloseTo(30 / 3.6, 9);
    expect(Number.isSafeInteger(fact?.seed)).toBe(true);
    // Tied to the recording's timeline, which began at the press (the review of PR #3364).
    expect(fact?.startedAt).toBeLessThanOrEqual(0);
    expect(fact?.startedAt).toBeGreaterThan(-1);
    expect(fact?.log[0]).toMatchObject({ at: 0, phase: 'forming' });
    expect(fact?.log.some((entry) => entry.phase === 'steady')).toBe(true);
    // And the draft that marks the saved ride as drafted (ADR 0101 Q14).
    const draft = drafts.at(-1);
    expect(draft?.inDraft).toBe(true);
    expect(draft?.inDraftMetres ?? 0).toBeGreaterThan(0.1 * (draft?.riddenMetres ?? Infinity));
  });

  it('asks every frame of the group for the oncoming traffic, as a group ride — #4363', async () => {
    // The consumer of `SceneInput.groupRide`, optional the unsafe way round:
    // `scene.ts` puts nothing on the road beside bots and a steered rider
    // unless the frame says it is a group ride's, so a dropped flag shows only here.
    await ride({ group: true, port: ridePort() }, 40);
    const drawing = seen.frames.filter((frame) => frame.raceBots !== undefined);
    expect(drawing.length).toBeGreaterThan(0);
    for (const frame of drawing) {
      expect(frame.groupRide).toBe(true);
      expect(frame.sceneryCyclists).toBe(true);
      expect(frame.movingCars).toBe(true);
    }
  });

  it('hands every frame of the group its rules’ word on who may pull off — #4374', async () => {
    // The consumer of `SceneInput.pullOffWithin`, optional the unsafe way round too.
    await ride({ group: true, port: ridePort() }, 80);
    const drawing = seen.frames.filter((frame) => frame.raceBots !== undefined);
    expect(drawing.length).toBeGreaterThan(0);
    // In time somebody always may; before the first pull has run, nobody.
    expect(drawing.every((frame) => frame.pullOffWithin?.(0) !== undefined)).toBe(true);
    const last = drawing.at(-1);
    expect(last?.pullOffWithin?.(0.5)).toBe(false);
    expect(last?.pullOffWithin?.(600)).toBe(true);
  });

  it('says no frame of the same press without the group is a group ride’s — #4363', async () => {
    await ride({ port: ridePort() }, 40);
    expect(seen.frames.length).toBeGreaterThan(0);
    expect(seen.frames.every((frame) => frame.groupRide === false)).toBe(true);
    // #4374: and nobody in it may pull off.
    expect(seen.frames.every((frame) => frame.pullOffWithin === undefined)).toBe(true);
  });

  it('shelters a rider who chose no draft in Your ride not at all, and says so — #2967', async () => {
    localStorage.setItem(RIDER_DRAFT_STORAGE_KEY, 'off');
    const factors = await ride({ group: true, port: ridePort() }, 80);
    expect(factors).toHaveLength(80);
    // The line still rides, drawn beside the rider, and is not a draft.
    expect(lastFrame()?.raceBots).toHaveLength(5);
    expect(new Set(factors)).toStrictEqual(new Set([1]));
    expect(field('Draft')).toBe('Off Your choice');
  });

  it('rides the same press without the switch alone: no draft, no bots, no group kept', async () => {
    const factors = await ride({ port: ridePort() }, 40);
    expect(new Set(factors)).toStrictEqual(new Set([1]));
    expect(seen.frames.length).toBeGreaterThan(0);
    expect(seen.frames.every((frame) => frame.raceBots === undefined)).toBe(true);
    expect(lastFrame()?.steeredLateral).toBeUndefined();
    expect(facts).toStrictEqual([]);
    expect(field('Draft')).toBeUndefined();
  });

  it('rides the average speed and the size the rider chose', async () => {
    await ride({ group: true, speed: '26', size: '3', port: ridePort() }, 12);
    expect(lastFrame()?.raceBots).toHaveLength(3);
    const fact = facts.at(-1);
    expect(fact?.bots).toBe(3);
    expect(fact?.targetSpeed).toBeCloseTo(26 / 3.6, 9);
  });

  it('is reached by a simulated ride, which has no trainer and records nothing', async () => {
    globalThis.location.hash = '#/game?simulate=120';
    const factors = await ride({ group: true, port: ridePort() }, 80);
    expect(Math.min(...factors)).toBeLessThan(0.7);
    expect(lastFrame()?.raceBots).toHaveLength(5);
    // A simulated ride is handed no port (`useSimulatedRide`), so nothing is kept of it.
    expect(facts).toStrictEqual([]);
    expect(drafts).toStrictEqual([]);
  });
});

describe('the line waits for a rider who has stopped — ADR 0101 D-4.4, D-6.11', () => {
  const phaseNow = (): string | undefined => facts.at(-1)?.log.at(-1)?.phase;

  it('rides on while the rider pedals with a live power reading', async () => {
    await ride({ group: true, port: ridePort({ autoPaused: () => false }) }, 40);
    expect(facts.at(-1)?.log.some((entry) => entry.phase === 'waiting')).toBe(false);
  });

  it('stands still while the recording under the ride is paused, the recorder’s auto-pause, and carries on from there (#3621)', async () => {
    let paused = false;
    await ride({ group: true, port: ridePort({ autoPaused: () => paused }) }, 20);
    const before = seen.session as GroupRideSession;
    const logged = facts.at(-1)?.log.length;
    const ridden = facts.at(-1)?.ridden;
    const riderBefore = seen.simulations.at(-1)?.state.ride;
    const clockBefore = seen.simulations.at(-1)?.state.elapsed as number;
    paused = true;
    // Ten seconds of frames, the rider pedalling 120 W all the while.
    const drawn: (typeof seen.frames)[number]['raceBots'][] = [];
    for (let frame = 0; frame < 40; frame += 1) {
      await frames(1);
      drawn.push(lastFrame()?.raceBots);
    }
    const held = seen.session as GroupRideSession;
    // The rider stands with the group (the owner's ride of 2026-12-03): the
    // road and the speed they had, and the ride's wall clock ten seconds on.
    expect(seen.simulations.at(-1)?.state.ride).toBe(riderBefore);
    expect(seen.simulations.at(-1)?.state.elapsed).toBe(clockBefore + 10);
    // The rules' whole state is the object it was: the clock, every bot, the pull, the ledger.
    expect(held.state).toBe(before.state);
    expect(held.cues).toBe(before.cues);
    expect(held.held).toBe(true);
    // Not waiting, nothing logged, and the group's clock in the kept ride has not moved.
    expect(phaseNow()).not.toBe('waiting');
    expect(facts.at(-1)?.log.length).toBe(logged);
    expect(facts.at(-1)?.ridden).toBe(ridden);
    // And every frame drew each bot in the one place, at no speed.
    for (const each of drawn) {
      expect(each?.map((bot) => bot.distanceMetres)).toStrictEqual(
        drawn[0]?.map((bot) => bot.distanceMetres),
      );
      expect(each?.every((bot) => bot.speedMetresPerSecond === 0)).toBe(true);
    }
    // Resumed, it carries on from the tick it stopped at: one frame, five steps on.
    paused = false;
    await frames(1);
    const resumed = seen.session as GroupRideSession;
    expect(resumed.state.atMs).toBe(before.state.atMs + FRAME_MS);
    expect(resumed.held).toBe(false);
    expect(phaseNow()).not.toBe('waiting');
    expect(resumed.cue).toBe(before.cue);
  });

  /** How far up the road of the rider each bot is, metres, front of the line first. */
  const aheadOfRider = (): number[] => {
    const session = seen.session as GroupRideSession;
    const rider = seen.simulations.at(-1)?.state.ride.distance ?? Number.NaN;
    return session.botIds.map((id) => (session.state.bots[id]?.distanceM ?? Number.NaN) - rider);
  };
  /** The rider's place on the road, counted from the odometers: one more than the bots ahead. */
  const roadPlace = (): number => 1 + aheadOfRider().filter((gap) => gap > 0).length;
  /** The rider's seat as the HUD's *In line* reads it. */
  const seat = (): number => Number(/^(\d+) of \d+/.exec(field('In line') ?? '')?.[1]);
  const button = (label: string): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(root(), 'button').find((each) => each.textContent === label);

  /** The paused notice as the HUD draws it, leading words and sentence; `undefined` with none drawn. */
  const pausedNotice = (): string | undefined =>
    queryAll(root(), '.oyl-status')
      .map((each) => (each.textContent ?? '').replace(/\s+/g, ' ').trim())
      .find((text) => text.includes(GROUP_RIDE_PAUSED_TEXT.label));
  const PAUSED_SAID = `${GROUP_RIDE_PAUSED_TEXT.label}: ${GROUP_RIDE_PAUSED_TEXT.sentence}`;
  /** Every live region now holding the paused sentence: the HUD's one, or none. */
  const sayingPaused = (): Element[] =>
    queryAll(root(), '[role="status"], [role="alert"], [aria-live]').filter((each) =>
      (each.textContent ?? '').includes(GROUP_RIDE_PAUSED_TEXT.sentence),
    );
  /** A recording paused by the rider on the Ride screen before the game, or by the recorder. */
  function pausedRecording(by: 'rider' | 'recorder'): {
    readonly port: GameTrainerPort;
    readonly resumes: () => number;
    readonly wake: () => void;
  } {
    let paused = true;
    let resumes = 0;
    return {
      port: {
        ...ridePort({ autoPaused: () => paused }),
        recordingPausedByRider: () => paused && by === 'rider',
        resumeRecording: () => {
          resumes += 1;
          paused = false;
          return Promise.resolve();
        },
      },
      resumes: () => resumes,
      wake: () => {
        paused = false;
      },
    };
  }

  it('says a group ride begun over a recording the rider paused is paused, once, and its Resume ride resumes it (#3621, the owner’s ruling of 2026-12-03)', async () => {
    const recording = pausedRecording('rider');
    await ride({ group: true, port: recording.port }, 8);
    const simulation = seen.simulations.at(-1);
    // Rider and group stand, the rider pedalling 120 W, and the HUD reads no speed.
    expect(simulation?.state.ride.distance).toBe(0);
    expect((seen.session as GroupRideSession).held).toBe(true);
    expect(field('Speed')).toMatch(/^0(\.0)? /);
    // Said in words on the HUD, and once: by the HUD's one region, the notice itself not live.
    expect(pausedNotice()).toContain(PAUSED_SAID);
    expect(sayingPaused()).toHaveLength(1);
    expect(sayingPaused()[0]?.getAttribute('data-oyl-announcer')).toBe('hud');
    expect(sayingPaused()[0]?.textContent).toContain(PAUSED_SAID);
    // The control: a button a keyboard reaches, at the ride's 48 px size (the class *Start the race* has).
    const resume = button(GROUP_RIDE_PAUSED_TEXT.resume);
    expect(resume?.disabled).toBe(false);
    expect(resume?.tabIndex).toBe(0);
    expect(resume?.className).toContain('oyl-button--ride');
    await frames(4);
    expect(recording.resumes()).toBe(0);

    await clickThrough(resume);
    expect(recording.resumes()).toBe(1);
    await frames(2);
    expect(pausedNotice()).toBeUndefined();
    expect(button(GROUP_RIDE_PAUSED_TEXT.resume)).toBeUndefined();
    expect((seen.session as GroupRideSession).held).toBe(false);
    expect(simulation?.state.ride.distance).toBeGreaterThan(0);
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);
  });

  it('says nothing of the recorder’s auto-pause, which pedalling ends, and reads no speed while the rider stands in it', async () => {
    const recording = pausedRecording('recorder');
    await ride({ group: true, port: recording.port }, 8);
    expect((seen.session as GroupRideSession).held).toBe(true);
    expect(pausedNotice()).toBeUndefined();
    expect(button(GROUP_RIDE_PAUSED_TEXT.resume)).toBeUndefined();
    expect(sayingPaused()).toHaveLength(0);
    expect(field('Speed')).toMatch(/^0(\.0)? /);
    // The recorder wakes at the rider's pedalling: they set off, and the HUD reads their speed.
    recording.wake();
    await frames(8);
    expect(recording.resumes()).toBe(0);
    expect((seen.session as GroupRideSession).held).toBe(false);
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);
  });

  it('through an auto-pause mid-ride the HUD reads no speed, and the simulation keeps the speed the rider had', async () => {
    let paused = false;
    await ride({ group: true, port: ridePort({ autoPaused: () => paused }) }, 40);
    const simulation = seen.simulations.at(-1);
    const speed = simulation?.state.ride.speed as number;
    const shown = field('Speed');
    expect(speed).toBeGreaterThan(3);
    expect(shown).not.toMatch(/^0(\.0)? /);
    paused = true;
    await frames(4);
    expect(field('Speed')).toMatch(/^0(\.0)? /);
    expect(simulation?.state.ride.speed).toBe(speed);
    paused = false;
    await frames(2);
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);
  });

  it('says nothing on the same press without the group: a ride over a paused recording rides as it did', async () => {
    const recording = pausedRecording('rider');
    await ride({ port: recording.port }, 8);
    expect(pausedNotice()).toBeUndefined();
    expect(button(GROUP_RIDE_PAUSED_TEXT.resume)).toBeUndefined();
    expect(seen.simulations.at(-1)?.state.ride.distance).toBeGreaterThan(0);
    expect(field('Speed')).not.toMatch(/^0(\.0)? /);
  });

  it('holds the rider where they are in the line through the HUD’s Pause and Resume, the trainer reporting all the while (#3621, the owner’s ride of 2026-12-03)', async () => {
    const recording = pausableRecording();
    await ride({ group: true, port: ridePort({ recording }) }, 40);
    const simulation = seen.simulations.at(-1);
    const before = seen.session as GroupRideSession;
    const riderBefore = simulation?.state.ride.distance as number;
    const speedBefore = simulation?.state.ride.speed as number;
    const gapsBefore = aheadOfRider();
    const seatBefore = seat();
    const speedShownBefore = field('Speed');
    expect(seatBefore).toBe(roadPlace());

    await clickThrough(button('Pause'));
    expect(recording.paused()).toBe(true);
    // The HUD's own Resume is in view: nothing else says the ride is paused.
    expect(pausedNotice()).toBeUndefined();
    // What a browser's `cancelAnimationFrame` does: no frame comes while paused.
    pending = [];
    // Thirty seconds, the sensors reading 120 W throughout.
    nowMs += 30_000;
    await clickThrough(button('Resume'));
    // The loop runs again before the recording has resumed: nobody has moved.
    await frames(2);
    expect(recording.paused()).toBe(true);
    // Resumed a moment ago and not yet answered: not said to be paused, and the speed not blanked.
    expect(pausedNotice()).toBeUndefined();
    expect(button(GROUP_RIDE_PAUSED_TEXT.resume)).toBeUndefined();
    expect(field('Speed')).toBe(speedShownBefore);
    expect(simulation?.state.ride.distance).toBe(riderBefore);
    expect(simulation?.state.ride.speed).toBe(speedBefore);
    expect((seen.session as GroupRideSession).state).toBe(before.state);
    expect(aheadOfRider()).toStrictEqual(gapsBefore);
    expect(seat()).toBe(seatBefore);

    // The recording resumed: one frame on, everyone has ridden one frame.
    await act(async () => {
      recording.answerResume();
      await Promise.resolve();
    });
    await settle();
    await frames(1);
    const resumed = seen.session as GroupRideSession;
    expect(recording.paused()).toBe(false);
    expect(resumed.state.atMs).toBe(before.state.atMs + FRAME_MS);
    const covered = (simulation?.state.ride.distance as number) - riderBefore;
    expect(covered).toBeGreaterThan(0);
    expect(covered).toBeLessThan(speedBefore * (FRAME_MS / 1000) * 1.1);
    // Each bot is where it was from the rider, to what one frame's riding changes.
    aheadOfRider().forEach((gap, bot) => {
      expect(Math.abs(gap - (gapsBefore[bot] as number))).toBeLessThan(0.25);
    });
    // And the seat the HUD reads is the place on the road, the one it was.
    await frames(1);
    expect(seat()).toBe(seatBefore);
    expect(roadPlace()).toBe(seatBefore);
    expect(resumed.role).toBe(before.role);
    expect(phaseNow()).not.toBe('waiting');
  });

  it('rides none of the HUD’s Pause on a ride with no recording under it to pause: rider and group one frame on at Resume', async () => {
    // A simulated ride: no trainer port, so nothing says the ride is paused but the stopped loop.
    await ride({ group: true }, 40);
    const simulation = seen.simulations.at(-1);
    const before = seen.session as GroupRideSession;
    const riderBefore = simulation?.state.ride.distance as number;
    const speedBefore = simulation?.state.ride.speed as number;
    const clockBefore = simulation?.state.elapsed as number;
    const gapsBefore = aheadOfRider();

    await clickThrough(button('Pause'));
    pending = [];
    nowMs += 30_000;
    await clickThrough(button('Resume'));
    await frames(1);
    const resumed = seen.session as GroupRideSession;
    expect(resumed.state.atMs).toBe(before.state.atMs + FRAME_MS);
    const covered = (simulation?.state.ride.distance as number) - riderBefore;
    expect(covered).toBeGreaterThan(0);
    expect(covered).toBeLessThan(speedBefore * (FRAME_MS / 1000) * 1.1);
    aheadOfRider().forEach((gap, bot) => {
      expect(Math.abs(gap - (gapsBefore[bot] as number))).toBeLessThan(0.25);
    });
    // The ride's clock is the wall clock, as on every ride: it counts the pause.
    expect(simulation?.state.elapsed).toBeCloseTo(clockBefore + 30 + FRAME_MS / 1000, 9);
  });

  it('rides none of the same press without the group either: its Resume rides one frame, not ten seconds of the pause (#3693)', async () => {
    // #3693, the owner's ruling of 2026-12-03, "pause means pause everywhere":
    // this case pinned the catch-up a solo ride kept until then. The whole of
    // the solo ride's pause is `../solo-pause-wiring.test.tsx`.
    await ride({}, 40);
    const simulation = seen.simulations.at(-1);
    const riderBefore = simulation?.state.ride.distance as number;
    const riddenBefore = simulation?.state.ridden as number;
    const speedBefore = simulation?.state.ride.speed as number;
    await clickThrough(button('Pause'));
    pending = [];
    nowMs += 30_000;
    await clickThrough(button('Resume'));
    await frames(1);
    expect(simulation?.state.ridden).toBeCloseTo(riddenBefore + FRAME_MS / 1000, 9);
    const covered = (simulation?.state.ride.distance as number) - riderBefore;
    expect(covered).toBeGreaterThan(0);
    expect(covered).toBeLessThan(speedBefore * (FRAME_MS / 1000) * 1.1);
  });

  it('waits for a rider who stops pedalling with the ride not paused, and tells them', async () => {
    const rider = easingRider();
    await ride({ group: true, port: ridePort({ autoPaused: () => false }), read: rider.read }, 20);
    expect(phaseNow()).not.toBe('waiting');
    rider.ease();
    await untilRegroup();
    expect(phaseNow()).toBe('waiting');
  });

  it('waits while the power reading is not live: sensor loss', async () => {
    let live = true;
    await ride({ group: true, port: ridePort(), read: () => sensors(live) }, 20);
    expect(phaseNow()).not.toBe('waiting');
    live = false;
    await frames(12);
    expect(phaseNow()).toBe('waiting');
  });
});

describe('the setup is remembered on the device — #3303', () => {
  it('reads back the switch, the speed and the size after a reload, on the picker and in the ride', async () => {
    await open({ group: true, speed: '27', size: '4' });
    expect(localStorage.getItem(GROUP_RIDE_STORAGE_KEY)).not.toBeNull();
    mounted?.unmount();
    mounted = undefined;

    // A reload: a new screen over the same device, which nobody has touched.
    await open({ port: ridePort() });
    expect(groupSwitch()?.checked).toBe(true);
    expect(speedBox()?.value).toBe('27');
    expect(sizeSelect()?.value).toBe('4');
    // And *Ride*, pressed as it stands, rides what was remembered.
    await clickThrough(rideButton());
    await frames(8);
    expect(lastFrame()?.raceBots).toHaveLength(4);
    expect(facts.at(-1)?.targetSpeed).toBeCloseTo(27 / 3.6, 9);
  });

  it('reads back the rider’s pull after a reload, and the ride starts at it: the line, the HUD and what the ride keeps (#3700)', async () => {
    await open({ group: true });
    // 30 s unless chosen, every length of the ride's own control offered.
    expect(pullSelect()?.value).toBe('30');
    expect(queryAll<HTMLOptionElement>(pullSelect() as HTMLSelectElement, 'option')).toHaveLength(
      12,
    );
    await chooseOption(pullSelect() as HTMLSelectElement, '60');
    await settle();
    mounted?.unmount();
    mounted = undefined;

    // A reload: a new screen over the same device.
    await open({ port: ridePort() });
    expect(pullSelect()?.value).toBe('60');
    await clickThrough(rideButton());
    await frames(8);
    expect(seen.session?.riderPullSeconds).toBe(60);
    expect(seen.session?.state.rotation.riderPullMs).toBe(60_000);
    // The ride's own control shows it, and steps on from it.
    const shown = (queryAll(root(), '.oyl-hud__pull-length-now')[0]?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    expect(shown).toBe('Pull length 60 s');
    // What the ride keeps names it, so a replay sets the line up as it was.
    expect(facts.at(-1)?.riderPullSeconds).toBe(60);
    // Chosen once, never pressed: no press is kept for it.
    expect(facts.at(-1)?.presses ?? []).toStrictEqual([]);
  });

  it('remembers the switch turned off again', async () => {
    await open({ group: true });
    await clickThrough(groupSwitch());
    mounted?.unmount();
    mounted = undefined;
    await open();
    expect(groupSwitch()?.checked).toBe(false);
    expect(speedBox()).toBeUndefined();
  });

  it('reads back the coaching level after a reload, and rides it: the ride keeps the level chosen (#3422)', async () => {
    await open({ group: true, coaching: 'quiet' });
    // Fading is learn's alone: offered for learn only.
    expect(fadeSwitch()).toBeUndefined();
    mounted?.unmount();
    mounted = undefined;
    await open({ port: ridePort() });
    expect(coachingSelect()?.value).toBe('quiet');
    await clickThrough(rideButton());
    await frames(8);
    expect(facts.at(-1)?.level).toBe('quiet');
    expect(facts.at(-1)).not.toHaveProperty('fadedAt');
  });

  it('starts on learn with fading on, and remembers fading turned off (#3422)', async () => {
    await open({ group: true });
    expect(coachingSelect()?.value).toBe('learn');
    expect(fadeSwitch()?.checked).toBe(true);
    await clickThrough(fadeSwitch());
    mounted?.unmount();
    mounted = undefined;
    await open({ port: ridePort() });
    expect(coachingSelect()?.value).toBe('learn');
    expect(fadeSwitch()?.checked).toBe(false);
    await clickThrough(rideButton());
    await frames(8);
    expect(facts.at(-1)?.level).toBe('learn');
  });

  it('touches nothing on the device until the rider changes the setup', async () => {
    await open();
    expect(localStorage.getItem(GROUP_RIDE_STORAGE_KEY)).toBeNull();
  });
});

describe('one mode a ride', () => {
  /** Each switch turns the group off as it goes on, and is turned off as the group goes on. */
  async function expectEitherOr(other: string, groupKept: boolean): Promise<void> {
    await clickThrough(toggle(other));
    expect(toggle(other)?.checked).toBe(true);
    await clickThrough(groupSwitch());
    expect(groupSwitch()?.checked).toBe(true);
    expect(toggle(other)?.checked).toBe(false);
    await clickThrough(toggle(other));
    expect(toggle(other)?.checked).toBe(true);
    expect(groupSwitch()?.checked).toBe(false);
    // The pacer is kept in the group's place; a game is one ride's (#5057).
    expect(JSON.parse(localStorage.getItem(GROUP_RIDE_STORAGE_KEY) ?? '{}')).toMatchObject({
      on: groupKept,
    });
  }

  it('the pacer or the group', async () => {
    await open();
    await expectEitherOr('Ride against a pacer', false);
  });

  it('a lap race or the group, on a loop', async () => {
    await open({ route: LOOP });
    await expectEitherOr('Ride a lap race', true);
  });

  it('a Delivery round or the group, in the realistic world', async () => {
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    await open();
    await expectEitherOr('Ride a Delivery round', true);
  });

  it('a course opened for a lap race starts with the group off, and forgets nothing', async () => {
    const kept = JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 });
    localStorage.setItem(GROUP_RIDE_STORAGE_KEY, kept);
    globalThis.location.hash = '#/game?play=lap-race';
    await open({ route: LOOP });
    expect(toggle('Ride a lap race')?.checked).toBe(true);
    expect(groupSwitch()?.disabled).toBe(false);
    expect(groupSwitch()?.checked).toBe(false);
    expect(localStorage.getItem(GROUP_RIDE_STORAGE_KEY)).toBe(kept);
  });

  it('a course opened for a Delivery round starts with the group off, and forgets nothing', async () => {
    const kept = JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 });
    localStorage.setItem(GROUP_RIDE_STORAGE_KEY, kept);
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    globalThis.location.hash = '#/game?play=delivery';
    await open();
    // #2579: a Delivery course opens Delivery's own page, with no group switch; the
    // whole setup is a press away, the round still on.
    expect(groupSwitch()).toBeUndefined();
    await clickThrough(
      queryAll<HTMLButtonElement>(root(), 'button').find(
        (each) => each.textContent === DELIVERY_SETUP_TEXT.allOptions,
      ),
    );
    expect(toggle('Ride a Delivery round')?.checked).toBe(true);
    expect(groupSwitch()?.disabled).toBe(false);
    expect(groupSwitch()?.checked).toBe(false);
    expect(localStorage.getItem(GROUP_RIDE_STORAGE_KEY)).toBe(kept);
  });

  it('rides no group in a room, whose road and draft are the room’s', async () => {
    await ride({ group: true, port: ridePort(), shell: { roomId: 'room-one' } }, 20);
    expect(seen.simulations).toHaveLength(1);
    expect(facts).toStrictEqual([]);
    expect(seen.frames.every((frame) => frame.raceBots === undefined)).toBe(true);
  });

  it('rides no group beside a Delivery round', async () => {
    await ride({ group: true, port: ridePort(), shell: { delivery: true } }, 20);
    expect(seen.simulations).toHaveLength(1);
    expect(facts).toStrictEqual([]);
    expect(seen.frames.every((frame) => frame.raceBots === undefined)).toBe(true);
  });

  it('rides no group beside a lap race', async () => {
    await ride(
      {
        group: true,
        route: LOOP,
        port: ridePort(),
        shell: { lapRace: { ...DEFAULT_LAP_RACE_CHOICE, bots: 2, itemsOn: false } },
      },
      // Past the race's 10 s countdown, during which nothing steps.
      60,
    );
    expect(seen.simulations).toHaveLength(1);
    expect(seen.simulations[0]?.state.ride.distance ?? 0).toBeGreaterThan(5);
    expect(facts).toStrictEqual([]);
    // The bots drawn are the race's two, not a group's five.
    expect(lastFrame()?.raceBots).toHaveLength(2);
  });
});

describe('what a group ride is not offered beside — ADR 0101 D-1.5', () => {
  it('a workout holding the trainer: the switch is off and disabled, and Ride rides no group', async () => {
    // The device remembers the switch on, from a ride before the workout began.
    localStorage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 }),
    );
    await open({ port: ridePort({ workout: true }) });
    expect(groupSwitch()?.disabled).toBe(true);
    expect(groupSwitch()?.checked).toBe(false);
    expect(speedBox()).toBeUndefined();
    expect(root().textContent).toContain(GROUP_RIDE_UNAVAILABLE_TEXT.workout);
    await clickThrough(rideButton());
    const factors = await frames(40);
    expect(factors.length).toBeGreaterThan(0);
    expect(new Set(factors)).toStrictEqual(new Set([1]));
    expect(seen.frames.every((frame) => frame.raceBots === undefined)).toBe(true);
    expect(facts).toStrictEqual([]);
  });

  it('a loop is not among them: the group is offered there and rides past the lap line (#3369)', async () => {
    localStorage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 }),
    );
    await open({ route: SHORT_LOOP, port: ridePort() });
    expect(groupSwitch()?.disabled).toBe(false);
    expect(groupSwitch()?.checked).toBe(true);
    expect(speedBox()?.value).toBe('30');
    // The lap race is still offered beside it, off.
    expect(toggle('Ride a lap race')?.checked).toBe(false);
    await clickThrough(rideButton());
    // Ride until the lap line is behind the rider, then ten seconds more: no
    // more frames than that, which were this case's cost under coverage
    // (#3540), and in frames of a second, since no frame on the way is read
    // (#4432: 3.1 s of its 5 s under coverage on CI in quarter-second ones).
    // The bound only stops a rider who never gets there.
    const lap = SHORT_LOOP.profile.totalDistance;
    const ridden = () => seen.simulations[0]?.state.ride.distance ?? 0;
    for (let frame = 0; frame < 60 && ridden() <= lap; frame += 1) {
      await frames(1, WINDOW_FRAME_MS);
    }
    expect(ridden()).toBeGreaterThan(lap);
    const factors = await frames(10, WINDOW_FRAME_MS);
    // The group is still there on the second lap: drawn, drafting the rider, and kept.
    expect(lastFrame()?.raceBots).toHaveLength(5);
    expect(Math.min(...factors)).toBeLessThan(1);
    expect(facts.at(-1)?.bots).toBe(5);
    // And its plan still advances: the ledger stays within half a lap's
    // planned time of the plan, where a plan stuck at the lap's end would read
    // the group later by every second ridden past the lap line, and a plan
    // that forgot the lap behind it would read it a whole lap's time late.
    // Half a lap, not the ledger's full band (20 s): one lap of this loop is
    // under 20 s, so the band could not tell either apart (#3540).
    const session = seen.session as GroupRideSession;
    // The front: the bot furthest along the road.
    const front = Math.max(...session.botIds.map((id) => session.state.bots[id]?.distanceM ?? 0));
    expect(front).toBeGreaterThan(lap);
    // A lap at the group's average, from the setup rather than the plan under test.
    const lapSeconds = lap / (30 / 3.6);
    const late = session.state.ledger.ridingSeconds - session.road.plan.plannedSecondsAt(front);
    expect(Math.abs(late)).toBeLessThan(lapSeconds / 2);
  });

  it('keeps the rider’s setting when another mode goes on while the group is not offered (#3369)', async () => {
    const kept = JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 });
    localStorage.setItem(GROUP_RIDE_STORAGE_KEY, kept);
    // On a loop with a workout holding the trainer: the group is not offered, the lap race is.
    await open({ route: LOOP, port: ridePort({ workout: true }) });
    expect(groupSwitch()?.disabled).toBe(true);
    await clickThrough(toggle('Ride a lap race'));
    expect(toggle('Ride a lap race')?.checked).toBe(true);
    await clickThrough(toggle('Ride a lap race'));
    await clickThrough(toggle('Ride against a pacer'));
    expect(toggle('Ride against a pacer')?.checked).toBe(true);
    // The rider never saw the group on, so nothing switched it off on the device.
    expect(localStorage.getItem(GROUP_RIDE_STORAGE_KEY)).toBe(kept);
  });

  it('the draft switched off on this device: the same, with its own sentence', async () => {
    localStorage.setItem(SOLO_DRAFT_STORAGE_KEY, 'off');
    localStorage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({ on: true, targetSpeed: 30 / 3.6, bots: 5 }),
    );
    await open({ port: ridePort() });
    expect(groupSwitch()?.disabled).toBe(true);
    expect(root().textContent).toContain(GROUP_RIDE_UNAVAILABLE_TEXT['draft-off']);
    await clickThrough(rideButton());
    await frames(20);
    expect(seen.frames.every((frame) => frame.raceBots === undefined)).toBe(true);
    expect(facts).toStrictEqual([]);
  });
});

describe('the group ride ends at the finish — the review of PR #3364', () => {
  it('rides in the line to the finish, and on alone past it: no draft, no bots, nothing more kept', async () => {
    const factors = await rideOverTheFinish();
    const distances = seen.frames.map((frame) => frame.state.ride.distance);
    const finish = SHORT.profile.totalDistance;
    expect(distances.at(-1)).toBeGreaterThan(finish + 30);
    // The finish question is asked, and the ride runs on under it (*Keep riding*).
    expect(root().textContent).toContain('End ride');
    // In the line before the finish.
    const before = distances.findIndex((distance) => distance >= finish);
    expect(before).toBeGreaterThan(0);
    expect(Math.min(...factors.slice(0, before))).toBeLessThan(0.7);
    expect(seen.frames[before - 1]?.raceBots).toHaveLength(5);
    // Alone a frame after it, and from then on.
    const after = before + 2;
    expect(new Set(factors.slice(after))).toStrictEqual(new Set([1]));
    expect(seen.frames.slice(after).every((frame) => frame.raceBots === undefined)).toBe(true);
    // The fact the recording keeps is the one the group ended with.
    const kept = facts.length;
    expect(kept).toBeGreaterThan(0);
    await frames(20);
    expect(facts).toHaveLength(kept);
  });
});

describe('the camera shows the line — #3371', () => {
  /**
   * How far behind the drawn rider, along the camera's heading, and how far
   * above them the eye of the camera the renderer was handed stands. The road
   * is level, so above the rider is above the road under the eye.
   */
  function eyeFromRider(frame: Pick<SceneFrame, 'camera' | 'markers'>): {
    readonly back: number;
    readonly up: number;
  } {
    const rider = frame.markers.find((marker) => marker.kind === 'rider');
    if (rider === undefined) throw new Error('no rider on the frame');
    const { eye } = cameraRig(frame.camera);
    return {
      back: (rider.x - eye.x) * frame.camera.headingX + (rider.z - eye.z) * frame.camera.headingZ,
      up: eye.y - rider.y,
    };
  }
  const GROUP_BACK = CAMERA_BEHIND_METRES + GROUP_RIDE_CAMERA.backMetres;
  const GROUP_UP = CAMERA_ABOVE_METRES + GROUP_RIDE_CAMERA.upMetres;

  it('stands the camera back and up from the first drawn frame of a group ride to the last', async () => {
    await ride({ group: true, port: ridePort() }, 40);
    expect(seen.drawn.length).toBeGreaterThan(30);
    for (const frame of seen.drawn) {
      const { back, up } = eyeFromRider(frame);
      expect(back).toBeCloseTo(GROUP_BACK, 1);
      expect(up).toBeCloseTo(GROUP_UP, 1);
    }
  });

  it('keeps the solo camera on the same press without the switch', async () => {
    await ride({ port: ridePort() }, 40);
    expect(seen.drawn.length).toBeGreaterThan(30);
    for (const frame of seen.drawn) {
      const { back, up } = eyeFromRider(frame);
      expect(back).toBeCloseTo(CAMERA_BEHIND_METRES, 1);
      expect(up).toBeCloseTo(CAMERA_ABOVE_METRES, 1);
    }
  });

  it('eases back to the solo camera over a second and a half once the group is gone at the finish', async () => {
    await rideOverTheFinish();
    // The first scene with no bots on it: the group ended a step before.
    const ended = seen.frames.findIndex(
      (frame, index) => index > 0 && frame.raceBots === undefined,
    );
    expect(ended).toBeGreaterThan(0);
    // Every scene after the first was drawn: the first is the one the view
    // prepares where nobody sees it (#547). So the two line up one apart.
    expect(seen.drawn).toHaveLength(seen.frames.length - 1);
    const backs = [Number.NaN, ...seen.drawn.map((frame) => eyeFromRider(frame).back)];
    expect(backs[ended - 1]).toBeCloseTo(GROUP_BACK, 1);
    // Part of the way in, and never a cut: a quarter-second frame moves it a
    // sixth of the way, eased, so no frame moves it more than 1.5 m.
    expect(backs[ended]).toBeLessThan(GROUP_BACK);
    expect(backs[ended]).toBeGreaterThan(CAMERA_BEHIND_METRES + 0.5);
    for (let index = ended; index < ended + 8; index += 1) {
      expect(Math.abs((backs[index] ?? 0) - (backs[index - 1] ?? 0))).toBeLessThan(1.5);
    }
    // Home by 1.5 s, six frames, and there from then on.
    for (const back of backs.slice(ended + 5)) expect(back).toBeCloseTo(CAMERA_BEHIND_METRES, 1);
  });
});

describe('a group the setup cannot make blocks the ride', () => {
  it('says the most the group can average on the route, and starts nothing', async () => {
    await open({ group: true, speed: '90', port: ridePort() });
    const problem = queryAll(root(), '[role="alert"]').find((alert) =>
      (alert.textContent ?? '').startsWith('The group cannot average 90 km/h on this route.'),
    );
    expect(problem).toBeDefined();
    expect(rideButton()?.getAttribute('aria-describedby')).toContain(problem?.id);
    await clickThrough(rideButton());
    expect(seen.simulations).toHaveLength(0);
    expect(rideButton()).toBeDefined();
    // Corrected, the same press rides.
    await typeInto(speedBox() as HTMLInputElement, '30');
    await settle();
    await clickThrough(rideButton());
    await frames(8);
    expect(lastFrame()?.raceBots).toHaveLength(5);
  });
});

describe('a whole group ride with no network — ADR 0101 D-1.2', () => {
  it('rides in the line’s draft with every network primitive refused and no instance port', async () => {
    const refuse = (name: string) =>
      function refused(): never {
        throw new Error(`a group ride reached for ${name}`);
      };
    vi.stubGlobal('fetch', refuse('fetch'));
    vi.stubGlobal('XMLHttpRequest', refuse('XMLHttpRequest'));
    vi.stubGlobal('WebSocket', refuse('WebSocket'));
    vi.stubGlobal('EventSource', refuse('EventSource'));
    // No `tactics`, `aiPacer`, `room` or `rooms` port is handed: there is no instance.
    const factors = await ride({ group: true, port: ridePort() }, 80);
    expect(Math.min(...factors)).toBeLessThan(0.7);
    expect(lastFrame()?.raceBots).toHaveLength(5);
    expect(facts.at(-1)?.log.length ?? 0).toBeGreaterThan(1);
  });
});

describe('the group on the HUD: the role strip and the cue line — #3305', () => {
  /** The cue line as the HUD draws it, label and sentence; `undefined` with none drawn. */
  const cueLine = (): string | undefined => {
    const line = queryAll(root(), '.oyl-hud__pacer-say')[0];
    return line === undefined ? undefined : (line.textContent ?? '').replace(/\s+/g, ' ').trim();
  };
  /** The HUD's one live region, as a screen reader reads it. */
  const region = (): string =>
    (queryAll(root(), '[data-oyl-announcer="hud"]')[0]?.textContent ?? '').trim();

  const REGROUP = 'The group is waiting for you.';
  const announcementsOn = (): void => {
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
  };

  it('shows the place in the line, the gap, the group’s speed now and the average chosen', async () => {
    await ride({ group: true, port: ridePort() }, 20);
    // The rider starts on the last wheel behind the default five bots.
    expect(field('In line')).toMatch(/^6 of 6 Gap \d+\.\d m$/);
    expect(field('Group')).toMatch(/^\d+ km\/h Target average 30$/);
    // No cue yet, and no countdown off the front.
    expect(cueLine()).toBeUndefined();
    expect(field('In line')).not.toContain('Pull');
  });

  it('shows neither on the same ride without the group', async () => {
    await ride({ port: ridePort() }, 20);
    expect(field('In line')).toBeUndefined();
    expect(field('Group')).toBeUndefined();
    expect(cueLine()).toBeUndefined();
  });

  it('puts a cue on the line when it is selected, says it once in the live region, and clears it after its shown time', async () => {
    announcementsOn();
    const rider = easingRider();
    await ride({ group: true, port: ridePort(), read: rider.read }, 20);
    expect(cueLine()).toBeUndefined();
    expect(region()).toBe('');
    // The rider eases off and the line begins waiting for them: the regroup cue.
    rider.ease();
    await untilRegroup();
    expect(cueLine()).toBe(`iGroup ride: ${REGROUP}`);
    expect(region()).toBe(REGROUP);
    // Whatever the ride cues next, the line is empty again within two shown
    // times of quarter-second frames, and each sentence heard was a cue's.
    const heard = new Set<string>([region()]);
    let emptied = false;
    for (let frame = 0; frame < 80 && !emptied; frame += 1) {
      await frames(1);
      heard.add(region());
      emptied = cueLine() === undefined;
    }
    expect(emptied).toBe(true);
    expect([...heard].every((sentence) => !/\d/.test(sentence))).toBe(true);
  });

  it('in Quiet: no cue line; the strip names the role, carries the cue on the frame it is said, and the announcer says it (#3422)', async () => {
    announcementsOn();
    const rider = easingRider();
    await ride({ group: true, coaching: 'quiet', port: ridePort(), read: rider.read }, 20);
    // The strip's place field is labelled with the rider's role: the last wheel, at the press.
    expect(field('In line')).toBeUndefined();
    expect(field('Last wheel')).toMatch(/^6 of 6/);
    seen.offered = [];
    rider.ease();
    let carried: number | undefined;
    let offered: number | undefined;
    for (let frame = 0; frame < 100 && offered === undefined; frame += 1) {
      await frames(1);
      // Never a cue line in Quiet.
      expect(cueLine()).toBeUndefined();
      if (carried === undefined && field('Regrouping') !== undefined) carried = frame;
      if (offered === undefined && seen.offered.includes(REGROUP)) offered = frame;
    }
    // The strip carries the cue from the frame it is offered the announcer,
    // where #3306 requests its sound: never a frame after, nor before.
    expect(offered).toBeDefined();
    expect(carried).toBe(offered);
    // And the announcer said it.
    expect(region()).toBe(REGROUP);
  });

  it('a second Quiet ride in the same screen starts with no cue on its strip, not the last ride’s (#3422)', async () => {
    const rider = easingRider();
    await ride({ group: true, coaching: 'quiet', port: ridePort(), read: rider.read }, 20);
    rider.ease();
    await untilRegroup();
    expect(field('Regrouping')).toBeDefined();
    await clickThrough(
      queryAll<HTMLButtonElement>(root(), 'button').find((button) =>
        (button.textContent ?? '').startsWith('End ride'),
      ),
    );
    await clickThrough(endRideAnswer(document, 'End ride'));
    await settle();
    await clickThrough(rideButton());
    await frames(4);
    expect(field('Regrouping')).toBeUndefined();
    expect(field('Last wheel')).toMatch(/^6 of 6/);
  });

  it('shows the cue with announcements off, and says nothing', async () => {
    const rider = easingRider();
    await ride({ group: true, port: ridePort(), read: rider.read }, 20);
    rider.ease();
    await untilRegroup();
    expect(cueLine()).toBe(`iGroup ride: ${REGROUP}`);
    expect(region()).toBe('');
  });

  it('with no power reading shows dashes on the strip and no cue: the line waits in silence', async () => {
    let live = true;
    await ride({ group: true, port: ridePort(), read: () => sensors(live) }, 20);
    live = false;
    await frames(12);
    expect(facts.at(-1)?.log.at(-1)?.phase).toBe('waiting');
    expect(field('In line')).toMatch(/^— of 6/);
    expect(field('Group')).toMatch(/^— km\/h/);
    expect(field('In line')).not.toMatch(/\d+ of|Gap|Pull/);
    expect(cueLine()).toBeUndefined();
  });
});

/**
 * **The pull-off press and the sit-in choice, through the ride** — #3307,
 * ADR 0101 D-3.7. The named failure is an input the HUD takes and the line
 * never hears: a button, a key and a pad that end no pull.
 *
 * The rider here holds a wheel, which a rider at one power cannot (they have
 * no brake, and drift through the line): each frame's power is chosen from
 * the group's own session as the ride's newest step left it, read by wrapping
 * the real `stepGroupRideSession` and calling nothing on it. A wheel gap
 * behind the member ahead in the line; on the front, the group's speed now,
 * so the rider never fades and only a press can end the pull early.
 */
describe('the pull-off press and the sit-in choice reach the line — #3307', () => {
  /** What `navigator.getGamepads()` lists now. */
  let pads: (PadSnapshot | null)[] = [];

  /** No pad connected, and one line for every ride: the seed `ride-group.ts` draws at the press. */
  function noPadsOneLine(): void {
    pads = [];
    Object.defineProperty(window.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
      <T extends ArrayBufferView>(array: T): T => {
        (array as unknown as Uint32Array)[0] = 7;
        return array;
      },
    );
  }

  function padsAndLineRestored(): void {
    Reflect.deleteProperty(window.navigator, 'getGamepads');
    vi.restoreAllMocks();
  }

  beforeEach(noPadsOneLine);
  afterEach(padsAndLineRestored);

  /** The power that holds the wheel, from the line as the newest step left it. */
  function holdingWatts(): number {
    const session = seen.session;
    if (session === undefined) return RIDER_WATTS;
    const { order } = session.state.rotation;
    const seat = order.indexOf('rider');
    const wheelId = seat === 0 ? undefined : seat > 0 ? order[seat - 1] : order[order.length - 1];
    const wheel = wheelId === undefined ? undefined : session.state.bots[wheelId];
    const { distanceM, speedMps } = session.rider;
    const asked =
      wheel === undefined
        ? 180 + 400 * (session.groupSpeedMps - speedMps)
        : 110 +
          60 * (wheel.distanceM - BOT_TACTIC_WHEEL_GAP_METRES - distanceM) +
          250 * (wheel.speedMps - speedMps);
    return Math.max(0, Math.min(500, asked));
  }

  const holding = (): GameSensors => ({
    rider: { power: watts(holdingWatts()), live: true, paired: true },
    cadence: { value: 90, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  });

  /** One frame, a quarter of a second unless said: every callback waiting, the ride's and the pad's poll. */
  async function pump(ms = FRAME_MS): Promise<void> {
    stillRiding();
    const due = pending;
    if (due.length === 0) throw new Error('the ride asked for no frame');
    pending = [];
    nowMs += ms;
    seen.frame += 1;
    await act(async () => {
      for (const callback of due) callback(nowMs);
      await Promise.resolve();
      await Promise.resolve();
    });
    stillRiding();
  }

  const hudButton = (name: string): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(root(), 'button').find((button) => button.textContent === name);

  async function pressKey(init: KeyboardEventInit): Promise<void> {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, ...init }));
      await Promise.resolve();
    });
  }

  /** What the ride keeps of the line: its newest phase and role, as the recording was handed them. */
  const kept = () => facts.at(-1)?.log.at(-1);

  /**
   * Start a group of three bots and ride, holding the wheel, until the rider
   * is on the front of a steady line; `each` runs before every frame on the
   * way, a decision window each ({@link WINDOW_FRAME_MS}), for at most 400 s
   * of ride, and then one quarter-second frame more. A real frame never ends
   * on a window's boundary, and a press made on one is taken by the decision
   * itself: that frame puts a case's press inside a window again, where the
   * rotation has to hold it for the next decision (the review of PR #4431).
   * Returns the log the recording had been handed by then.
   */
  async function rideToTheFront(each: () => Promise<void> = () => Promise.resolve()) {
    await open({ group: true, size: '3', port: ridePort(), read: holding });
    await clickThrough(rideButton());
    for (let frame = 0; frame < 400; frame += 1) {
      if (seen.session?.role === 'on-front' && seen.session.phase === 'steady') {
        await pump();
        return facts.at(-1)?.log ?? [];
      }
      await each();
      await pump(WINDOW_FRAME_MS);
    }
    throw new Error(`the rider never reached the front: ${JSON.stringify(kept())}`);
  }

  /** Six frames, a second and a half: one decision window, and the frame that hands it the press. */
  async function aWindowOn(): Promise<void> {
    for (let frame = 0; frame < 6; frame += 1) await pump();
  }

  function expectPulledOff(): void {
    // The line itself: changing, the rider aside and drifting back.
    expect(seen.session?.phase).toBe('changing');
    expect(seen.session?.role).toBe('drifting-back');
    expect(seen.session?.state.rotation.aside).toBe('rider');
    // What the recording is handed says the same, and keeps the press, once.
    expect(kept()).toMatchObject({ phase: 'changing', role: 'drifting-back' });
    expect(facts.at(-1)?.presses?.map((each) => each.press)).toStrictEqual(['pull-off']);
    // The rider is drawn a lane to their left, and the button is unavailable again.
    expect(lastFrame()?.steeredLateral).toBe(LANE_OFFSETS_METRES[0]);
    expect(hudButton(PULL_OFF_BUTTON_LABEL)?.getAttribute('aria-disabled')).toBe('true');
  }

  /**
   * An unpressed ride to the front and a decision window on, read as the
   * control case reads it and as the lane-key case compares its pressed ride
   * with. Every ride here starts from the same seed, clock and readings.
   * Ridden once, before every case, on a screen as a case finds it and left
   * as a case leaves it, so the lane-key case rides once in any order and run
   * alone: riding both in it ran past Vitest's 5 s on CI (#3391). The control
   * case rides nothing of its own either (#4233): what it asserts is read
   * here, from the screen, the line and the recording while the ride is
   * mounted. Copies, so nothing ridden after can reach them.
   */
  let unpressed:
    | {
        /** The log the recording had been handed on reaching the front. */
        readonly log: Awaited<ReturnType<typeof rideToTheFront>>;
        /** On reaching the front: whether the HUD's pull-off button is unavailable. */
        readonly pullOffUnavailable: boolean | undefined;
        /** A decision window on, nothing pressed: the line, the recording and the frame drawn. */
        readonly phase: GroupRideSession['phase'] | undefined;
        readonly role: GroupRideSession['role'] | undefined;
        readonly kept: ReturnType<typeof kept>;
        readonly steeredLateral: number | undefined;
        readonly presses: GroupRideFact['presses'];
      }
    | undefined;

  riddenOnce(async () => {
    noPadsOneLine();
    try {
      const log = structuredClone(await rideToTheFront());
      const pullOffUnavailable = hudButton(PULL_OFF_BUTTON_LABEL)?.hasAttribute('aria-disabled');
      await aWindowOn();
      unpressed = structuredClone({
        log,
        pullOffUnavailable,
        phase: seen.session?.phase,
        role: seen.session?.role,
        kept: kept(),
        steeredLateral: lastFrame()?.steeredLateral,
        presses: facts.at(-1)?.presses,
      });
    } finally {
      padsAndLineRestored();
    }
  });

  it('leaves a rider who presses nothing on the front: the control for the three below', () => {
    expect(unpressed).toBeDefined();
    // On the front the button is available, and the rider is drawn in the line's lane.
    expect(unpressed?.pullOffUnavailable).toBe(false);
    expect(unpressed?.phase).toBe('steady');
    expect(unpressed?.role).toBe('on-front');
    expect(unpressed?.kept).toMatchObject({ phase: 'steady', role: 'on-front' });
    expect(unpressed?.steeredLateral).toBe(0);
    expect(unpressed?.presses).toBeUndefined();
  });

  it('ends the pull on the lane key toward the pull-off side, and hears no key off the front', async () => {
    expect(unpressed).toBeDefined();
    // The same line again, the key pressed before every frame in every role but on-front…
    const roles = new Set<string>();
    const pressed = await rideToTheFront(() => {
      const role = seen.session?.role ?? 'last-wheel';
      if (role === 'on-front') return Promise.resolve();
      roles.add(role);
      return pressKey({ key: 'a' });
    });
    // …is the unpressed ride: no rotation started, no order changed, the lane never moved.
    expect(roles.has('second-wheel')).toBe(true);
    expect(pressed.length).toBeGreaterThan(4);
    expect(pressed).toStrictEqual(unpressed?.log);
    expect(seen.frames.every((frame) => (frame.steeredLateral ?? 0) === 0)).toBe(true);

    // Held on the front: one press, and its repeats.
    await pressKey({ key: 'a' });
    for (let repeat = 0; repeat < 20; repeat += 1) await pressKey({ key: 'a', repeat: true });
    await aWindowOn();
    expectPulledOff();
  });

  it('ends the pull on the HUD’s button, pressed 20 times', async () => {
    await rideToTheFront();
    for (let press = 0; press < 20; press += 1) {
      await act(async () => {
        hudButton(PULL_OFF_BUTTON_LABEL)?.click();
        await Promise.resolve();
      });
    }
    await aWindowOn();
    expectPulledOff();
  });

  it('ends the pull on a gamepad’s button', async () => {
    await rideToTheFront();
    // A standard pad's A, the button a lap race uses its item on.
    pads = [
      {
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: index === 0 })),
      },
    ];
    await act(async () => {
      window.dispatchEvent(new Event('gamepadconnected'));
      await Promise.resolve();
    });
    await aWindowOn();
    expectPulledOff();
  });

  it('sits the rider in from the HUD’s toggle, and takes them out of it again', async () => {
    await open({ group: true, size: '3', port: ridePort(), read: holding });
    await clickThrough(rideButton());
    for (let frame = 0; frame < 8; frame += 1) await pump();
    expect(seen.session?.sittingIn).toBe(false);
    expect(hudButton(SIT_IN_BUTTON_LABEL)?.getAttribute('aria-pressed')).toBe('false');

    await clickThrough(hudButton(SIT_IN_BUTTON_LABEL));
    // Drawn at once, before the ride's next frame.
    expect(hudButton(SIT_IN_BUTTON_LABEL)?.getAttribute('aria-pressed')).toBe('true');
    for (let frame = 0; frame < 8; frame += 1) await pump();
    // The line heard it: the rider's role is the choice's, and the recording is handed it.
    expect(seen.session?.sittingIn).toBe(true);
    expect(seen.session?.role).toBe('sitting-in');
    expect(kept()?.role).toBe('sitting-in');

    await clickThrough(hudButton(SIT_IN_BUTTON_LABEL));
    expect(hudButton(SIT_IN_BUTTON_LABEL)?.getAttribute('aria-pressed')).toBe('false');
    for (let frame = 0; frame < 8; frame += 1) await pump();
    expect(seen.session?.role).not.toBe('sitting-in');
    expect(kept()?.role).not.toBe('sitting-in');
    // Both choices are kept with the ride, in order, each at its ride time:
    // eight frames a choice, and the ride's first frame runs no step.
    expect(facts.at(-1)?.presses).toStrictEqual([
      { at: 1.75, press: 'sit-in' },
      { at: 3.75, press: 'sit-out' },
    ]);
  });

  it('shows neither control on a ride with no group', async () => {
    await ride({ port: ridePort() }, 8);
    expect(hudButton('End ride')).toBeDefined();
    expect(hudButton(PULL_OFF_BUTTON_LABEL)).toBeUndefined();
    expect(hudButton(SIT_IN_BUTTON_LABEL)).toBeUndefined();
    expect(pullStep(PULL_LONGER_LABEL)).toBeUndefined();
  });

  /** A pull-length button of the HUD, by its accessible name (#3631). */
  const pullStep = (name: string): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(root(), 'button').find(
      (button) => button.getAttribute('aria-label') === name,
    );
  /** The length the control shows. */
  const pullShown = (): string =>
    (queryAll(root(), '.oyl-hud__pull-length-now')[0]?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  /** The HUD's one live region, as a screen reader reads it. */
  const heard = (): string =>
    (queryAll(root(), '[data-oyl-announcer="hud"]')[0]?.textContent ?? '').trim();

  it('#3631: the rider sets their pull length from the HUD: the line takes it, the ride keeps it, and it is said once in the live region', async () => {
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
    // Holding the wheel, until the end of the case, where the rider stops pedalling
    // so that the line waits for them. Not a pause: since #3635 a paused ride
    // freezes the group, and a frozen group says nothing.
    let easing = false;
    await open({
      group: true,
      size: '3',
      port: ridePort(),
      read: () => (easing ? sensors(true, 0) : holding()),
    });
    await clickThrough(rideButton());
    for (let frame = 0; frame < 8; frame += 1) await pump();
    expect(seen.session?.riderPullSeconds).toBe(30);
    expect(pullShown()).toBe('Pull length 30 s');
    // The length the ride begins with is not news.
    expect(heard()).not.toContain('Pull length');

    await clickThrough(pullStep(PULL_LONGER_LABEL));
    // Drawn at once, before the ride's next frame.
    expect(pullShown()).toBe('Pull length 40 s');
    // The region says it on the ride's next frame.
    await pump();
    expect(heard()).toBe('Pull length 40 seconds.');
    expect(seen.session?.riderPullSeconds).toBe(40);

    // Three presses on the frames after, inside the announcer's window: each waits for
    // the window and the newest takes its place. One sentence, the length they ended on.
    await clickThrough(pullStep(PULL_SHORTER_LABEL));
    await pump();
    await clickThrough(pullStep(PULL_SHORTER_LABEL));
    await pump();
    await clickThrough(pullStep(PULL_SHORTER_LABEL));
    expect(pullShown()).toBe('Pull length 10 s');
    expect(pullStep(PULL_SHORTER_LABEL)?.getAttribute('aria-disabled')).toBe('true');
    await pump();
    // Not said yet: the last sentence was three frames ago.
    expect(heard()).toBe('Pull length 40 seconds.');
    const said = new Set<string>();
    for (let frame = 0; frame < 24; frame += 1) {
      await pump();
      said.add(heard());
    }
    expect(heard()).toBe('Pull length 10 seconds.');
    expect([...said].filter((sentence) => /Pull length (20|30)/.test(sentence))).toEqual([]);
    // The session holds it, and the rotation has taken it.
    expect(seen.session?.riderPullSeconds).toBe(10);
    expect(seen.session?.state.rotation.riderPullMs).toBe(10_000);

    // Every length chosen is kept with the ride, in order, each at its ride time.
    expect(facts.at(-1)?.presses).toStrictEqual([
      { at: 1.75, press: 'pull-length', seconds: 40 },
      { at: 2, press: 'pull-length', seconds: 30 },
      { at: 2.25, press: 'pull-length', seconds: 20 },
      { at: 2.5, press: 'pull-length', seconds: 10 },
    ]);

    // Offered once: a cue selected later is said, and the length does not come back over it.
    easing = true;
    for (let frame = 0; frame < 160 && seen.session?.cue?.kind !== 'regroup'; frame += 1) {
      await pump();
    }
    expect(seen.session?.cue?.kind).toBe('regroup');
    for (let frame = 0; frame < 4; frame += 1) await pump();
    expect(heard()).toBe('The group is waiting for you.');
  });

  it('#3631: a second ride in the same mount begins at 30 s and says nothing of it', async () => {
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
    await open({ group: true, size: '3', port: ridePort(), read: holding });
    await clickThrough(rideButton());
    for (let frame = 0; frame < 8; frame += 1) await pump();
    // The first ride ends on 60 s, said.
    for (let press = 0; press < 3; press += 1) await clickThrough(pullStep(PULL_LONGER_LABEL));
    for (let frame = 0; frame < 16; frame += 1) await pump();
    expect(seen.session?.riderPullSeconds).toBe(60);
    expect(heard()).toBe('Pull length 60 seconds.');
    // End it, and ride again without leaving the screen.
    await clickThrough(
      queryAll<HTMLButtonElement>(root(), 'button').find((button) =>
        (button.textContent ?? '').startsWith('End ride'),
      ),
    );
    await clickThrough(endRideAnswer(document, 'End ride'));
    await settle();
    await clickThrough(rideButton());
    const said = new Set<string>();
    for (let frame = 0; frame < 24; frame += 1) {
      await pump();
      said.add(heard());
    }
    // The new ride's own length, drawn, and not read out as if the rider had chosen it.
    expect(seen.session?.riderPullSeconds).toBe(30);
    expect(pullShown()).toBe('Pull length 30 s');
    expect([...said].filter((sentence) => sentence.includes('Pull length 30'))).toEqual([]);
  });

  it('#3631: a pad’s D-pad steps the pull length through the ride', async () => {
    await open({ group: true, size: '3', port: ridePort(), read: holding });
    await clickThrough(rideButton());
    for (let frame = 0; frame < 8; frame += 1) await pump();
    const held = (down: readonly number[]): PadSnapshot => ({
      connected: true,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: down.includes(index) })),
    });
    pads = [held([12])];
    await act(async () => {
      window.dispatchEvent(new Event('gamepadconnected'));
      await Promise.resolve();
    });
    for (let frame = 0; frame < 6; frame += 1) await pump();
    pads = [held([])];
    for (let frame = 0; frame < 4; frame += 1) await pump();
    // Held for six frames: one step.
    expect(seen.session?.riderPullSeconds).toBe(40);
    expect(pullShown()).toBe('Pull length 40 s');
    expect(seen.session?.presses.map(({ press }) => press)).toStrictEqual(['pull-length']);
  });
});

/**
 * **A distinct sound for each cue kind, through the ride** — #3306, ADR 0101
 * D-5. The real `GameView`, the real *Ride*, and the port double of
 * `audio-testing.ts` handed in as the ride's sounds, read against every cue
 * the group's real steps selected (by wrapping `stepGroupRideSession` and
 * calling nothing on it). `cue-sounds.test.ts` holds the table, the notes, a
 * scripted rotation and the quiet mark.
 *
 * A cue selected by one frame's steps is offered on the next frame, where its
 * sentence goes to the announcer and its sound to the port; so the sounds
 * owed after a run are those of every cue selected before its last frame.
 */
describe('the group ride’s cue sounds through the ride — #3306', () => {
  const soundsOn = (muted = false): void => {
    localStorage.setItem(CUES_STORAGE_KEY, JSON.stringify({ enabled: true, volume: 0.5, muted }));
  };
  const groupSounds = (calls: readonly RecordedCall[]): string[] =>
    calls.flatMap((call) =>
      call.kind === 'playCue' && call.cue.startsWith('group-') ? [call.cue] : [],
    );
  /** Leave the ride: the screen unmounts, as the ride's end releases its sounds. */
  const leave = (): void => {
    mounted?.unmount();
    mounted = undefined;
  };
  const owed = (): string[] =>
    seen.selected
      .filter((each) => each.frame < seen.frame)
      .map((each) => GROUP_RIDE_CUE_SOUND[each.kind]);

  /**
   * How long a ride that cues rides on at most once the line has waited and
   * the rider pedals again, frames of a second: 2 min. It rides until a second
   * kind of cue is selected, and a frame more so it is owed: a fixed 25 s until
   * #3633, when the line at its real length took from 35 s to over a minute,
   * from one run to the next, to the rider's next cue.
   */
  const CUED_RIDE_FRAMES_MOST = 120;
  /** The frames a ride that cues rides on its wheel before the rider eases off: 5 s. */
  const CUED_RIDE_LEAD_FRAMES = 6;

  /**
   * A ride that cues: on a wheel, then the rider eases off so the line waits
   * for them, and on until a second kind of cue. How many frames it rode once
   * the rider had eased off.
   *
   * **In frames of a second** ({@link WINDOW_FRAME_MS}, #4432): a cue selected
   * by one frame's steps is offered on the next frame whatever a frame's
   * length, and no case here reads the frames between. In quarter-second
   * frames it was 200 to 260 frames, 2.9 to 4.0 s of a case's 5 s under
   * coverage on CI, and the case that rode it twice timed out there.
   */
  async function cuedRide(setup: Setup): Promise<number> {
    const rider = easingRider();
    await ride(
      { group: true, port: ridePort(), read: rider.read, ...setup },
      CUED_RIDE_LEAD_FRAMES,
      WINDOW_FRAME_MS,
    );
    rider.ease();
    let ridden = await untilRegroup(30, WINDOW_FRAME_MS);
    rider.pedal();
    for (
      let on = 0;
      on < CUED_RIDE_FRAMES_MOST && new Set(seen.selected.map((each) => each.kind)).size < 2;
      on += 1
    ) {
      await frames(1, WINDOW_FRAME_MS);
      ridden += 1;
    }
    await frames(1, WINDOW_FRAME_MS);
    return ridden + 1;
  }

  it('with sounds off: zero calls on the port across a ride that cues', async () => {
    const output = recordingOutput();
    await cuedRide({ sounds: output });
    expect(owed().length).toBeGreaterThan(0);
    expect(output.calls).toEqual([]);
  });

  it('muted: nothing on the port after the press’s own resume', async () => {
    soundsOn(true);
    const output = recordingOutput();
    await cuedRide({ sounds: output });
    expect(owed().length).toBeGreaterThan(0);
    expect(output.calls).toEqual([{ kind: 'resume' }]);
  });

  it('the ride not started: zero calls, with the group and the sounds on at the picker', async () => {
    soundsOn();
    const output = recordingOutput();
    await open({ group: true, port: ridePort(), sounds: output });
    await frames(40);
    expect(output.calls).toEqual([]);
  });

  it('no power reading: no cue is selected and no sound plays while it is gone', async () => {
    soundsOn();
    const output = recordingOutput();
    let live = true;
    await ride({ group: true, port: ridePort(), read: () => sensors(live), sounds: output }, 20);
    live = false;
    const lostAt = { calls: output.calls.length, selected: seen.selected.length };
    await frames(80);
    expect(facts.at(-1)?.log.at(-1)?.phase).toBe('waiting');
    expect(seen.selected.slice(lostAt.selected)).toEqual([]);
    expect(output.calls.slice(lostAt.calls)).toEqual([]);
  });

  it('plays a cue’s sound when a higher-ranked sentence takes its window, and the sentence is dropped', async () => {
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
    soundsOn();
    const output = recordingOutput();
    const rider = easingRider();
    // "The ride may stop with the screen off" (rank 5b, above the cue's 5d′)
    // becomes due on the very frame the regroup cue is offered: the frame
    // after the steps that selected it.
    const port = ridePort({ mayStop: () => seen.session?.cue?.kind === 'regroup' });
    await ride({ group: true, port, sounds: output, read: rider.read }, 20);
    const before = groupSounds(output.calls).length;
    rider.ease();
    let frame = 0;
    while (!groupSounds(output.calls).includes('group-regroup') && frame < 100) {
      await frames(1);
      frame += 1;
    }
    expect(groupSounds(output.calls).slice(before)).toEqual(['group-regroup']);
    const region = (): string =>
      (queryAll(root(), '[data-oyl-announcer="hud"]')[0]?.textContent ?? '').trim();
    const cueLine = (): string =>
      (queryAll(root(), '.oyl-hud__pacer-say')[0]?.textContent ?? '').replace(/\s+/g, ' ').trim();
    expect(region()).toBe(RIDE_MAY_STOP_SPOKEN);
    expect(cueLine()).toBe(`iGroup ride: ${GROUP_RIDE_CUE_TEXT.regroup}`);
    // Dropped, not queued: the regroup sentence never reaches the region.
    for (let more = 0; more < 20; more += 1) {
      await frames(1);
      expect(region()).not.toContain(GROUP_RIDE_CUE_TEXT.regroup);
    }
  });

  it('in Quiet (#3422), with no cue line, each cue still offered plays its sound', async () => {
    soundsOn();
    const output = recordingOutput();
    await cuedRide({ coaching: 'quiet', sounds: output });
    expect(seen.session?.cues.level).toBe('quiet');
    expect(queryAll(root(), '.oyl-hud__pacer-say')).toHaveLength(0);
    expect(owed().length).toBeGreaterThan(0);
    expect(groupSounds(output.calls)).toEqual(owed());
  });

  it('plays its step’s sound for each walkthrough line (#3486), on the frame it is offered', async () => {
    soundsOn();
    const output = recordingOutput();
    await open({ group: true, port: ridePort(), sounds: output });
    seen.offered = [];
    const showMe = queryAll<HTMLButtonElement>(root(), 'button').find(
      (each) => each.textContent === GROUP_WALKTHROUGH_OFFER_TEXT.show,
    );
    await clickThrough(showMe);
    await frames(60);
    // Show me is the press: the sounds began, and the walkthrough's line was offered.
    expect(output.calls[0]).toEqual({ kind: 'resume' });
    expect(seen.offered).toContain(GROUP_RIDE_WALKTHROUGH_TEXT['hold-wheel']);
    // Every line offered sounded once, in order: a step's sound, or a cue's.
    const soundOf = new Map<string, string>([
      ...Object.entries(GROUP_RIDE_CUE_TEXT).map(
        ([kind, text]) => [text, GROUP_RIDE_CUE_SOUND[kind as CueKind]] as const,
      ),
      ...Object.entries(GROUP_RIDE_WALKTHROUGH_TEXT).map(
        ([step, text]) =>
          [
            text,
            GROUP_RIDE_WALKTHROUGH_SOUND[step as keyof typeof GROUP_RIDE_WALKTHROUGH_SOUND],
          ] as const,
      ),
    ]);
    expect(groupSounds(output.calls)[0]).toBe('group-hold-place');
    expect(groupSounds(output.calls)).toEqual(seen.offered.map((text) => soundOf.get(text)));
  });

  describe('one ride that cues, the sounds on', () => {
    /**
     * One ride that cues with the sounds on, read as the first case here reads
     * it and as the second compares its ride without the group with (#4432).
     * Ridden once, before the two ({@link riddenOnce}): the second rode it a
     * second time, and both rides in one case were over 5 s on CI. Copies, so
     * nothing ridden after can reach them. A describe of their own, so a ride
     * that fails here fails the two cases that read it and no other (the
     * review of PR #4475).
     */
    let cued:
      | {
          /** The kinds of cue the group's steps selected, in order. */
          readonly kinds: readonly CueKind[];
          /** The sounds owed when the ride's last frame had run. */
          readonly owed: readonly string[];
          /** The port's calls by then, the screen still mounted. */
          readonly calls: readonly RecordedCall[];
          /** And once the ride was left, so its end is among them. */
          readonly left: readonly RecordedCall[];
          /** The frames it rode once the rider had eased off. */
          readonly ridden: number;
        }
      | undefined;

    riddenOnce(async () => {
      soundsOn();
      const output = recordingOutput();
      const ridden = await cuedRide({ sounds: output });
      const riding = {
        kinds: seen.selected.map((each) => each.kind),
        owed: owed(),
        calls: [...output.calls],
      };
      leave();
      cued = structuredClone({ ...riding, left: [...output.calls], ridden });
    });

    it('plays one sound per selected cue, in order, each its kind’s, with announcements off', () => {
      expect(cued).toBeDefined();
      // More than one kind, so the order is a claim.
      expect(new Set(cued?.kinds).size).toBeGreaterThanOrEqual(2);
      expect(cued?.owed.length).toBeGreaterThanOrEqual(2);
      // Announcements are off (`freshScreen`): no sentence is said, and every sound plays.
      expect(groupSounds(cued?.calls ?? [])).toEqual(cued?.owed);
      expect(
        cued?.calls.every((call) => call.kind !== 'playCue' || call.gain === RIDE_CUE_LEVEL),
      ).toBe(true);
    });

    it('leaves the port’s other calls as they are: the same ride without the group makes the same ones', async () => {
      // The ride with the group is the one ridden before this describe's cases ({@link cued}).
      const withGroup = cued?.left ?? [];
      expect(cued).toBeDefined();
      expect(groupSounds(withGroup).length).toBeGreaterThan(0);
      // The same ride on a device that never switched the group on: the same
      // clock, the same frames, the rider easing off on the same one.
      soundsOn();
      const alone = recordingOutput();
      const rider = easingRider();
      await ride(
        { port: ridePort(), sounds: alone, read: rider.read },
        CUED_RIDE_LEAD_FRAMES,
        WINDOW_FRAME_MS,
      );
      rider.ease();
      await frames(cued?.ridden ?? 0, WINDOW_FRAME_MS);
      expect(field('In line'), 'the second ride rode with no group').toBeUndefined();
      // Both rides left, so each one's end is in its calls too.
      leave();
      const others = (calls: readonly RecordedCall[]): RecordedCall[] =>
        calls.filter((call) => call.kind !== 'playCue' || !call.cue.startsWith('group-'));
      expect(others(withGroup)).toEqual(others(alone.calls));
      expect(groupSounds(alone.calls)).toEqual([]);
      // No tone on either: a ride with no workout holds no target.
      expect(withGroup.filter((call) => call.kind === 'startTone')).toEqual([]);
    });
  });
});

describe('a rider who rides off the front is told why — #3493', () => {
  beforeEach(() => {
    // One line for every run: the seed `ride-group.ts` draws at the press.
    // Which bot pulls off as the rider comes back, and whether it latches on
    // behind them (#3498's rule 3), turns on the line's strengths.
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
      <T extends ArrayBufferView>(array: T): T => {
        (array as unknown as Uint32Array)[0] = 7;
        return array;
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const hudButton = (name: string): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(root(), 'button').find((button) => button.textContent === name);
  /** The cue line's sentence, label and glyph aside; `undefined` with none drawn. */
  const cueSentence = (): string | undefined => {
    const line = queryAll(root(), '.oyl-hud__pacer-say')[0];
    return line === undefined ? undefined : (line.textContent ?? '').replace(/\s+/g, ' ').trim();
  };
  /** What the pull-off button's description says, as a screen reader reads it. */
  const pullOffReason = (): string =>
    (hudButton(PULL_OFF_BUTTON_LABEL)?.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');

  it('in Quiet: Ahead on the strip, the sentence on the cue line and the button’s reason; the seat again once back in the line', async () => {
    let riderWatts = 600;
    await open({
      group: true,
      size: '3',
      coaching: 'quiet',
      port: ridePort(),
      read: () => ({ ...sensors(), rider: { power: watts(riderWatts), live: true, paired: true } }),
    });
    await clickThrough(rideButton());
    // Hard from the gun: past the whole line, the seat given up. Since #3498 a
    // rider who rides past the front takes it, and *Your pull* is said; held
    // clear of every bot and riding away for 3 s, that is a real break, and
    // the role is off the front. In frames of a second, as the ride back to
    // the line below is: no case reads the frames of either, and the ride back
    // alone was about 170 quarter-second frames (#4432).
    for (let frame = 0; frame < 300 && seen.session?.role !== 'off-the-front'; frame += 1) {
      await frames(1, WINDOW_FRAME_MS);
    }
    expect(seen.session?.role).toBe('off-the-front');
    // The break re-seats the rider at the back of the rotation's order, once (#3498).
    expect(seen.session?.state.rotation.order.at(-1)).toBe('rider');
    // Still away: Quiet's place field carries the pull's cue word for its
    // shown time (GROUP_RIDE_CUE_SHOWN_SECONDS), then reads *In line*: Ahead.
    for (let frame = 0; frame < 240 && field('In line') === undefined; frame += 1) {
      await frames(1);
    }
    expect(seen.session?.role).toBe('off-the-front');
    expect(field('In line')).toBe('Ahead');
    expect(cueSentence()).toBe(`iGroup ride: ${GROUP_RIDE_AHEAD_SENTENCE}`);
    expect(hudButton(PULL_OFF_BUTTON_LABEL)?.getAttribute('aria-disabled')).toBe('true');
    expect(pullOffReason()).toBe(PULL_OFF_AHEAD_SENTENCE);
    // Easing back in: the line comes up to the rider, who is seated again.
    riderWatts = 60;
    for (let frame = 0; frame < 600 && seen.session?.role === 'off-the-front'; frame += 1) {
      await frames(1, WINDOW_FRAME_MS);
    }
    expect(seen.session?.role).not.toBe('off-the-front');
    // The HUD draws on the frame after the step (#3633: the line at its real
    // length seats the rider on its last wheel at once, with no latching between).
    await frames(1);
    // Seated again. *In line* reads the place as it is drawn (#3501), the back
    // once the line is past. The order is not asserted here: a bot pulling off
    // as the rider comes back latches on behind them when they are the line's
    // last wheel (#3498's rule 3), so the back of the order may be that bot.
    const of = String(seen.session?.state.rotation.line.length);
    const place = (): string => {
      // Quiet labels the field with the role again: the strip's first field, whatever its label.
      const term = queryAll(root(), '.oyl-hud__field--group-ride dt')[0]?.textContent ?? '';
      return field(term) ?? '';
    };
    for (let frame = 0; frame < 240 && !place().startsWith(`${of} of ${of}`); frame += 1) {
      await frames(1);
    }
    expect(place()).toMatch(new RegExp(`^${of} of ${of}`));
    expect(cueSentence() ?? '').not.toContain(GROUP_RIDE_AHEAD_SENTENCE);
    expect(pullOffReason()).not.toContain(PULL_OFF_AHEAD_SENTENCE);
  });
});

describe('the first-ride walkthrough, offered on Your ride and kept as seen — #3425', () => {
  const button = (text: string): HTMLButtonElement | undefined =>
    queryAll<HTMLButtonElement>(root(), 'button').find((each) => each.textContent === text);
  const showMe = (): HTMLButtonElement | undefined => button(GROUP_WALKTHROUGH_OFFER_TEXT.show);
  const skip = (): HTMLButtonElement | undefined => button(GROUP_WALKTHROUGH_OFFER_TEXT.skip);
  /** What the device kept of the setup, as it was written. */
  const kept = (): { readonly walkthroughSeen?: unknown; readonly on?: unknown } =>
    JSON.parse(localStorage.getItem(GROUP_RIDE_STORAGE_KEY) ?? '{}') as {
      walkthroughSeen?: unknown;
    };
  /** Leave the screen and open it again, as a reload does: the device's setup read afresh. */
  async function reload(): Promise<void> {
    mounted?.unmount();
    mounted = undefined;
    await open({ port: ridePort() });
  }

  it('is offered with Skip the first time the group is switched on, and not before', async () => {
    await open({ port: ridePort() });
    expect(showMe()).toBeUndefined();
    await clickThrough(groupSwitch());
    expect(showMe()).toBeDefined();
    expect(skip()).toBeDefined();
    expect(root().textContent).toContain(GROUP_WALKTHROUGH_OFFER_TEXT.prompt);
  });

  it('Skip keeps it seen: a reload offers it only from the setup’s own entry', async () => {
    await open({ group: true, port: ridePort() });
    await clickThrough(skip());
    expect(skip()).toBeUndefined();
    expect(showMe()).toBeDefined();
    expect(kept().walkthroughSeen).toBe(true);
    // A speed changed after keeps the answer: the setup is written whole.
    await typeInto(speedBox() as HTMLInputElement, '28');
    await settle();
    expect(kept().walkthroughSeen).toBe(true);
    await reload();
    expect(groupSwitch()?.checked).toBe(true);
    expect(skip()).toBeUndefined();
    expect(root().textContent).not.toContain(GROUP_WALKTHROUGH_OFFER_TEXT.prompt);
    expect(showMe()).toBeDefined();
  });

  it('is never forced: Ride rides the group chosen, with no walkthrough, and leaves it offered', async () => {
    await ride({ group: true, port: ridePort() }, 8);
    // #3422: the chooser names the coaching, so the choice carries it; #3700: and the pull.
    expect(seen.session?.choice).toStrictEqual({
      targetSpeed: 30 / 3.6,
      bots: 5,
      level: 'learn',
      fade: true,
      riderPullSeconds: 30,
    });
    expect(seen.session?.walkthrough).toBeUndefined();
    expect(facts.at(-1)).not.toHaveProperty('walkthrough');
    expect(kept().walkthroughSeen).toBe(false);
  });

  it('Show me keeps the walkthrough’s own 15 s pull, whatever pull the setup has chosen (#3700)', async () => {
    await open({ group: true, port: ridePort() });
    await chooseOption(pullSelect() as HTMLSelectElement, '90');
    await settle();
    await clickThrough(showMe());
    await frames(8);
    expect(seen.session?.choice.walkthrough).toBe(true);
    expect(seen.session?.riderPullSeconds).toBe(15);
    expect(facts.at(-1)).not.toHaveProperty('riderPullSeconds');
    // The setup still holds the rider's own, for their next ride.
    expect(kept()).toMatchObject({ riderPullSeconds: 90 });
  });

  it('Show me rides it: three bots at its speed, its first step on the cue line, kept as one with the ride', async () => {
    await open({ group: true, port: ridePort() });
    await clickThrough(showMe());
    await frames(8);
    // #3486: handed on at Learn with the setup's fade, to the setup's 30 km/h.
    expect(seen.session?.choice).toStrictEqual({
      targetSpeed: GROUP_WALKTHROUGH_FALLBACK_SPEED,
      bots: 3,
      walkthrough: true,
      level: 'learn',
      fade: true,
      chosenSpeed: 30 / 3.6,
    });
    expect(seen.session?.botIds).toHaveLength(3);
    expect(root().textContent).toContain(GROUP_RIDE_WALKTHROUGH_TEXT['hold-wheel']);
    expect(facts.at(-1)?.walkthrough).toBe(true);
    // Started is not seen: only Skip and the end are.
    expect(kept().walkthroughSeen).toBe(false);
  });

  it('rides at 85 % of the speed suggested from the rider’s own pace (#3423), not the fallback', async () => {
    // 0.9 × 30 km/h = 27 km/h suggested, so the walkthrough rides 0.85 × 27 km/h.
    await open({ group: true, port: ridePort(), soloPace: 30 / 3.6 });
    await clickThrough(showMe());
    await frames(2);
    expect(seen.session?.choice).toStrictEqual({
      targetSpeed: 0.85 * (27 / 3.6),
      bots: 3,
      walkthrough: true,
      level: 'learn',
      fade: true,
      chosenSpeed: 30 / 3.6,
    });
  });

  it('ridden to its end keeps it seen: a reload offers it only from the setup’s own entry', async () => {
    await open({ group: true, port: ridePort() });
    await clickThrough(showMe());
    await frames(2);
    expect(kept().walkthroughSeen).toBe(false);
    seen.completeWalkthrough = true;
    await frames(4);
    expect(seen.session?.walkthrough?.ended).toBe('completed');
    expect(root().textContent).toContain(GROUP_RIDE_WALKTHROUGH_TEXT.done);
    expect(kept().walkthroughSeen).toBe(true);
    // #3486: and the ride carries on at the speed chosen in the setup, solved
    // by the ride's own planner and kept with the ride.
    for (
      let frame = 0;
      frame < 40 && seen.session?.road.plan.targetSpeed !== 30 / 3.6;
      frame += 1
    ) {
      await frames(1);
    }
    expect(seen.session?.road.plan.targetSpeed).toBe(30 / 3.6);
    expect(facts.at(-1)?.presses?.at(-1)).toMatchObject({
      press: 'chosen-speed',
      targetSpeed: 30 / 3.6,
    });
    seen.completeWalkthrough = false;
    await reload();
    expect(skip()).toBeUndefined();
    expect(showMe()).toBeDefined();
  });
});
