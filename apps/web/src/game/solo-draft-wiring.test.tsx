// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #2425 through the real game: a SOLO ride behind the bot pacer and the
 * rider's own ghost, driven through the real `GameView`, the real picker and
 * the real `GameSimulation`, and read back off the rendered HUD, its announcer
 * region and what the game hands the ride controller — never off a store.
 *
 * ADR 0066: the Draft field shows the solo `k` with the device's switch on
 * and the display preference on (D-6, R-13), the solo draft is never spoken
 * (D-5.5), "Your best" says *"with its draft"* after a drafted attempt (D-5.1),
 * and another rider's ghost gives no draft (D-3). The doubles are the store
 * behind `GamePort`, the GL context behind `GameRenderer` and the clock.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  buildGhostTrack,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  watts,
  type GhostTrack,
  type RouteProfile,
  type RoutePoint,
  type Seconds,
} from '@onyourleft/domain';

import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { endRideAnswer } from './end-ride-testing';
import { GameView, type GamePort, type RidableRoute, type RiderGhostLoad } from './GameView';
import type { GameRenderer } from './port';
import { DRAFT_READING_STORAGE_KEY } from './draft-preference';
import type { GhostOutcome } from './ghost-outcome';
import { ANNOUNCEMENTS_STORAGE_KEY } from './hud/announce-preference';
import { SOLO_DRAFT_STORAGE_KEY } from './solo-draft-preference';
import { draftedRide, type SoloDraftState } from './solo-draft';
import type { LapRaceChoice } from './lap-race/choice';
import { LAP_RACE_COUNTDOWN_MS } from './lap-race/ride-race';
import { circuitRoute } from './route-fixtures-testing';
import type { createGradientSession } from './gradient';
import type { SimulationParameters } from '@onyourleft/sensors/protocol';
import {
  gameTrainerPortOver,
  NO_GAME_TRAINER,
  type GameTrainerPort,
  type GradientTrainer,
} from './trainer-port';

/** The ride's odometer at each frame the game drew, read from the simulation's own state. */
const odometers = vi.hoisted((): number[] => []);
vi.mock('./scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scene')>();
  return {
    ...actual,
    sceneFrame: (...args: Parameters<typeof actual.sceneFrame>) => {
      odometers.push(args[0].state.ride.distance);
      return actual.sceneFrame(...args);
    },
  };
});

/**
 * Each gradient session the game made, with the route it was made over and
 * every `sample(at, distance, bounded)` the ride called it with — #2520, so
 * the samples can be replayed through a fresh real session. `real` is the
 * unwrapped `createGradientSession`, for that replay.
 */
const gradients = vi.hoisted(() => ({
  sessions: [] as {
    readonly profile: RouteProfile;
    readonly samples: (readonly [at: Seconds, distance: number, bounded: boolean | undefined])[];
  }[],
  real: undefined as typeof createGradientSession | undefined,
}));
vi.mock('./gradient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./gradient')>();
  gradients.real = actual.createGradientSession;
  return {
    ...actual,
    createGradientSession: (...args: Parameters<typeof actual.createGradientSession>) => {
      const session = actual.createGradientSession(...args);
      const made = {
        profile: args[0].profile,
        samples: [] as (typeof gradients.sessions)[0]['samples'],
      };
      gradients.sessions.push(made);
      return {
        ...session,
        sample: (at: Parameters<typeof session.sample>[0], distance: number, bounded?: boolean) => {
          made.samples.push([at, distance, bounded]);
          session.sample(at, distance, bounded);
        },
      };
    },
  };
});

/** Five level kilometres, with one attempt on it so a ghost can be raced. */
function levelRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 500; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return { id: 'route-level', name: 'Level', profile: routeProfile(points), attempts: 1 };
}

/**
 * An attempt that rides away from the line as a rider does, then holds about
 * 9.5 m/s for half a minute: close enough ahead to sit in.
 */
const STEADY_GHOST: GhostTrack = buildGhostTrack({
  elapsedSeconds: [0, 4, 8, 38],
  distanceMetres: [0, 10, 40, 325],
});

/**
 * The frames a ride past the end of {@link STEADY_GHOST} takes: **180**, 45 s.
 * The attempt held its pace for a minute and the rides were 300 frames until
 * #4701, 4.8 s of a test's 5 s under coverage on CI.
 */
const PAST_THE_GHOST_FRAMES = 180;

/** An attempt that stopped forty metres up the road after four seconds. */
const SHORT_GHOST: GhostTrack = buildGhostTrack({
  elapsedSeconds: [0, 4],
  distanceMetres: [0, 40],
});

function pedallingPort(
  route: RidableRoute,
  ghost?: RiderGhostLoad,
  own: GhostTrack = STEADY_GHOST,
): GamePort {
  return {
    listRoutes: () => Promise.resolve([route]),
    loadGhost: () => Promise.resolve(own),
    ...(ghost === undefined
      ? {}
      : { riderGhostOffered: () => true, loadRiderGhost: () => Promise.resolve(ghost) }),
    readSensors: () => ({
      rider: { power: watts(220), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
}

/** A loop of about 250 m with one attempt on it, so a lap race can be raced with the own ghost ticked. */
function loopRoute(rolling = false): RidableRoute {
  const elevation = rolling ? (along: number) => 2.5 * Math.sin(along / 20) : () => 0;
  return { id: 'route-loop', name: 'Loop', profile: circuitRoute(40, elevation), attempts: 1 };
}

/** A ready trainer through the real `gameTrainerPortOver`, keeping every simulation write it is handed. */
function writingTrainer(written: SimulationParameters[]): GameTrainerPort {
  const control: GradientTrainer = {
    setSimulationParameters: (parameters) => {
      written.push(parameters);
      return Promise.resolve();
    },
    letGo: () => Promise.resolve({ kind: 'stopped' as const }),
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

const renderer: GameRenderer = {
  loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
  create: () => ({
    hasContext: true,
    prepare: () => Promise.resolve(),
    render: () => undefined,
    setQuality: () => undefined,
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: () => undefined,
  }),
};

const FRAME_MS = 250;
/**
 * The latch case's time alone (#2770): a hundred seconds in frames of five.
 * Each is a hundred `SIMULATION_STEP_SECONDS` steps, under
 * `MAXIMUM_STEPS_PER_ADVANCE`, so the simulation rides all of it.
 */
const ALONE_FRAME_MS = 5_000;
const ALONE_FRAMES = 20;
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
/** What the game handed the ride controller as each ride ended. */
let handed: { readonly outcome: GhostOutcome | undefined; readonly drafted: boolean | undefined }[];
/** Every solo draft the game handed the recording, frame by frame — #2451. */
let stepped: SoloDraftState[];

const trainer: GameTrainerPort = {
  readTrainer: () => NO_GAME_TRAINER,
  askForControlOnRide: () => Promise.resolve(),
  workoutRescue: () => undefined,
  recordingMayStop: () => false,
  gameRideEnded: (outcome, drafted) => {
    handed.push({ outcome, drafted });
  },
  soloDraftStepped: (draft) => {
    stepped.push(draft);
  },
  rideMovingSeconds: () => undefined,
  watchRide: () => () => undefined,
};

beforeEach(() => {
  odometers.length = 0;
  gradients.sessions.length = 0;
  pending = [];
  nowMs = 1_000_000;
  handed = [];
  stepped = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  // Announcements on, every reading and optional row silenced, so only events speak.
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
});

afterEach(() => {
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

const toggle = (text: string): HTMLInputElement | undefined =>
  queryAll<HTMLInputElement>(mounted?.container ?? document, 'input[type="checkbox"]').find(
    (input) => (input.closest('label')?.textContent ?? '').includes(text),
  );

/** The value a HUD field shows, by its label as the rider reads it; `undefined` when absent. */
function field(label: string): string | undefined {
  const term = queryAll(mounted?.container ?? document, 'dt').find(
    (dt) => dt.textContent === label,
  );
  return term === undefined ? undefined : (term.nextElementSibling?.textContent ?? '');
}

const spoken = (): string =>
  mounted?.container.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';

/** Choose on the picker, press Ride, and ride `frames` quarter-seconds; each frame's Draft field and region. */
async function rideSolo(options: {
  readonly pacer?: boolean;
  readonly ownGhost?: boolean;
  readonly riderGhost?: RiderGhostLoad;
  readonly own?: GhostTrack;
  /** A lap race on a loop, as the chooser sends it alongside the own-ghost flag. */
  readonly lapRace?: LapRaceChoice;
  /** The shell's room for this ride: a ride in a room has the room's `k`, never a solo one. */
  readonly roomId?: string;
  /** Ride a rolling loop through the real trainer port, every write kept here. */
  readonly written?: SimulationParameters[];
  readonly frames: number;
}): Promise<{
  readonly draft: (string | undefined)[];
  readonly heard: string[];
  /** #2426: whether each frame's Draft field drew the shelter mark. */
  readonly marked: boolean[];
}> {
  // #2520: this ride's frames alone, never the last ride's in the same case.
  odometers.length = 0;
  mounted = await mount(
    <GameView
      port={pedallingPort(
        options.lapRace === undefined && options.written === undefined
          ? levelRoute()
          : loopRoute(options.written !== undefined),
        options.riderGhost,
        options.own,
      )}
      {...(options.lapRace === undefined ? {} : { lapRace: options.lapRace })}
      {...(options.roomId === undefined ? {} : { roomId: options.roomId })}
      renderer={() => Promise.resolve(renderer)}
      trainer={options.written === undefined ? trainer : writingTrainer(options.written)}
      now={() => nowMs}
    />,
  );
  await settle();
  if (options.pacer === true) {
    await clickThrough(toggle('pacer'));
    const intensity = queryAll<HTMLInputElement>(mounted.container, 'input[type="number"]')[0];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    await act(async () => {
      setter?.set?.call(intensity, '3');
      intensity?.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  }
  if (options.ownGhost === true) await clickThrough(toggle('Race your own'));
  if (options.riderGhost !== undefined) await clickThrough(toggle('Race another rider'));
  await clickThrough(
    queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    ),
  );
  const draft: (string | undefined)[] = [];
  const heard: string[] = [];
  const marked: boolean[] = [];
  for (let frame = 0; frame < options.frames; frame += 1) {
    const next = pending.shift();
    if (next === undefined) break;
    nowMs += FRAME_MS;
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
    });
    draft.push(field('Draft'));
    heard.push(spoken());
    marked.push(
      queryAll(mounted.container, 'dt')
        .find((dt) => dt.textContent === 'Draft')
        ?.querySelector('svg.oyl-hud__shelter') != null,
    );
  }
  return { draft, heard, marked };
}

/**
 * #2520, ADR 0066 D-7 ("no grade"): the ride just ridden wrote its trainer
 * exactly what a fresh, real gradient session writes when it is handed the
 * same `sample` calls over the same road, one write for one. So nothing
 * between the session and the trainer changed a grade, a solo draft least of
 * all. The kinds of parameter (below) cannot see a grade scaled by `k`; this
 * can. And every distance the ride sampled at is an odometer this ride drew a
 * frame at: the simulation's own, never a place a draft moved.
 */
async function expectTheRoadAlone(written: readonly SimulationParameters[]): Promise<void> {
  const made = gradients.sessions.at(-1);
  const real = gradients.real;
  if (made === undefined || real === undefined)
    throw new Error('the ride made no gradient session');
  expect(made.samples.length).toBeGreaterThan(5);
  for (const [, distance] of made.samples) expect(odometers).toContain(distance);
  const replayed: SimulationParameters[] = [];
  const fresh = real({
    profile: made.profile,
    control: {
      setSimulationParameters: (parameters) => {
        replayed.push(parameters);
        return Promise.resolve();
      },
      letGo: () => Promise.resolve({ kind: 'stopped' as const }),
    },
  });
  for (const [at, distance, bounded] of made.samples) {
    fresh.sample(at, distance, bounded);
    await fresh.settled();
  }
  expect(replayed.length).toBeGreaterThan(5);
  const grades = (each: readonly SimulationParameters[]) => each.map(({ grade }) => grade);
  expect(grades(written), 'the grades written, against a fresh session’s').toEqual(
    grades(replayed),
  );
  expect(written).toEqual(replayed);
}

function unmountForReride(): void {
  mounted?.unmount();
  mounted = undefined;
  pending = [];
}

async function endTheRide(): Promise<void> {
  await clickThrough(
    queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
      (button) => button.textContent === 'End ride',
    ),
  );
  await clickThrough(endRideAnswer(document, 'End ride'));
  pending = [];
}

/** The percentage a Draft field reads, or `undefined` for none. */
const percentOf = (text: string | undefined): number | undefined => {
  const found = /^(\d+) %/.exec(text ?? '');
  return found === null ? undefined : Number(found[1]);
};

describe('the solo Draft field — #2425, ADR 0066 D-5, D-6', () => {
  it('shows the pacer’s draft as a share of drag with its gauge, and never says it', async () => {
    const { draft, heard } = await rideSolo({ pacer: true, frames: 160 });
    const readings = draft.map(percentOf);
    // Present from the first frame, on the gauge's own scale.
    // #2472: as a screen reader reads it, "of drag" after the drawn `%`;
    // #2426: "In the draft" before the scale while the rider is in it.
    expect(
      draft.every((text) => /^\d+ % of drag (In the draft )?at most 59 %$/.test(text ?? '')),
    ).toBe(true);
    expect(Math.max(...readings.map((value) => value ?? 0))).toBeGreaterThanOrEqual(10);
    expect(mounted?.container.querySelectorAll('.oyl-hud__gauge')).toHaveLength(1);
    // D-5.5: the solo draft has no spoken cue, entering or leaving.
    expect(heard.filter((sentence) => /draft/i.test(sentence))).toEqual([]);
  });

  it('marks the rider in the pacer’s draft with the shelter mark and the words, by the simulation’s own state — #2426', async () => {
    const { draft, marked, heard } = await rideSolo({ pacer: true, frames: 160 });
    expect(marked.some(Boolean), 'the pacer puts the rider in the draft').toBe(true);
    draft.forEach((text, frame) => {
      // The mark and the words always together, and never one without the other.
      expect(text?.includes('In the draft') === true, `frame ${String(frame)}`).toBe(marked[frame]);
      // The 10 % / 5 % state: marked never below 5 %, unmarked never above 10 % (rounded).
      const percent = percentOf(text) ?? 0;
      if (marked[frame] === true) expect(percent).toBeGreaterThanOrEqual(5);
      else expect(percent).toBeLessThanOrEqual(10);
    });
    expect(heard.filter((sentence) => /draft/i.test(sentence))).toEqual([]);
  });

  it('shows no Draft field with the switch off — the ride is today’s', async () => {
    localStorage.setItem(SOLO_DRAFT_STORAGE_KEY, 'off');
    const { draft } = await rideSolo({ pacer: true, frames: 60 });
    expect(draft.every((text) => text === undefined)).toBe(true);
  });

  it('hides the field with the display preference off, the draft ridden all the same (R-13)', async () => {
    localStorage.setItem(DRAFT_READING_STORAGE_KEY, 'off');
    const { draft } = await rideSolo({ pacer: true, frames: 60 });
    expect(draft.every((text) => text === undefined)).toBe(true);
  });

  it('shows no Draft field on a ride with nobody to give a draft', async () => {
    const { draft } = await rideSolo({ frames: 40 });
    expect(draft.every((text) => text === undefined)).toBe(true);
  });

  it('gives no draft from another rider’s ghost (D-3)', async () => {
    const { draft } = await rideSolo({
      riderGhost: { kind: 'ghost', rider: 'Bea', track: STEADY_GHOST },
      frames: 80,
    });
    expect(field('Bea')).toBeDefined();
    expect(draft.every((text) => text === undefined)).toBe(true);
  });
});

describe('the trainer never feels a solo draft — #2425, ADR 0066 D-1, through the real GameView', () => {
  /**
   * #2510, #1688: eight seconds a ride, not thirty. The pacer's draft is over
   * 30 % from the fourth frame and stays there past the thirty-second, and the
   * trainer is written once a second, so each ride makes eight or more writes
   * and every drafted one after the first is made in the draft. At 120 frames
   * a ride the case passed Vitest's 5 s under coverage on the nightly runner;
   * its last forty drafted frames were out of the draft anyway.
   */
  const FRAMES = 32;

  it('writes the same kinds of parameter drafted and undrafted: a grade, no draft term', async () => {
    const drafted: SimulationParameters[] = [];
    const { draft } = await rideSolo({ pacer: true, written: drafted, frames: FRAMES });
    // In the draft from the fourth frame on, so every write after the first was made in it.
    expect(draft.slice(3).every((text) => (percentOf(text) ?? 0) >= 10)).toBe(true);
    expect(Math.max(...draft.map((text) => percentOf(text) ?? 0))).toBeGreaterThanOrEqual(10);
    expect(drafted.length).toBeGreaterThan(5);
    await expectTheRoadAlone(drafted);
    await endTheRide();
    unmountForReride();
    localStorage.setItem(SOLO_DRAFT_STORAGE_KEY, 'off');
    const alone: SimulationParameters[] = [];
    await rideSolo({ pacer: true, written: alone, frames: FRAMES });
    expect(alone.length).toBeGreaterThan(5);
    const shape = (written: SimulationParameters[]) =>
      written.map((parameters) => Object.keys(parameters).sort().join());
    expect(new Set(shape(drafted))).toEqual(new Set(shape(alone)));
    // Everything but the grade is the ride's constant: the draft is in none of it.
    const constants = (written: SimulationParameters[]) =>
      new Set(written.map((parameters) => JSON.stringify({ ...parameters, grade: undefined })));
    expect(constants(drafted)).toEqual(constants(alone));
    await expectTheRoadAlone(alone);
    expect(gradients.sessions).toHaveLength(2);
  });
});

describe('no solo draft in a room — #2425, ADR 0066 D-1.5', () => {
  it('hands a ride in a room no solo k, pacer or not: the room’s is the only one', async () => {
    const { draft } = await rideSolo({ pacer: true, roomId: 'room-1', frames: 60 });
    expect(draft.every((text) => text === undefined)).toBe(true);
    await endTheRide();
    expect(handed.every((ended) => ended.drafted !== true)).toBe(true);
  });
});

describe('the solo draft in a lap race — #2425 ADR 0066 D-2, restated by #2461 (ADR 0067 D-3.7, D-4)', () => {
  const race: LapRaceChoice = { laps: 2, bots: 3, tier: 'brisk', itemsOn: false };
  /** The race's seed, fixed so the bots are dealt the same field in every run (it is drawn from the platform's source). */
  const SEED = 2;
  /**
   * 20 s of racing after the race's countdown (#2546), which holds the rider on
   * the line, out of every draft, for its first {@link LAP_RACE_COUNTDOWN_MS}.
   */
  const RACE_FRAMES = LAP_RACE_COUNTDOWN_MS / FRAME_MS + 80;
  beforeEach(() => {
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
      <T extends ArrayBufferView>(array: T): T => {
        (array as unknown as Uint32Array)[0] = SEED;
        return array;
      },
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it('drafts nobody behind the own ghost the chooser sends with a lap race', async () => {
    // ADR 0067 D-3.7: the assertions are kept as they were, with the switch off.
    localStorage.setItem(SOLO_DRAFT_STORAGE_KEY, 'off');
    const { draft } = await rideSolo({ ownGhost: true, lapRace: race, frames: RACE_FRAMES });
    expect(draft.every((text) => text === undefined)).toBe(true);
    await endTheRide();
    expect(handed.every((ended) => ended.drafted !== true)).toBe(true);
  });

  it('shows the Draft field and marks the ride drafted once the rider sat in a bot’s draft, with the switch on', async () => {
    const { draft } = await rideSolo({ ownGhost: true, lapRace: race, frames: RACE_FRAMES });
    // The field, read off the HUD: the share of drag the bot's wheel removed.
    expect(Math.max(...draft.map((text) => percentOf(text) ?? 0))).toBeGreaterThanOrEqual(10);
    // The mark the recording carries (ADR 0066 D-5.3, D-5.6): the in-draft
    // state and the road behind it, summing to a drafted ride.
    expect(stepped.some((each) => each.inDraft)).toBe(true);
    expect(draftedRide(stepped.at(-1))).toBe(true);
  });

  it('shows the Draft field with no own ghost beside the race: the race alone hands the draft', async () => {
    // The cases above send the own ghost with the race, as the chooser does;
    // with none, only the race (`raced`) gives the ride its solo draft state.
    const { draft } = await rideSolo({ lapRace: race, frames: RACE_FRAMES });
    expect(Math.max(...draft.map((text) => percentOf(text) ?? 0))).toBeGreaterThanOrEqual(10);
    expect(draftedRide(stepped.at(-1))).toBe(true);
  });

  it('hides the field with the display preference off, and the ride is marked all the same (R-13)', async () => {
    localStorage.setItem(DRAFT_READING_STORAGE_KEY, 'off');
    const { draft } = await rideSolo({ ownGhost: true, lapRace: race, frames: RACE_FRAMES });
    expect(draft.every((text) => text === undefined)).toBe(true);
    expect(draftedRide(stepped.at(-1))).toBe(true);
  });
});

describe('“Your best” after a drafted attempt — #2425, ADR 0066 D-5.1, D-5.6', () => {
  it('says “with its draft” on the settled field, and hands the recording that it was drafted', async () => {
    const { draft } = await rideSolo({ ownGhost: true, frames: PAST_THE_GHOST_FRAMES });
    expect(Math.max(...draft.map((text) => percentOf(text) ?? 0))).toBeGreaterThanOrEqual(10);
    const best = field('Your best') ?? '';
    expect(best).toMatch(/^(Beaten|Matched|Finished)/);
    expect(best).toMatch(/, with its draft$/);
    await endTheRide();
    expect(handed).toHaveLength(1);
    expect(handed[0]?.outcome).toBeDefined();
    expect(handed[0]?.drafted).toBe(true);
  });

  it('hands the recording the in-draft state and the road behind it, frame by frame — #2451, D-5.3', async () => {
    const { draft } = await rideSolo({ ownGhost: true, frames: PAST_THE_GHOST_FRAMES });
    expect(Math.max(...draft.map((text) => percentOf(text) ?? 0))).toBeGreaterThanOrEqual(10);
    expect(stepped.length).toBeGreaterThan(100);
    // The simulation's own counts, never falling within one ride: what the
    // recording sums is what the rider rode.
    for (let index = 1; index < stepped.length; index += 1) {
      expect(stepped[index]!.riddenMetres).toBeGreaterThanOrEqual(stepped[index - 1]!.riddenMetres);
    }
    expect(stepped.some((each) => each.inDraft)).toBe(true);
    expect(draftedRide(stepped.at(-1))).toBe(true);
  });

  it('hands the recording no solo draft with the switch off — #2451', async () => {
    localStorage.setItem(SOLO_DRAFT_STORAGE_KEY, 'off');
    await rideSolo({ ownGhost: true, frames: 120 });
    expect(stepped).toEqual([]);
  });

  it('latches it with the outcome: riding on alone afterwards never takes it away', async () => {
    // Settled after four seconds, most of them in the attempt's draft…
    await rideSolo({ ownGhost: true, own: SHORT_GHOST, frames: 24 });
    expect(field('Your best')).toBe('Finished ahead of you, with its draft');
    // …then a hundred seconds alone, in which the ride's own share in the
    // draft falls far below DRAFTED_SHARE: the attempt's is what was settled.
    // #2770: in twenty frames of five seconds rather than 400 of a quarter,
    // because a frame's cost is the render, not the road. Five seconds is a
    // hundred steps, inside MAXIMUM_STEPS_PER_ADVANCE, so none is skipped and
    // the road is all ridden — which the share below reads back.
    for (let frame = 0; frame < ALONE_FRAMES; frame += 1) {
      const next = pending.shift();
      if (next === undefined) break;
      nowMs += ALONE_FRAME_MS;
      await act(async () => {
        next(nowMs);
        await Promise.resolve();
      });
    }
    expect(draftedRide(stepped.at(-1)), 'the ride’s own share, after the time alone').toBe(false);
    expect(field('Your best')).toBe('Finished ahead of you, with its draft');
  });

  it('marks it all the same with the display preference off (R-13)', async () => {
    // The owner's ruling R-13: the display preference hides the Draft field,
    // and the draft is ridden and the attempt marked exactly as with it on.
    localStorage.setItem(DRAFT_READING_STORAGE_KEY, 'off');
    const { draft } = await rideSolo({ ownGhost: true, frames: PAST_THE_GHOST_FRAMES });
    expect(draft.every((text) => text === undefined)).toBe(true);
    const best = field('Your best') ?? '';
    expect(best).toMatch(/^(Beaten|Matched|Finished)/);
    expect(best).toMatch(/, with its draft$/);
    await endTheRide();
    expect(handed).toHaveLength(1);
    expect(handed[0]?.outcome).toBeDefined();
    expect(handed[0]?.drafted).toBe(true);
  });

  it('reads as before with the switch off', async () => {
    localStorage.setItem(SOLO_DRAFT_STORAGE_KEY, 'off');
    await rideSolo({ ownGhost: true, frames: PAST_THE_GHOST_FRAMES });
    const best = field('Your best') ?? '';
    expect(best).toMatch(/^(Beaten|Matched|Finished)/);
    expect(best).not.toContain('draft');
    await endTheRide();
    expect(handed[0]?.outcome).toBeDefined();
    expect(handed[0]?.drafted).toBe(false);
  });
});
