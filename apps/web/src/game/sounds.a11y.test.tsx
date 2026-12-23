// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The ride's sounds, through the two screens that play them — #400.
 *
 * `audio-cues.test.ts` holds the rules against a port double; this is the
 * wiring: that the game and the workout panel resume audio only inside the
 * rider's press, feed the tone the ACKNOWLEDGED target and the LIVE reading,
 * play the distance sound on the frame its SENTENCE is said and the interval
 * sound on the block change its sentence is queued with (#448), put the mute and
 * the volume on the ride's own screen, and stop the tone when the workout or
 * the ride ends.
 *
 * An `.a11y.test` because three of its claims are accessibility claims — SC
 * 1.4.2's controls, the sound never being the only carrier of a message, and
 * nothing sounding for a rider who did not ask.
 *
 * ⚠️ Nothing here hears anything. jsdom has no Web Audio, and whether the
 * sounds are distinguishable at ride intensity is
 * `docs/validation/0003-screen-reader-and-assistive-technology.md` Part I.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  expandWorkout,
  geographicPosition,
  routeProfile,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
  type RoutePoint,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { athleteId as toAthleteId, workoutId, type WorkoutRecord } from '@onyourleft/store';

import type { RideWorkoutSnapshot, TrainerSnapshot } from '../ride/controller';
import { WorkoutPanel } from '../ride/WorkoutPanel';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { workoutStub } from '../workouts/testing';

import { AUDIO_MIX_STORAGE_KEY, writeMasterMuted } from './audio-mix';
import type { CueOutput } from './audio-port';
import {
  fakeAudioContext,
  musicPath,
  recordingOutput,
  type RecordingOutput,
} from './audio-testing';
import { CUES_STORAGE_KEY, DEFAULT_CUES } from './cue-preference';
import {
  BLOCK_NOTES_LABEL,
  COUNTDOWN_LABEL,
  SettingsView,
  SOUND_SWITCHES_NEED_MASTER,
  TONE_DESCRIPTION,
  TONE_LABEL,
} from '../views/SettingsView';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import {
  ANNOUNCEMENTS_STORAGE_KEY,
  DEFAULT_ANNOUNCEMENTS,
  deviceStorage,
  type PreferenceStorage,
} from './hud/announce-preference';
import type { GameRenderer } from './port';
import { SOUND_CONTROLS_MUTES_TEXT, SoundControls } from './SoundControls';
import { gameTrainerFrom, type GameTrainerPort, type GradientTrainer } from './trainer-port';
import { deviceAudioMix, webAudioOutput } from './web-audio';
import { endRideAnswer } from './end-ride-testing';
import { drawn } from '../a11y/section-lines';

function flatRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 400; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return { id: 'route-flat', name: 'Flat', profile: routeProfile(points), attempts: 0 };
}

const PORT: GamePort = {
  listRoutes: () => Promise.resolve([flatRoute()]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(230), live: true, paired: true },
    cadence: { value: 90, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

const RENDERER: GameRenderer = {
  // #475: never asked — no ride in this file chose the realistic world.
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

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
let output: RecordingOutput;

beforeEach(() => {
  pending = [];
  nowMs = 1_000_000;
  output = recordingOutput();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/**
 * Every sound on — since #3663 the tone's own switch too, which is off by
 * default: the tone's cases below run with it, unedited, and
 * §"the workout sounds’ own switches" holds what the master alone plays.
 */
function chooseSounds(muted = false): void {
  localStorage.setItem(
    CUES_STORAGE_KEY,
    JSON.stringify({ ...DEFAULT_CUES, enabled: true, muted, tone: true }),
  );
}

function chooseDistanceTicks(): void {
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({
      ...DEFAULT_ANNOUNCEMENTS,
      enabled: true,
      powerEverySeconds: 'never',
      distanceEvery: 0.5,
    }),
  );
}

function button(words: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(document.body, 'button').find((each) =>
    (each.textContent ?? '').startsWith(words),
  );
}

async function press(element: HTMLElement | undefined): Promise<void> {
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

const hudRegion = (): string =>
  document.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';

describe('the game — #400', () => {
  async function openGame(): Promise<void> {
    mounted = await mount(
      <GameView
        port={PORT}
        renderer={() => Promise.resolve(RENDERER)}
        now={() => nowMs}
        sounds={output}
      />,
    );
    await settle();
  }

  /** Frames of half a second, noting the region's text and the port's calls after each. */
  async function pump(frames: number): Promise<{ said: string; cues: number }[]> {
    const seen: { said: string; cues: number }[] = [];
    for (let index = 0; index < frames; index += 1) {
      const next = pending.shift();
      if (next === undefined) break;
      nowMs += 500;
      await act(async () => {
        next(nowMs);
        await Promise.resolve();
      });
      seen.push({ said: hudRegion(), cues: output.count('playCue') });
    }
    return seen;
  }

  it('resumes audio only inside the press on Ride, never at mount', async () => {
    chooseSounds();
    await openGame();
    expect(output.calls).toEqual([]);
    await press(button('Ride '));
    expect(output.calls[0]).toEqual({ kind: 'resume' });
  });

  it('resumes audio SYNCHRONOUSLY inside the press on Ride, before any awaited work', async () => {
    // ⚠️ The test above passes with `begin()` moved below an `await`: it reads
    // the calls only after `press` has flushed every promise. A browser grants
    // audio to the gesture's own synchronous turn, so what is asserted here is
    // the port's state on the SAME turn as the click — no `act` flush and no
    // microtask between the two. The ride races a ghost, so that `start`'s own
    // first `await` (the ghost's load) is actually taken rather than skipped.
    chooseSounds();
    mounted = await mount(
      <GameView
        port={{ ...PORT, listRoutes: () => Promise.resolve([{ ...flatRoute(), attempts: 1 }]) }}
        renderer={() => Promise.resolve(RENDERER)}
        now={() => nowMs}
        sounds={output}
      />,
    );
    await settle();
    const ghost = document.querySelector<HTMLInputElement>(
      '.oyl-game__ghost input[type="checkbox"]',
    );
    await press(ghost ?? undefined);
    expect(ghost?.checked, 'the ghost was not chosen, so no await is taken').toBe(true);
    const ride = button('Ride ');
    expect(ride).toBeDefined();
    let resumedInThePress = -1;
    await act(async () => {
      ride?.click();
      resumedInThePress = output.count('resume');
      await Promise.resolve();
    });
    await settle();
    expect(resumedInThePress, 'audio was not resumed inside the press on Ride').toBe(1);
  });

  // ⚠️ **9 s, a ceiling rather than a budget — #682.** Vitest's default 5 s was nobody's choice for
  // this case: under coverage on CI it took 1.1 s to 2.7 s over thirteen green `main` runs on
  // 2026-09-28 (36370135206 to 36405580515), the slowest on 36405580515 (the slower of the two
  // runners, a job over 1 000 s) — 54 % of that default. 9 s is about three times the slowest, so a
  // slow-down is red, and so is a case left waiting on something that never settles. A loop that
  // never yields is caught only by the job’s own stop (docs/agents/ci.md §4c).
  it('makes no call at all for a rider who did not turn sounds on, and shows no control', async () => {
    chooseDistanceTicks();
    await openGame();
    await press(button('Ride '));
    await pump(200);
    expect(output.calls).toEqual([]);
    expect(button('Mute sounds')).toBeUndefined();
  }, 9_000);

  // ⚠️ **11 s, a ceiling rather than a budget — #682.** Vitest's default 5 s was nobody's choice
  // for this case: under coverage on CI it took 1.4 s to 3.4 s over thirteen green `main` runs on
  // 2026-09-28 (36370135206 to 36405580515), the slowest on 36383955618 (the slower of the two
  // runners, a job over 1 000 s) — 69 % of that default. 11 s is about three times the slowest, so
  // a slow-down is red, and so is a case left waiting on something that never settles. A loop that
  // never yields is caught only by the job’s own stop (docs/agents/ci.md §4c).
  it('plays the distance sound on the frame its sentence is said, and on no other', async () => {
    chooseSounds();
    chooseDistanceTicks();
    await openGame();
    await press(button('Ride '));
    const seen = await pump(300);
    const sounds = seen.filter((frame, index) => frame.cues > (seen[index - 1]?.cues ?? 0));
    expect(sounds.length, 'no distance sound was played at all').toBeGreaterThan(0);
    for (const frame of sounds) {
      // The sentence is in the region on the very frame the sound played.
      expect(frame.said).toMatch(/kilometres to go$/);
    }
    const said = new Set(seen.map((frame) => frame.said).filter((text) => text !== ''));
    expect(sounds).toHaveLength(said.size);
    expect(
      output.calls
        .filter((call) => call.kind === 'playCue')
        .every((call) => call.cue === 'distance'),
    ).toBe(true);
  }, 11_000);

  // ⚠️ **12 s, a ceiling rather than a budget — #682.** Vitest's default 5 s was nobody's choice
  // for this case: under coverage on CI it took 1.3 s to 3.9 s over thirteen green `main` runs on
  // 2026-09-28 (36370135206 to 36405580515), the slowest on 36374954481 (the slower of the two
  // runners, a job over 1 000 s) — 77 % of that default. 12 s is about three times the slowest, so
  // a slow-down is red, and so is a case left waiting on something that never settles. A loop that
  // never yields is caught only by the job’s own stop (docs/agents/ci.md §4c).
  it('puts Mute sounds and the volume on the ride’s own screen, and the mute silences', async () => {
    chooseSounds();
    chooseDistanceTicks();
    await openGame();
    await press(button('Ride '));
    const mute = button('Mute sounds');
    expect(mute?.getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('.oyl-hud input[type="range"]')).not.toBeNull();
    // #3012: it says which sounds it mutes: the game sounds of a round too.
    const says = document.getElementById(mute?.getAttribute('aria-describedby') ?? '');
    expect(says?.textContent).toBe(SOUND_CONTROLS_MUTES_TEXT);
    expect(SOUND_CONTROLS_MUTES_TEXT).toContain('cues');
    expect(SOUND_CONTROLS_MUTES_TEXT).toContain('game sounds of a Delivery round');

    await press(mute);
    expect(button('Mute sounds')?.getAttribute('aria-pressed')).toBe('true');
    const before = output.count('playCue');
    const seen = await pump(300);
    // Sentences still came — a rider with the sound off loses nothing…
    expect(seen.some((frame) => /to go$/.test(frame.said))).toBe(true);
    // …and no sound did.
    expect(output.count('playCue')).toBe(before);
    // The choice is kept on this device.
    expect(JSON.parse(localStorage.getItem(CUES_STORAGE_KEY) ?? '{}')).toMatchObject({
      muted: true,
    });
  }, 12_000);

  it('shows a master mute set in the menus as Mute sounds pressed, and the press clears it — #2219', async () => {
    // #2056's header mute is on menu routes only, so a rider who muted there
    // starts a ride with every cue silenced. Read from the GRAPH's master gain,
    // over the app's own mix, never from the button.
    chooseSounds();
    writeMasterMuted(deviceStorage(), true);
    const fake = fakeAudioContext();
    const graph = webAudioOutput(() => fake.context, deviceAudioMix(deviceStorage));
    mounted = await mount(
      <GameView
        port={PORT}
        renderer={() => Promise.resolve(RENDERER)}
        now={() => nowMs}
        sounds={graph}
      />,
    );
    await settle();
    await press(button('Ride '));
    expect(musicPath(fake).master.gain.value, 'the master mute did not reach the ride').toBe(0);
    expect(button('Mute sounds')?.getAttribute('aria-pressed')).toBe('true');

    await press(button('Mute sounds'));
    expect(musicPath(fake).master.gain.value).toBe(1);
    expect(button('Mute sounds')?.getAttribute('aria-pressed')).toBe('false');
    expect(JSON.parse(localStorage.getItem(AUDIO_MIX_STORAGE_KEY) ?? '{}')).toMatchObject({
      masterMuted: false,
      cues: { muted: false },
    });

    // The next press is the ride's own mute again: the cues, not the master.
    await press(button('Mute sounds'));
    expect(button('Mute sounds')?.getAttribute('aria-pressed')).toBe('true');
    expect(musicPath(fake).master.gain.value).toBe(1);
    expect(JSON.parse(localStorage.getItem(AUDIO_MIX_STORAGE_KEY) ?? '{}')).toMatchObject({
      masterMuted: false,
      cues: { muted: true },
    });
  });
});

describe('the audio may stop once nothing is riding — #447', () => {
  async function openGame(trainer?: GameTrainerPort): Promise<void> {
    mounted = await mount(
      <GameView
        port={PORT}
        renderer={() => Promise.resolve(RENDERER)}
        now={() => nowMs}
        sounds={output}
        {...(trainer === undefined ? {} : { trainer })}
      />,
    );
    await settle();
  }

  it('suspends the audio when a game ride ends, and the next press on Ride resumes it', async () => {
    chooseSounds();
    await openGame();
    await press(button('Ride '));
    expect(output.count('suspend')).toBe(0);
    await press(button('End ride'));
    await press(endRideAnswer(document, 'End ride'));
    expect(output.calls.at(-1)).toEqual({ kind: 'suspend' });

    // The next ride's gesture is untouched: its press resumes, first thing.
    const before = output.calls.length;
    await press(button('Ride '));
    expect(output.calls[before]).toEqual({ kind: 'resume' });
  });

  it('does NOT suspend under a workout that is still running on the Ride screen', async () => {
    // A workout holds the trainer: `rejoin` will look for a context that is
    // still awake when the rider goes back to it.
    const workoutOwnsIt: GameTrainerPort = {
      // #503: the Ride press's request for control — this double changes nothing.
      askForControlOnRide: () => Promise.resolve(),
      workoutRescue: () => undefined,
      recordingMayStop: () => false,
      gameRideEnded: () => undefined,
      rideMovingSeconds: () => undefined,
      watchRide: () => () => undefined,
      readTrainer: () =>
        gameTrainerFrom(
          { paired: true, controllable: true, canSimulate: true, hasControl: true },
          {
            setSimulationParameters: () => Promise.resolve(),
            letGo: () => Promise.resolve({ kind: 'stopped' as const }),
          } satisfies GradientTrainer,
          true,
        ),
    };
    chooseSounds();
    await openGame(workoutOwnsIt);
    await press(button('Ride '));
    await press(button('End ride'));
    await press(endRideAnswer(document, 'End ride'));
    expect(output.count('suspend')).toBe(0);
  });

  /** A port whose workout is whatever `workoutNow` says at the moment it is read. */
  let workoutNow: 'running' | 'finished' | 'none' = 'running';
  const liveWorkout: GameTrainerPort = {
    // #503: the Ride press's request for control — this double changes nothing.
    askForControlOnRide: () => Promise.resolve(),
    workoutRescue: () => undefined,
    recordingMayStop: () => false,
    gameRideEnded: () => undefined,
    rideMovingSeconds: () => undefined,
    watchRide: () => () => undefined,
    readTrainer: () =>
      gameTrainerFrom(
        { paired: true, controllable: true, canSimulate: true, hasControl: true },
        workoutNow === 'none'
          ? {
              setSimulationParameters: () => Promise.resolve(),
              letGo: () => Promise.resolve({ kind: 'stopped' as const }),
            }
          : undefined,
        workoutNow !== 'none',
        workoutNow === 'finished',
      ),
  };

  it('suspends when the workout that held the trainer FINISHED during the ride — #448', async () => {
    // The workout ran out while the rider was on the game route, where
    // `WorkoutPanel` is not mounted to see it end. Sampled at the start of the
    // ride, it was still "held" at the end and the audio ran on idle.
    workoutNow = 'running';
    chooseSounds();
    await openGame(liveWorkout);
    await press(button('Ride '));
    workoutNow = 'finished';
    await press(button('End ride'));
    await press(endRideAnswer(document, 'End ride'));
    expect(output.calls.at(-1)).toEqual({ kind: 'suspend' });
  });

  it('suspends when the workout is GONE by the time the ride ends — #448', async () => {
    workoutNow = 'running';
    chooseSounds();
    await openGame(liveWorkout);
    await press(button('Ride '));
    workoutNow = 'none';
    await press(button('End ride'));
    await press(endRideAnswer(document, 'End ride'));
    expect(output.calls.at(-1)).toEqual({ kind: 'suspend' });
  });

  it('does NOT suspend when a workout is running at the END, whatever it was at the start', async () => {
    workoutNow = 'running';
    chooseSounds();
    await openGame(liveWorkout);
    await press(button('Ride '));
    await press(button('End ride'));
    await press(endRideAnswer(document, 'End ride'));
    expect(output.count('suspend')).toBe(0);
  });

  it('makes no call for a rider who did not turn sounds on, ride ended or not', async () => {
    await openGame();
    await press(button('Ride '));
    await press(button('End ride'));
    await press(endRideAnswer(document, 'End ride'));
    expect(output.calls).toEqual([]);
  });
});

describe('a workout — #400', () => {
  const ATHLETE = toAthleteId('athlete-a');
  const blocks: readonly WorkoutBlock[] = [
    { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
    { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.95) },
  ];
  const TIMELINE = expandWorkout({ name: 'Sweet spot', blocks });
  const record: WorkoutRecord = {
    id: workoutId('w1'),
    createdBy: ATHLETE,
    name: 'Sweet spot',
    workout: { name: 'Sweet spot', blocks },
    createdAt: unixSeconds(1),
    updatedAt: unixSeconds(1),
  };
  const trainer: TrainerSnapshot = {
    paired: true,
    controllable: true,
    controlChoice: { kind: 'none' },
    canSetPower: true,
    canSimulate: false,
    powerRange: undefined,
    hasControl: true,
    target: { kind: 'none' },
    requested: undefined,
    lost: undefined,
    refusal: undefined,
    releaseFault: undefined,
    easedOffTo: undefined,
    ergRescue: undefined,
    ergHeld: undefined,
  };

  function riding(overrides: Partial<RideWorkoutSnapshot> = {}): RideWorkoutSnapshot {
    return {
      name: 'Sweet spot',
      status: 'running',
      elapsedSeconds: 30,
      totalSeconds: 900,
      holdingWatts: 150,
      nowRiding: '10 min at 60%',
      fault: undefined,
      rescue: undefined,
      timeline: TIMELINE,
      ...overrides,
    };
  }

  /**
   * The ride region's clock, ten seconds on at every {@link show} — D4, #3837:
   * a workout's start is now said ("Workout in control: …"), and that
   * sentence holds the region's window. A block change shown at once after it
   * would wait for the window; a ride's block changes do not come seconds
   * after its start, so each render here is seconds apart.
   */
  let clock = 1000;
  const panel = (
    workout: RideWorkoutSnapshot | undefined,
    power: number | undefined,
    sounds: CueOutput,
  ) => (
    <WorkoutPanel
      trainer={trainer}
      workout={workout}
      port={workoutStub(ATHLETE, [record])}
      thresholdPower={watts(250)}
      onStart={() => undefined}
      onEnd={() => undefined}
      power={power}
      sounds={sounds}
      announcerClock={() => clock}
    />
  );

  async function show(
    workout: RideWorkoutSnapshot | undefined,
    power: number | undefined,
    sounds: CueOutput = output,
  ) {
    clock += 10;
    if (mounted === undefined) mounted = await mount(panel(workout, power, sounds));
    else await mounted.rerender(panel(workout, power, sounds));
    await settle();
  }

  const workoutRegion = (): string =>
    document.querySelector('[data-oyl-announcer="ride"]')?.textContent ?? '';

  /** #4589: with a workout running the mute and the volume are under *More*. */
  async function openMore(): Promise<void> {
    const more = document.querySelector<HTMLDetailsElement>('[data-oyl-workout-more]');
    if (more === null) throw new Error('no More on the running workout');
    more.open = true;
    more.dispatchEvent(new Event('toggle'));
    await settle();
  }

  it('resumes audio in the press on a workout’s Ride button, and not before', async () => {
    chooseSounds();
    await show(undefined, 200);
    expect(output.calls).toEqual([]);
    await press(button('Ride Sweet spot'));
    expect(output.calls).toEqual([{ kind: 'resume' }]);
  });

  it('tracks the ACKNOWLEDGED target, and a dropped reading silences it', async () => {
    chooseSounds();
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    expect(output.count('startTone')).toBe(1);
    expect(output.sounding).toBe(1);

    await show(riding(), 190);
    const moved = output.calls.at(-1);
    expect(moved?.kind).toBe('setTone');

    await show(riding(), undefined);
    expect(output.sounding).toBe(0);
    expect(output.calls.at(-1)).toEqual({ kind: 'stopTone' });
  });

  it('is silent while paused, and stops when the workout ends — nothing left sounding', async () => {
    chooseSounds();
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    await show(riding({ status: 'paused' }), 150);
    expect(output.sounding).toBe(0);
    await show(riding(), 150);
    expect(output.sounding).toBe(1);
    await show(undefined, 150);
    expect(output.sounding).toBe(0);
    expect(output.mostSounding).toBe(1);
  });

  it('stops the tone when the rider leaves the screen mid-workout', async () => {
    chooseSounds();
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    expect(output.sounding).toBe(1);
    mounted?.unmount();
    mounted = undefined;
    expect(output.sounding).toBe(0);
    expect(output.calls.at(-1)).toEqual({ kind: 'stopTone' });
    // #447: and does NOT suspend — the workout is still running, and the
    // return below relies on the audio being awake.
    expect(output.count('suspend')).toBe(0);
  });

  it('suspends the audio when the workout ENDS — #447', async () => {
    chooseSounds();
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    await show(riding({ status: 'paused' }), 150);
    expect(output.count('suspend'), 'a pause is not an end').toBe(0);
    await show(riding({ status: 'finished' }), 150);
    expect(output.count('suspend')).toBe(1);
    await show(undefined, 150);
    expect(output.count('suspend'), 'one end, one suspend').toBe(1);
  });

  it('picks the tone back up when the rider returns mid-workout, with no press and no resume', async () => {
    // #400's review: the workout outlives the panel, and a fresh panel used to
    // stay silent for the rest of it until a sound control was touched.
    chooseSounds();
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    mounted?.unmount();
    mounted = undefined;
    expect(output.sounding).toBe(0);

    await show(riding(), 150);
    expect(output.sounding, 'no tone after returning to the screen').toBe(1);
    expect(output.count('startTone')).toBe(2);
    // A mount is not a gesture: the context the first press started is reused.
    expect(output.count('resume')).toBe(1);
    expect(output.mostSounding).toBe(1);
  });

  it('stays silent on return where the audio was suspended meanwhile, with the controls that fix it', async () => {
    chooseSounds();
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    mounted?.unmount();
    mounted = undefined;
    // The platform took the audio while the rider was away.
    output.running = false;

    await show(riding(), 150);
    expect(output.sounding).toBe(0);
    expect(output.count('resume'), 'a mount resumed audio outside a gesture').toBe(1);
    // …and the remedy is on the ride: pressing Mute sounds twice brings it back.
    await openMore();
    await press(button('Mute sounds'));
    await press(button('Mute sounds'));
    await show(riding(), 160);
    expect(output.count('resume')).toBe(3);
    expect(output.sounding).toBe(1);
  });

  it('plays the interval sound with the "Now:" sentence, never without it', async () => {
    chooseSounds();
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    expect(output.count('playCue')).toBe(0);
    await show(riding({ nowRiding: '5 min at 95%', elapsedSeconds: 600 }), 230);
    expect(workoutRegion()).toBe('Now: 5 min at 95%');
    expect(output.calls.filter((call) => call.kind === 'playCue')).toEqual([
      expect.objectContaining({ cue: 'interval' }),
    ]);
  });

  it('plays the interval sound on the CHANGE, even when "Control lost" takes the window — #448', async () => {
    // A rank-1 event and a block change in the same render: the announcer
    // speaks the loss and drops "Now:", which is the order working. The sound
    // used to go with the dropped sentence.
    chooseSounds();
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    const lost: TrainerSnapshot = { ...trainer, hasControl: false, lost: 'permission-lost' };
    // Seconds after the start, as {@link show} renders (D4, #3837).
    clock += 10;
    await mounted?.rerender(
      <WorkoutPanel
        trainer={lost}
        workout={riding({ nowRiding: '5 min at 95%', elapsedSeconds: 600 })}
        port={workoutStub(ATHLETE, [record])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
        power={230}
        sounds={output}
        announcerClock={() => clock}
      />,
    );
    await settle();
    expect(workoutRegion()).toMatch(/^Control lost: /);
    expect(output.calls.filter((call) => call.kind === 'playCue')).toEqual([
      expect.objectContaining({ cue: 'interval' }),
    ]);
  });

  it('plays the interval sound at once while a sentence said just before holds the window — #448', async () => {
    let clock = 100;
    const at = (workout: RideWorkoutSnapshot, lostNow: boolean) => (
      <WorkoutPanel
        trainer={lostNow ? { ...trainer, lost: 'link-lost' } : trainer}
        workout={workout}
        port={workoutStub(ATHLETE, [record])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
        power={230}
        sounds={output}
        announcerClock={() => clock}
      />
    );
    chooseSounds();
    mounted = await mount(at(riding(), false));
    await settle();
    await openMore();
    await press(button('Mute sounds'));
    await press(button('Mute sounds'));
    await mounted.rerender(at(riding(), true));
    await settle();
    expect(workoutRegion()).toMatch(/^Control lost: /);
    // One second later — inside the window — the block changes.
    clock = 101;
    await mounted.rerender(at(riding({ nowRiding: '5 min at 95%', elapsedSeconds: 600 }), true));
    await settle();
    expect(workoutRegion(), 'the sentence waits for its window').toMatch(/^Control lost: /);
    expect(output.calls.filter((call) => call.kind === 'playCue')).toEqual([
      expect.objectContaining({ cue: 'interval' }),
    ]);
  });

  it('puts the mute and the volume under More while a workout runs', async () => {
    chooseSounds();
    await show(undefined, 150);
    expect(button('Mute sounds')).toBeUndefined();
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    // #4589: one press away, not between the rider and the target card.
    expect(button('Mute sounds')).toBeUndefined();
    await openMore();
    await press(button('Mute sounds'));
    expect(output.sounding).toBe(0);
    await show(riding(), 200);
    expect(output.count('startTone')).toBe(1);
    expect(output.count('setTone')).toBe(0);
  });

  it('moves the volume mid-workout from the slider, independently of the system’s', async () => {
    chooseSounds();
    // #2055: the volume is the cue bus's gain, so it is read from the graph
    // the app builds over this device's storage — not from what the port was told.
    const fake = fakeAudioContext();
    const graph = webAudioOutput(() => fake.context, deviceAudioMix(deviceStorage));
    await show(undefined, 150, graph);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150, graph);
    const [tone] = fake.oscillators;
    const cueBus = fake.gains.find((gain) => tone?.outputs[0]?.outputs[0] === gain);
    expect(fake.oscillators).toHaveLength(1);
    expect(cueBus?.gain.value).toBe(0.5);
    await openMore();
    const slider = document.querySelector<HTMLInputElement>('.oyl-sound input[type="range"]');
    expect(slider?.value).toBe('50');
    await act(async () => {
      // React tracks an input's value through the prototype's setter, so a
      // plain assignment would not register as a change.
      Reflect.set(HTMLInputElement.prototype, 'value', '10', slider);
      slider?.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
    // No new power reading: the volume must reach the tone on its own — the
    // same tone, not a new one, now heard through a bus at a tenth.
    expect(fake.oscillators).toHaveLength(1);
    expect(cueBus?.gain.value).toBe(0.1);
    expect(JSON.parse(localStorage.getItem(CUES_STORAGE_KEY) ?? '{}')).toMatchObject({
      volume: 0.1,
    });
  });

  it('shows a master mute set in the menus as Mute sounds pressed, and the press clears it — #2219', async () => {
    chooseSounds();
    writeMasterMuted(deviceStorage(), true);
    const fake = fakeAudioContext();
    const graph = webAudioOutput(() => fake.context, deviceAudioMix(deviceStorage));
    await show(undefined, 150, graph);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150, graph);
    await openMore();
    expect(musicPath(fake).master.gain.value, 'the master mute did not reach the ride').toBe(0);
    expect(button('Mute sounds')?.getAttribute('aria-pressed')).toBe('true');

    await press(button('Mute sounds'));
    expect(musicPath(fake).master.gain.value).toBe(1);
    expect(button('Mute sounds')?.getAttribute('aria-pressed')).toBe('false');
    expect(JSON.parse(localStorage.getItem(AUDIO_MIX_STORAGE_KEY) ?? '{}')).toMatchObject({
      masterMuted: false,
    });
  });

  describe('the closed More says that the sounds are muted — #4685', () => {
    const closedLine = (): string =>
      document.querySelector('[data-oyl-workout-more] > summary')?.textContent ?? '';

    async function closeMore(): Promise<void> {
      const more = document.querySelector<HTMLDetailsElement>('[data-oyl-workout-more]');
      if (more === null) throw new Error('no More on the running workout');
      more.open = false;
      more.dispatchEvent(new Event('toggle'));
      await settle();
    }

    it('for a mute set in the menus, until Mute sounds clears it', async () => {
      chooseSounds();
      writeMasterMuted(deviceStorage(), true);
      await show(riding(), 150);
      expect(closedLine()).toBe('More · Sounds muted');
      await openMore();
      // Open, *Mute sounds* shows it and the line stays as it was.
      expect(closedLine()).toBe('More');
      await press(button('Mute sounds'));
      await closeMore();
      expect(closedLine()).toBe('More');
    });

    it('for the ride’s own mute, as it is pressed', async () => {
      chooseSounds();
      await show(riding(), 150);
      expect(closedLine()).toBe('More');
      await openMore();
      await press(button('Mute sounds'));
      await closeMore();
      expect(closedLine()).toBe('More · Sounds muted');
    });

    it('for a mute set since this screen was drawn, from the press that starts the workout', async () => {
      chooseSounds();
      await show(undefined, 150);
      writeMasterMuted(deviceStorage(), true);
      await press(button('Ride Sweet spot'));
      await show(riding(), 150);
      expect(closedLine()).toBe('More · Sounds muted');
    });
  });

  it('plays the block notes and no tone with only the master on — #3663', async () => {
    // What an older build stored for a rider who turned sounds on: no tone and
    // no block-notes field, which read as their defaults.
    localStorage.setItem(
      CUES_STORAGE_KEY,
      JSON.stringify({ enabled: true, volume: 0.5, muted: false }),
    );
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    await show(riding(), 190);
    await show(riding({ nowRiding: '5 min at 95%', elapsedSeconds: 600 }), 230);
    expect(workoutRegion()).toBe('Now: 5 min at 95%');
    expect(output.calls.filter((call) => call.kind === 'playCue')).toEqual([
      expect.objectContaining({ cue: 'interval' }),
    ]);
    expect(output.count('startTone')).toBe(0);
    expect(output.count('setTone')).toBe(0);
    // SC 1.4.2's controls are still on the ride's own screen, and still the only ones.
    await openMore();
    expect(button('Mute sounds')).toBeDefined();
    expect(document.querySelector('.oyl-sound input[type="range"]')).not.toBeNull();
    // …and no switch for either new sound is added to it (#3663 §4).
    expect(document.body.textContent).not.toContain(TONE_LABEL);
    expect(document.body.textContent).not.toContain(BLOCK_NOTES_LABEL);
  });

  it('carries the "Now:" sentence with the block notes switched off — #3663', async () => {
    localStorage.setItem(
      CUES_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_CUES, enabled: true, tone: true, blockNotes: false }),
    );
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    expect(output.count('startTone')).toBe(1);
    await show(riding({ nowRiding: '5 min at 95%', elapsedSeconds: 600 }), 230);
    // A sound is never the only carrier: the sentence is offered without it.
    expect(workoutRegion()).toBe('Now: 5 min at 95%');
    expect(output.count('playCue')).toBe(0);
  });

  it('makes no call at all for a rider who did not turn sounds on', async () => {
    await show(undefined, 150);
    await press(button('Ride Sweet spot'));
    await show(riding(), 150);
    await show(riding({ nowRiding: '5 min at 95%' }), 230);
    expect(output.calls).toEqual([]);
  });
});

describe('the ride’s Mute sounds and the master mute — #2219', () => {
  it('does not claim the master was cleared when the device refused to keep it', async () => {
    // The graph reads the master back from storage, so a refused write leaves
    // every sound silent: the button must go on saying so.
    const refusing: PreferenceStorage = {
      getItem: (key) => (key === AUDIO_MIX_STORAGE_KEY ? '{"masterMuted":true}' : null),
      setItem: () => {
        throw new Error('quota');
      },
    };
    const changes: unknown[] = [];
    mounted = await mount(
      <SoundControls
        preference={{ ...DEFAULT_CUES, enabled: true }}
        storage={refusing}
        onChange={(next) => changes.push(next)}
      />,
    );
    await settle();
    expect(button('Mute sounds')?.getAttribute('aria-pressed')).toBe('true');
    await press(button('Mute sounds'));
    expect(button('Mute sounds')?.getAttribute('aria-pressed')).toBe('true');
    expect(changes).toEqual([]);
  });
});

describe('the workout sounds’ own switches on Settings — #3663', () => {
  function switchNamed(name: string): HTMLInputElement | undefined {
    return queryAll<HTMLInputElement>(document.body, 'input[role="switch"]').find(
      (each) => (each.closest('label')?.textContent ?? '').trim() === name,
    );
  }

  function describedBy(input: HTMLInputElement | undefined): string[] {
    return (input?.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((id) => id !== '')
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? `missing #${id}`);
  }

  async function settings(): Promise<void> {
    mounted = await mount(
      <SettingsView
        selection="look-and-sound"
        units="metric"
        onUnitsChange={() => undefined}
        onRiderMassChange={() => undefined}
      />,
    );
    await settle();
  }

  it('draws both, named and operable, the tone’s under Advanced, with the master off, and says when they play', async () => {
    await settings();
    expect(switchNamed('Play sounds during a ride')?.checked).toBe(false);
    const notes = switchNamed(BLOCK_NOTES_LABEL);
    const tone = switchNamed(TONE_LABEL);
    expect(notes?.type).toBe('checkbox');
    expect(tone?.type).toBe('checkbox');
    // Drawn, not merely mounted: no `hidden` and no closed disclosure above the
    // notes. The tone's switch is under the group's Advanced disclosure, closed
    // on a new device, and drawn once the rider opens it.
    expect(notes !== undefined && drawn(notes)).toBe(true);
    const advanced = tone?.closest('details');
    expect(advanced?.getAttribute('data-oyl-advanced')).toBe('settings-look-and-sound');
    expect(tone !== undefined && drawn(tone)).toBe(false);
    if (advanced !== null && advanced !== undefined) advanced.open = true;
    await settle();
    expect(tone !== undefined && drawn(tone)).toBe(true);
    expect(notes?.disabled).toBe(false);
    expect(tone?.disabled).toBe(false);
    expect(notes?.checked).toBe(true);
    expect(tone?.checked).toBe(false);
    expect(describedBy(tone)).toEqual([TONE_DESCRIPTION, SOUND_SWITCHES_NEED_MASTER]);
    expect(describedBy(notes)).toEqual([SOUND_SWITCHES_NEED_MASTER]);

    await press(tone);
    expect(switchNamed(TONE_LABEL)?.checked).toBe(true);
  });

  it('draws the countdown notes’ switch directly under the block notes’, operable, and says when it plays — #3664', async () => {
    await settings();
    const notes = switchNamed(BLOCK_NOTES_LABEL);
    const countdown = switchNamed(COUNTDOWN_LABEL);
    expect(countdown?.type).toBe('checkbox');
    expect(countdown !== undefined && drawn(countdown)).toBe(true);
    expect(countdown?.disabled).toBe(false);
    expect(countdown?.checked).toBe(true);
    // Directly under: the next switch in the document after the block notes'.
    const switches = queryAll<HTMLInputElement>(document.body, '.oyl-sounds input[role="switch"]');
    expect(switches.indexOf(countdown as HTMLInputElement)).toBe(
      switches.indexOf(notes as HTMLInputElement) + 1,
    );
    expect(countdown?.closest('label')?.className).toBe(notes?.closest('label')?.className);
    expect(describedBy(countdown)).toEqual([SOUND_SWITCHES_NEED_MASTER]);
    await press(countdown);
    expect(switchNamed(COUNTDOWN_LABEL)?.checked).toBe(false);
    expect(switchNamed(BLOCK_NOTES_LABEL)?.checked).toBe(true);
  });

  it('keeps both drawn with the master on, and drops only the sentence about the master', async () => {
    chooseSounds();
    await settings();
    expect(switchNamed('Play sounds during a ride')?.checked).toBe(true);
    expect(switchNamed(BLOCK_NOTES_LABEL)).toBeDefined();
    const tone = switchNamed(TONE_LABEL);
    expect(tone?.checked).toBe(true);
    expect(describedBy(tone)).toEqual([TONE_DESCRIPTION]);
    expect(switchNamed(BLOCK_NOTES_LABEL)?.hasAttribute('aria-describedby')).toBe(false);
    expect(document.body.textContent).not.toContain(SOUND_SWITCHES_NEED_MASTER);
  });
});
