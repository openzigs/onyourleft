// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **The HUD's *Pause* on a climb eases the trainer, and *Resume* brings the
 * climb back a step at a time** — #5056, ADR 0126.
 *
 * Every case rides the production path: the real `GameView`, picker, *Ride*
 * press and HUD, `gameTrainerPortOver` over the real ride controller, and the
 * #44 simulator's FTMS machine. What is asserted is every octet of the control
 * point, decoded, in order — `pause-clocks-wiring.test.tsx` holds a workout's
 * pause, which #5056 does not touch, the same way.
 *
 * The doubles are the store, the GL context, the frames and the clock. The
 * pause's own timer is faked, and nothing else is, so a paused second is one
 * second of the clock and four turns of that timer.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, seconds, watts } from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import { recordingSessionId } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';

import { roomPortOver } from '../net/room-port';
import { ManualClock, ScriptedRoom } from '../net/testing';
import type { RecordingCheckpointStore } from '../recording/recorder';
import { createRideController } from '../ride/controller';
import { RideSession } from '../ride/RideSession';
import { simulatedOpenTrainer } from '../ride/simulated-trainer-testing';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';

import { endRideAnswer } from './end-ride-testing';
import { GameView, type GameViewProps, type RidableRoute } from './GameView';
import type { LapRaceChoice } from './lap-race/choice';
import type { GameRenderer } from './port';
import { circuitRoute, northRoute } from './route-fixtures-testing';
import { gameTrainerPortOver } from './trainer-port';

const FRAME_MS = 250;
const FRAMES_PER_SECOND = 1000 / FRAME_MS;

/** Five kilometres climbing at a steady 6 %. */
const CLIMB: RidableRoute = {
  id: 'climb',
  name: 'Climb',
  profile: northRoute(5_000, (along) => 100 + along * 0.06),
  attempts: 0,
};
/** Five kilometres falling at a steady 6 %. */
const DESCENT: RidableRoute = {
  id: 'descent',
  name: 'Descent',
  profile: northRoute(5_000, (along) => 1_000 - along * 0.06),
  attempts: 0,
};
/** A loop of about 1.9 km that climbs at 6 % for all but its last 200 m. */
const CIRCUIT: RidableRoute = {
  id: 'circuit',
  name: 'Circuit',
  profile: circuitRoute(300, (along) =>
    along < 1_685 ? along * 0.06 : 101 - ((along - 1_685) * 101) / 200,
  ),
  attempts: 0,
};

/** A recording nobody keeps. */
const CHECKPOINTS: RecordingCheckpointStore = {
  putRecordingSession: (record) => Promise.resolve(record.id),
  appendRecordingChunk: () => Promise.resolve(1),
  readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
  recoverRecording: () => Promise.resolve(undefined),
  deleteRecordingSession: () => Promise.resolve(true),
};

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

let nowMs = 0;
/** The frames asked for and not cancelled: a cancelled one must not run, or a paused loop goes on. */
let pending = new Map<number, FrameRequestCallback>();
let frames = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  nowMs = 1_000_000;
  pending = new Map();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames += 1;
    pending.set(frames, callback);
    return frames;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const root = (): ParentNode => mounted?.container ?? document;

async function press(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error('no such control');
  await act(async () => {
    element.click();
    await Promise.resolve();
  });
  await settle();
}

const button = (name: string): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(root(), 'button').find(
    (each) => (each.textContent ?? '').trim() === name,
  );

/**
 * One write to the control point, as a rider would say it. To the whole
 * percent, because a road's own grade is read over a window and is a few
 * hundredths off its nominal one: `gradient-pause.test.ts` holds the tenths.
 */
function said(octets: readonly number[]): string {
  switch (octets[0]) {
    case 0x00:
      return 'ask for control';
    case 0x08:
      return 'stop';
    case 0x11: {
      const raw = (octets[3] ?? 0) | ((octets[4] ?? 0) << 8);
      return `${String(Math.round((raw > 0x7fff ? raw - 0x1_0000 : raw) / 100))} %`;
    }
    default:
      return `op ${String(octets[0])}`;
  }
}

async function onTheBench() {
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A' })],
  });
  const written: number[][] = [];
  let refuseControl = false;
  const controller = createRideController({
    transport,
    store: CHECKPOINTS,
    athleteId: ATHLETE_A,
    newSessionId: () => recordingSessionId('ride-5056'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, {
      written,
      get refuseControl() {
        return refuseControl;
      },
    }),
  });
  await controller.pair('trainer');
  return {
    controller,
    trainer: bench.device(deviceId('kickr')),
    /** A second of the ride controller's own clock, which no timer here moves. */
    secondPasses: () => {
      bench.advance(seconds(1));
    },
    /** Another app has the machine: it grants this one no control from here on. */
    refuseControl: () => {
      refuseControl = true;
    },
    /** Every gradient since the last call, in order, to the hundredth sent. */
    grades: () =>
      written
        .splice(0)
        .filter((octets) => octets[0] === 0x11)
        .map((octets) => {
          const raw = (octets[3] ?? 0) | ((octets[4] ?? 0) << 8);
          return (raw > 0x7fff ? raw - 0x1_0000 : raw) / 100;
        }),
    /** Every command since the last call, in order. */
    told: () => written.splice(0).map(said),
  };
}

type Bench = Awaited<ReturnType<typeof onTheBench>>;

/** A frame every quarter-second for `count` seconds. */
async function rideFor(count: number, each?: () => Promise<void>): Promise<void> {
  for (let frame = 0; frame < count * FRAMES_PER_SECOND; frame += 1) {
    await each?.();
    const due = [...pending.values()];
    pending = new Map();
    nowMs += FRAME_MS;
    await act(async () => {
      for (const callback of due) callback(nowMs);
      for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
    });
  }
}

/** `count` seconds of a pause: the clock, and the timers the page set. No frame is run. */
async function waitFor(count: number): Promise<void> {
  for (let quarter = 0; quarter < count * FRAMES_PER_SECOND; quarter += 1) {
    nowMs += FRAME_MS;
    await act(async () => {
      vi.advanceTimersByTime(FRAME_MS);
      for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
    });
  }
}

/** Open the game on `route`, set it up, and press *Ride*. */
async function start(
  bench: Bench,
  route: RidableRoute,
  props: Partial<GameViewProps> = {},
  setUp: () => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  mounted = await mount(
    <GameView
      port={{
        listRoutes: () => Promise.resolve([route]),
        loadGhost: () => Promise.resolve(undefined),
        readSensors: () => ({
          rider: { power: watts(250), live: true, paired: true },
          cadence: { value: 88, live: true, paired: true },
          heartRate: { value: 142, live: true, paired: true },
        }),
      }}
      trainer={gameTrainerPortOver(bench.controller)}
      renderer={() => Promise.resolve(renderer)}
      now={() => nowMs}
      {...props}
    />,
  );
  await settle();
  await setUp();
  await press(
    queryAll<HTMLButtonElement>(root(), 'button').find((each) =>
      (each.textContent ?? '').startsWith('Ride '),
    ),
  );
  for (let turn = 0; turn < 6; turn += 1) await settle();
}

/** On the 6 % climb, with the trainer holding it and nothing kept yet. */
async function climbing(): Promise<Bench> {
  const bench = await onTheBench();
  await start(bench, CLIMB);
  await rideFor(15);
  expect(bench.told().at(-1)).toBe('6 %');
  return bench;
}

/** What the HUD's one region last said. */
const announced = (): string =>
  mounted?.container.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';

/** What the HUD's trainer line reads, as it is drawn. */
const trainerLine = (): string =>
  /Trainer: simulating [^%]*%/.exec(mounted?.container.textContent ?? '')?.[0] ?? '';

describe('the HUD’s Pause on a climb eases the trainer to a flat road — #5056', () => {
  it('writes 4, 2 and 0 % a second apart, then nothing, and the climb back on Resume', async () => {
    const bench = await climbing();
    await press(button('Pause'));
    await waitFor(30);
    expect(bench.told()).toStrictEqual(['4 %', '2 %', '0 %']);
    // Read from the machine: it holds a flat road, and the app still holds control.
    expect(bench.trainer.inspect().ftms?.simulation?.grade).toBe(0);
    expect(bench.controller.getSnapshot().trainer.hasControl).toBe(true);

    await press(button('Resume'));
    await rideFor(8);
    expect(bench.told()).toStrictEqual(['2 %', '4 %', '6 %']);
  });

  it('is on the machine a step at a time: none of it before its second has passed', async () => {
    const bench = await climbing();
    await press(button('Pause'));
    // The trainer has held the climb for seconds, so the first step is the press's own.
    expect(bench.told()).toStrictEqual(['4 %']);
    await waitFor(0.75);
    expect(bench.told()).toStrictEqual([]);
    await waitFor(0.25);
    expect(bench.told()).toStrictEqual(['2 %']);
  });

  it('shows the rider what the trainer is being told as it eases', async () => {
    await climbing();
    await press(button('Pause'));
    await waitFor(4);
    expect(trainerLine()).toMatch(/simulating \D*0(\.0)?\s?%/);
  });

  it('goes back up from where the ease had got to when Resume is pressed during it', async () => {
    const bench = await climbing();
    await press(button('Pause'));
    await waitFor(1);
    await press(button('Resume'));
    await rideFor(8);
    expect(bench.told()).toStrictEqual(['4 %', '2 %', '4 %', '6 %']);
  });

  it('writes nothing for a pause on a descent, nor for its Resume', async () => {
    const bench = await onTheBench();
    await start(bench, DESCENT);
    await rideFor(15);
    expect(bench.told().at(-1)).toBe('-6 %');
    await press(button('Pause'));
    await waitFor(20);
    await press(button('Resume'));
    await rideFor(5);
    expect(bench.told()).toStrictEqual([]);
  });

  it('releases the trainer as ever when the ride is ended during the pause, and writes nothing after', async () => {
    const bench = await climbing();
    await press(button('Pause'));
    await waitFor(1);
    expect(bench.told()).toStrictEqual(['4 %', '2 %']);
    await press(button('End ride'));
    await press(endRideAnswer(document, 'Discard ride'));
    await press(endRideAnswer(document, 'Discard ride'));
    for (let turn = 0; turn < 10; turn += 1) await settle();
    await waitFor(5);
    // The controller's one release: the flat road, then the Stop.
    expect(bench.told()).toStrictEqual(['0 %', 'stop']);
  });

  it('writes nothing to a trainer whose link drops during the pause, says so, and nothing on Resume', async () => {
    const bench = await climbing();
    await press(button('Pause'));
    await waitFor(1);
    expect(bench.told()).toStrictEqual(['4 %', '2 %']);
    await act(async () => {
      bench.trainer.script({ kind: 'disconnect' });
      await Promise.resolve();
    });
    await waitFor(5);
    // Said while the ride is still paused, when no frame runs to say it.
    expect(announced()).toMatch(/^Trainer: /);
    await press(button('Resume'));
    await rideFor(8);
    expect(bench.told()).toStrictEqual([]);
  });

  it('makes the refused step again, and none higher, when control is taken and granted back', async () => {
    const bench = await climbing();
    await press(button('Pause'));
    expect(bench.told()).toStrictEqual(['4 %']);
    bench.trainer.script({ kind: 'control-permission-lost' });
    await waitFor(5);
    // The client asks again itself, as on a ride (`fitness-machine-control.ts`).
    expect(bench.told()).toStrictEqual(['2 %', 'ask for control', '2 %', '0 %']);
  });

  it('writes nothing more once another app keeps control, and says so', async () => {
    const bench = await climbing();
    await press(button('Pause'));
    expect(bench.told()).toStrictEqual(['4 %']);
    bench.refuseControl();
    bench.trainer.script({ kind: 'control-permission-lost' });
    await waitFor(5);
    expect(announced()).toContain('has not granted control');
    // On the screen too, as a fault on a ride is.
    expect(queryAll(root(), '.oyl-status').map((each) => each.textContent ?? '')).toContainEqual(
      expect.stringContaining('has not granted control'),
    );
    await press(button('Resume'));
    await rideFor(4);
    expect(bench.told()).toStrictEqual(['2 %', 'ask for control']);
  });
});

describe('a ride that ends on a descent walks the trainer up to a flat road, then stops it', () => {
  /**
   * The rest of the walk after its first step to −4 %. The road's own grade is a
   * few hundredths past 6 %, so the step before the flat road is those
   * hundredths, which `said` rounds away.
   */
  const THE_REST = ['-2 %', '0 %', '0 %', 'stop'];

  /** On the 6 % descent, with the app's own ride clock mounted above the screen, as `AppShell` mounts it. */
  async function descending(): Promise<{ readonly bench: Bench; readonly clock: Mounted }> {
    const bench = await onTheBench();
    const clock = await mount(<RideSession controller={bench.controller} />);
    await start(bench, DESCENT);
    await rideFor(15);
    expect(bench.told().at(-1)).toBe('-6 %');
    bench.secondPasses();
    return { bench, clock };
  }
  /** `count` seconds after the ride: the page's timers and the ride's clock. */
  async function secondsAfter(bench: Bench, count: number): Promise<void> {
    for (let each = 0; each < count; each += 1) {
      bench.secondPasses();
      await waitFor(1);
      await settle();
    }
  }

  it('ended by its button: the picker is back at once, and the walk goes on under it', async () => {
    const { bench, clock } = await descending();
    await press(button('End ride'));
    await press(endRideAnswer(document, 'Discard ride'));
    await press(endRideAnswer(document, 'Discard ride'));
    expect(bench.told()).toStrictEqual(['-4 %']);
    expect(queryAll(root(), 'button').some((each) => each.textContent?.startsWith('Ride '))).toBe(
      true,
    );
    await secondsAfter(bench, 6);
    expect(bench.told()).toStrictEqual(THE_REST);
    clock.unmount();
  });

  it('left by leaving the screen: the same, with the game gone', async () => {
    const { bench, clock } = await descending();
    mounted?.unmount();
    mounted = undefined;
    await settle();
    expect(bench.told()).toStrictEqual(['-4 %']);
    await secondsAfter(bench, 6);
    expect(bench.told()).toStrictEqual(THE_REST);
    clock.unmount();
  });

  it('cut off by a lost link: the next ride climbs from the grade the trainer was left on', async () => {
    const { bench, clock } = await descending();
    mounted?.unmount();
    mounted = undefined;
    await settle();
    expect(bench.told()).toStrictEqual(['-4 %']);
    bench.trainer.script({ kind: 'disconnect' });
    await settle();
    await bench.controller.unpair(deviceId('kickr'));
    await bench.controller.pair('trainer');
    for (let turn = 0; turn < 6; turn += 1) await settle();
    // The recording goes on, so the Stop is owed until its end; and no grade goes out.
    expect(bench.told()).toStrictEqual([]);

    await start(bench, CLIMB);
    await rideFor(8);
    expect(bench.told().slice(0, 5)).toStrictEqual([
      'ask for control',
      '-2 %',
      '0 %',
      '2 %',
      '4 %',
    ]);
    clock.unmount();
  });

  it('and the next ride, started during the walk, climbs from the flat road after the Stop', async () => {
    const { bench, clock } = await descending();
    mounted?.unmount();
    mounted = undefined;
    await settle();
    await start(bench, CLIMB);
    await rideFor(3);
    expect(bench.told()).toStrictEqual(['-4 %']);
    await secondsAfter(bench, 4);
    await rideFor(6);
    expect(bench.told().slice(0, 6)).toStrictEqual([...THE_REST, '2 %', '4 %']);
    clock.unmount();
  });
});

describe('a refusal is said once for each step refused — the review of #5061', () => {
  /** A trainer that answers each gradient half a second late, and refuses the ones it is told to. */
  function slowTrainer(bench: Bench, refuses: () => boolean): GameViewProps['trainer'] {
    const port = gameTrainerPortOver(bench.controller);
    return {
      ...port,
      readTrainer: () => {
        const found = port.readTrainer();
        const { control } = found;
        if (found.kind !== 'ready' || control === undefined) return found;
        return {
          ...found,
          control: {
            letGo: () => control.letGo(),
            setSimulationParameters: async (parameters) => {
              const refused = refuses();
              const due = nowMs + 2 * FRAME_MS;
              await new Promise<void>((resolve) => {
                const timer = setInterval(() => {
                  if (nowMs < due) return;
                  clearInterval(timer);
                  resolve();
                }, FRAME_MS);
              });
              if (refused) throw new Error('not now');
              await control.setSimulationParameters(parameters);
            },
          },
        };
      },
    };
  }

  /** The region's text at each change of it, over `count` seconds of a pause. */
  async function saidOver(count: number): Promise<string[]> {
    const heard: string[] = [];
    let last = announced();
    for (let quarter = 0; quarter < count * FRAMES_PER_SECOND; quarter += 1) {
      await waitFor(1 / FRAMES_PER_SECOND);
      if (announced() !== last) heard.push((last = announced()));
    }
    return heard;
  }

  const REFUSED = 'Trainer: The trainer refused that gradient. The next one will be sent again.';

  /** Paused on the 6 % climb, over a trainer whose answers `refusing.now` decides. */
  async function pausedOver(refusing: { now: boolean }): Promise<Bench> {
    const bench = await onTheBench();
    await start(bench, CLIMB, { trainer: slowTrainer(bench, () => refusing.now) });
    // The slow answers need the timers as well as the frames.
    await rideFor(20, () => {
      vi.advanceTimersByTime(FRAME_MS);
      return Promise.resolve();
    });
    expect(bench.told().at(-1)).toBe('6 %');
    return bench;
  }

  it('says it once while the same step goes on being refused', async () => {
    const refusing = { now: false };
    await pausedOver(refusing);
    refusing.now = true;
    await press(button('Pause'));
    expect(await saidOver(12)).toStrictEqual([REFUSED]);
  });

  it('says it again, in the same words, when a later step is refused after one has landed', async () => {
    const refusing = { now: false };
    const bench = await pausedOver(refusing);
    refusing.now = true;
    await press(button('Pause'));
    expect(await saidOver(3)).toStrictEqual([REFUSED]);
    expect(bench.told()).toStrictEqual([]);

    refusing.now = false;
    let landed: string[] = [];
    for (let quarter = 0; quarter < 20 && landed.length === 0; quarter += 1) {
      await waitFor(0.25);
      landed = bench.told();
    }
    expect(landed).toStrictEqual(['4 %']);
    refusing.now = true;
    // Emptied first: a live region set to the text it already holds says nothing.
    expect(await saidOver(8)).toStrictEqual(['', REFUSED]);
    expect(bench.told()).toStrictEqual([]);
  });

  describe('while *End ride* is asking, its question keeps the HUD’s region', () => {
    const asking = (): boolean => root().querySelector('[data-oyl-end-ride]') !== null;
    /** Whether the refusal is on the screen: the trainer has refused, and no step is on its way. */
    const standing = (): boolean =>
      queryAll(root(), '.oyl-status').some((each) =>
        (each.textContent ?? '').includes('The trainer refused that gradient'),
      );

    /** Paused with one refusal said and the step after it on the trainer; the next is refused. */
    async function aSecondRefusalAhead(): Promise<void> {
      const refusing = { now: false };
      const bench = await pausedOver(refusing);
      refusing.now = true;
      await press(button('Pause'));
      expect(await saidOver(3)).toStrictEqual([REFUSED]);
      refusing.now = false;
      let landed: string[] = [];
      for (let quarter = 0; quarter < 20 && landed.length === 0; quarter += 1) {
        await waitFor(0.25);
        landed = bench.told();
      }
      expect(landed).toStrictEqual(['4 %']);
      refusing.now = true;
    }

    it('through a first refusal, which is said once the question is closed', async () => {
      const refusing = { now: false };
      await pausedOver(refusing);
      refusing.now = true;
      await press(button('Pause'));
      await press(button('End ride'));
      const question = announced();
      expect(question).toMatch(/^End this ride\?/);
      expect(await saidOver(6)).toStrictEqual([]);
      expect(asking()).toBe(true);
      await press(endRideAnswer(document, 'Keep riding'));
      expect(await saidOver(6)).toStrictEqual([REFUSED]);
    });

    it('through a later refusal in the same words, which is said once the question is closed', async () => {
      await aSecondRefusalAhead();
      await press(button('End ride'));
      expect(announced()).toMatch(/^End this ride\?/);
      expect(await saidOver(8)).toStrictEqual([]);
      await press(endRideAnswer(document, 'Keep riding'));
      expect(await saidOver(6)).toStrictEqual([REFUSED]);
    });

    it('when it is opened in the quarter-second the region is empty', async () => {
      await aSecondRefusalAhead();
      for (let quarter = 0; quarter < 32 && announced() !== ''; quarter += 1) await waitFor(0.25);
      expect(announced()).toBe('');
      await press(button('End ride'));
      expect(announced()).toMatch(/^End this ride\?/);
      expect(await saidOver(6)).toStrictEqual([]);
      await press(endRideAnswer(document, 'Keep riding'));
      expect(await saidOver(6)).toStrictEqual([REFUSED]);
    });

    it('a refusal that later steps have put right is never said', async () => {
      const refusing = { now: false };
      const bench = await pausedOver(refusing);
      refusing.now = true;
      await press(button('Pause'));
      await press(button('End ride'));
      for (let quarter = 0; quarter < 20 && !standing(); quarter += 1) await waitFor(0.25);
      expect(standing()).toBe(true);
      refusing.now = false;
      expect(await saidOver(12)).toStrictEqual([]);
      expect(bench.told()).toStrictEqual(['4 %', '2 %', '0 %']);
      await press(endRideAnswer(document, 'Keep riding'));
      const heard = [announced(), ...(await saidOver(6))];
      await press(button('Resume'));
      await rideFor(0.25);
      expect([...heard, announced()]).not.toContain(REFUSED);
    });

    it('nor is one put right in the moment before the question is closed', async () => {
      const refusing = { now: false };
      const bench = await pausedOver(refusing);
      refusing.now = true;
      await press(button('Pause'));
      await press(button('End ride'));
      for (let quarter = 0; quarter < 20 && !standing(); quarter += 1) await waitFor(0.25);
      refusing.now = false;
      let landed: string[] = [];
      for (let quarter = 0; quarter < 20 && landed.length === 0; quarter += 1) {
        await waitFor(0.25);
        landed = bench.told();
      }
      expect(landed).toStrictEqual(['4 %']);
      await press(endRideAnswer(document, 'Keep riding'));
      expect([announced(), ...(await saidOver(6))]).not.toContain(REFUSED);
    });

    it('a refusal is not forgotten while the step after it is unanswered, and is said once', async () => {
      const refusing = { now: false };
      await pausedOver(refusing);
      refusing.now = true;
      await press(button('Pause'));
      await press(button('End ride'));
      for (let quarter = 0; quarter < 20 && !standing(); quarter += 1) await waitFor(0.25);
      // The step is made again, and is on its way: nothing has landed.
      for (let quarter = 0; quarter < 20 && standing(); quarter += 1) await waitFor(0.25);
      expect(standing()).toBe(false);
      await waitFor(0.25);
      await press(endRideAnswer(document, 'Keep riding'));
      expect([announced(), ...(await saidOver(8))].filter((each) => each === REFUSED)).toHaveLength(
        1,
      );
    });

    it('a refusal the rider has heard is not said again by the ride after *Resume*', async () => {
      const refusing = { now: false };
      await pausedOver(refusing);
      refusing.now = true;
      await press(button('Pause'));
      expect(await saidOver(3)).toStrictEqual([REFUSED]);
      await press(button('End ride'));
      await press(endRideAnswer(document, 'Keep riding'));
      for (let quarter = 0; quarter < 20 && !standing(); quarter += 1) await waitFor(0.25);
      expect(standing()).toBe(true);
      refusing.now = false;
      const before = announced();
      expect(before).not.toBe(REFUSED);
      await press(button('Resume'));
      await rideFor(0.25);
      expect(announced()).toBe(before);
    });

    it('and a refusal still standing is said by the first frame after *Resume*', async () => {
      const refusing = { now: false };
      await pausedOver(refusing);
      refusing.now = true;
      await press(button('Pause'));
      await press(button('End ride'));
      for (let quarter = 0; quarter < 20 && !standing(); quarter += 1) await waitFor(0.25);
      expect(standing()).toBe(true);
      // Every write from here on lands, so nothing else would say it.
      refusing.now = false;
      await press(endRideAnswer(document, 'Keep riding'));
      await press(button('Resume'));
      await rideFor(0.25);
      expect(announced()).toBe(REFUSED);
    });

    it('and the refusal is said on the ride when *Resume* follows at once', async () => {
      await aSecondRefusalAhead();
      await press(button('End ride'));
      expect(await saidOver(8)).toStrictEqual([]);
      await press(endRideAnswer(document, 'Keep riding'));
      await press(button('Resume'));
      await rideFor(4, () => {
        vi.advanceTimersByTime(FRAME_MS);
        return Promise.resolve();
      });
      expect(announced()).toBe(REFUSED);
    });
  });
});

describe('two writes are a second apart however the pauses fall — the re-review of #5061', () => {
  /** A free ride in a room, on the 6 % climb. Its clock is the room's: a pause does not stop it. */
  async function inARoom(): Promise<{ bench: Bench; each: () => Promise<void> }> {
    const bench = await onTheBench();
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    await start(bench, CLIMB, {
      room: roomPortOver(() => room.link(), { timers: clock, now: () => nowMs }),
      roomId: 'room-1',
      riderMass: kilograms(72),
    });
    room.accept();
    room.welcome(0);
    return { bench, each: () => clock.advance(FRAME_MS) };
  }
  async function alone(): Promise<{ bench: Bench; each: () => Promise<void> }> {
    const bench = await onTheBench();
    await start(bench, CLIMB);
    return { bench, each: () => Promise.resolve() };
  }

  /** What was written, and at which second of the wall clock. */
  function log(bench: Bench) {
    const from = nowMs;
    const writes: { readonly at: number; readonly grade: number }[] = [];
    return {
      writes,
      note: () => {
        for (const grade of bench.grades()) writes.push({ at: (nowMs - from) / 1000, grade });
      },
    };
  }

  /** The gaps between one write and the next, in seconds, that are under one. */
  const tooClose = (writes: readonly { readonly at: number }[]): number[] =>
    writes
      .slice(1)
      .map(({ at }, index) => at - (writes[index]?.at ?? 0))
      .filter((gap) => gap < 1);

  it('in a room, when *Resume* and *Pause* fall with no frame between them', async () => {
    const { bench, each } = await inARoom();
    await rideFor(15, each);
    expect(bench.told().at(-1)).toBe('6 %');
    const { writes, note } = log(bench);
    await press(button('Pause'));
    note();
    for (let quarter = 0; quarter < 5; quarter += 1) {
      await waitFor(0.25);
      note();
    }
    await press(button('Resume'));
    await press(button('Pause'));
    note();
    for (let quarter = 0; quarter < 4; quarter += 1) {
      await waitFor(0.25);
      note();
    }
    await press(button('Resume'));
    for (let quarter = 0; quarter < 16; quarter += 1) {
      await rideFor(0.25, each);
      note();
    }
    expect(tooClose(writes)).toStrictEqual([]);
    expect(writes.map(({ grade }) => Math.round(grade))).toStrictEqual([4, 2, 0, 2, 4, 6]);
  });

  it.each([
    ['in a room', inARoom],
    ['alone', alone],
  ])('%s, when no frame has run for a while before *Pause*', async (_name, ride) => {
    const { bench, each } = await ride();
    await rideFor(15, each);
    bench.told();
    const { writes, note } = log(bench);
    nowMs += 750;
    await press(button('Pause'));
    note();
    await waitFor(0.25);
    note();
    await press(button('Resume'));
    for (let quarter = 0; quarter < 8; quarter += 1) {
      await rideFor(0.25, each);
      note();
    }
    expect(writes.length).toBeGreaterThan(1);
    expect(tooClose(writes)).toStrictEqual([]);
  });

  it('in a race held on its line, when *Pause* follows soon after a long pause', async () => {
    const bench = await onTheBench();
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    await start(bench, CLIMB, {
      room: roomPortOver(() => room.link(), { timers: clock, now: () => nowMs }),
      roomId: 'room-1',
      riderMass: kilograms(72),
    });
    room.accept();
    room.welcome(0, 'race');
    const each = (): Promise<void> => clock.advance(FRAME_MS);
    await rideFor(15, each);
    bench.told();
    await press(button('Pause'));
    await waitFor(60);
    bench.told();
    const { writes, note } = log(bench);
    await press(button('Resume'));
    for (let quarter = 0; quarter < 16 && writes.length === 0; quarter += 1) {
      await rideFor(0.25, each);
      note();
    }
    // The line's clock did not count the minute, and neither may this pause's.
    await press(button('Pause'));
    note();
    for (let quarter = 0; quarter < 8; quarter += 1) {
      await waitFor(0.25);
      note();
    }
    expect(writes.map(({ grade }) => Math.round(grade))).toStrictEqual([2, 0]);
    expect(tooClose(writes)).toStrictEqual([]);
  });

  it.each(
    [1, 2, 3, 4, 5, 6].flatMap((seed) => [
      { name: 'in a room', ride: inARoom, seed },
      { name: 'alone', ride: alone, seed },
    ]),
  )('$name, over a random run of presses, frames and stalls ($seed)', async ({ ride, seed }) => {
    let state = seed * 7919;
    const below = (count: number): number => {
      state = (state * 48_271) % 0x7fff_ffff;
      return state % count;
    };
    const { bench, each } = await ride();
    await rideFor(15, each);
    let held = bench.grades().at(-1) ?? Number.NaN;
    const { writes, note } = log(bench);
    let paused = false;
    const harder: number[] = [];
    const steps: number[] = [];
    const look = (whilePaused: boolean): void => {
      const before = writes.length;
      note();
      for (const { grade } of writes.slice(before)) {
        if (whilePaused && grade > held) harder.push(grade);
        steps.push(Math.abs(grade - held));
        held = grade;
      }
    };
    for (let turn = 0; turn < 240; turn += 1) {
      const what = below(10);
      if (what < 4) {
        await press(button(paused ? 'Resume' : 'Pause'));
        paused = !paused;
      } else if (what === 4) {
        nowMs += FRAME_MS * (1 + below(3));
      } else if (paused) {
        await waitFor(0.25);
      } else {
        await rideFor(0.25, each);
      }
      look(paused);
    }
    expect(writes.length).toBeGreaterThan(10);
    expect(tooClose(writes)).toStrictEqual([]);
    expect(harder).toStrictEqual([]);
    // A step of 2 %, and the hundredth the wire rounds each grade to.
    expect(Math.max(...steps)).toBeLessThanOrEqual(2.01 + 1e-9);
    // And never past the climb itself.
    expect(Math.max(...writes.map(({ grade }) => grade))).toBeLessThanOrEqual(6.01);
  });
});

describe('the ease holds in every game ride that drives the gradient — #5056', () => {
  it('a group ride', async () => {
    const bench = await onTheBench();
    await start(bench, CLIMB, {}, async () => {
      await press(
        queryAll<HTMLInputElement>(root(), 'input[type="checkbox"]').find((input) =>
          (input.closest('label')?.textContent ?? '').includes('Ride with a group'),
        ),
      );
    });
    await rideFor(15);
    expect(bench.told().at(-1)).toBe('6 %');
    await press(button('Pause'));
    await waitFor(10);
    expect(bench.told()).toStrictEqual(['4 %', '2 %', '0 %']);
    await press(button('Resume'));
    await rideFor(8);
    expect(bench.told()).toStrictEqual(['2 %', '4 %', '6 %']);
  });

  it('a lap race against bots', async () => {
    const race: LapRaceChoice = { laps: 2, bots: 3, tier: 'brisk', itemsOn: false };
    const bench = await onTheBench();
    await start(bench, CIRCUIT, { lapRace: race });
    await rideFor(20);
    const before = Number.parseFloat(bench.told().at(-1) ?? '');
    expect(before).toBeGreaterThan(5);
    await press(button('Pause'));
    await waitFor(10);
    const eased = bench.told().map((each) => Number.parseFloat(each));
    expect(eased).toHaveLength(3);
    expect(eased[0]).toBeCloseTo(before - 2, 0);
    expect(eased.at(-1)).toBe(0);
    await press(button('Resume'));
    await rideFor(4);
    expect(bench.told().slice(0, 2)).toStrictEqual(['2 %', '4 %']);
  });

  it('a race in a room, held on its line, whose clock does not count the pause', async () => {
    const bench = await onTheBench();
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    await start(bench, CLIMB, {
      room: roomPortOver(() => room.link(), { timers: clock, now: () => nowMs }),
      roomId: 'room-1',
      riderMass: kilograms(72),
    });
    room.accept();
    room.welcome(0, 'race');
    const inTheRoom = async (): Promise<void> => {
      await clock.advance(FRAME_MS);
    };
    await rideFor(15, inTheRoom);
    // On the line, where the road's grade is read over half a window.
    const line = Number.parseFloat(bench.told().at(-1) ?? '');
    expect(line).toBeGreaterThan(2);
    await press(button('Pause'));
    // On the press: the seconds spent on the line are seconds the trainer held it.
    expect(bench.told()).toHaveLength(1);
    await waitFor(60);
    expect(bench.told().at(-1)).toBe('0 %');
    await press(button('Resume'));
    // Within seconds of Resume, and not a minute later.
    await rideFor(5, inTheRoom);
    const back = bench.told().map((each) => Number.parseFloat(each));
    expect(back[0]).toBe(2);
    expect(back.at(-1)).toBe(line);
  });
});

it('keeps no timer once the ride goes on or has ended', async () => {
  await climbing();
  const riding = vi.getTimerCount();
  await press(button('Pause'));
  expect(vi.getTimerCount()).toBe(riding + 1);
  await press(button('Resume'));
  expect(vi.getTimerCount()).toBe(riding);
  await press(button('Pause'));
  await waitFor(seconds(1));
  mounted?.unmount();
  mounted = undefined;
  expect(vi.getTimerCount()).toBe(0);
});

/** Renders nothing until told to throw, which no boundary here catches. */
function Crash({ now }: { readonly now: boolean }): null {
  if (now) throw new Error('a render that throws');
  return null;
}

describe('a crash that takes the whole page down on a descent lets the trainer go', () => {
  it.each(['above the game', 'below the game'])(
    'with the ride’s clock %s: the flat road and one Stop, in the same pass',
    async (where) => {
      const bench = await onTheBench();
      const page = (crash: boolean) => {
        const clock = <RideSession key="clock" controller={bench.controller} />;
        const game = (
          <GameView
            key="game"
            port={{
              listRoutes: () => Promise.resolve([DESCENT]),
              loadGhost: () => Promise.resolve(undefined),
              readSensors: () => ({
                rider: { power: watts(250), live: true, paired: true },
                cadence: { value: 88, live: true, paired: true },
                heartRate: { value: 142, live: true, paired: true },
              }),
            }}
            trainer={trainer}
            renderer={create}
            now={clockNow}
          />
        );
        return (
          <>
            {where === 'above the game' ? [clock, game] : [game, clock]}
            <Crash now={crash} />
          </>
        );
      };
      const trainer = gameTrainerPortOver(bench.controller);
      const create = () => Promise.resolve(renderer);
      const clockNow = () => nowMs;
      mounted = await mount(page(false));
      await settle();
      await press(
        queryAll<HTMLButtonElement>(root(), 'button').find((each) =>
          (each.textContent ?? '').startsWith('Ride '),
        ),
      );
      for (let turn = 0; turn < 6; turn += 1) await settle();
      await rideFor(15);
      expect(bench.told().at(-1)).toBe('-6 %');

      await expect(mounted.rerender(page(true))).rejects.toThrow('a render that throws');
      for (let turn = 0; turn < 6; turn += 1) await settle();
      expect(mounted.container.textContent).toBe('');
      const told = bench.told();
      expect(told.slice(-2)).toStrictEqual(['0 %', 'stop']);
      expect(told.filter((each) => each === 'stop')).toHaveLength(1);

      // Nothing is left to send it, and nothing sends it twice.
      await waitFor(10);
      expect(bench.told()).toStrictEqual([]);
    },
  );
});
