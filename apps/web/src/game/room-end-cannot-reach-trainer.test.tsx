// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **An owner ending a room touches nobody's trainer** — #2612, epic #2601's
 * "no trainer control from anywhere in this area". When the instance's owner
 * ends a room from Operate, every socket in it is sent `refuse room-closed`
 * and closed `4005` (`apps/instance` §`RoomHost.end`). A rider in that room
 * may be in an ERG workout, with the trainer holding a target power under
 * their legs: they go on riding solo, and their device goes on recording
 * (ADR 0036 D-3). Nothing on the close may set, ease or release resistance.
 *
 * The run is the real `GameView`, the real ride controller `main.tsx` builds,
 * its real `createTrainerControl`, and the #44 simulator's FTMS trainer, read
 * back as the OCTETS on its control point (`ride/simulated-trainer-testing.ts`)
 * — as `draft-cannot-reach-trainer.test.tsx` reads them — with the room's half
 * of the wire scripted (`net/testing.ts`). The workout is one long steady
 * block, so after its first target nothing on the wire is the workout's: any
 * write after the close is the close's.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, seconds, thresholdShare, unixSeconds, watts } from '@onyourleft/domain';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import { recordingSessionId, workoutId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';

import { roomPortOver } from '../net/room-port';
import { RETURN_GRACE_MS } from '../net/room-session';
import { frameRider, ManualClock, ScriptedForeground, ScriptedRoom } from '../net/testing';
import type { RecordingCheckpointStore } from '../recording/recorder';
import { createRideController, type RideController } from '../ride/controller';
import { simulatedOpenTrainer } from '../ride/simulated-trainer-testing';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { GameView, type GamePort } from './GameView';
import type { GameRenderer } from './port';
import { ROOM_GONE_TEXT, ROOM_LOST_TEXT, ROOM_REFUSED_TEXT } from './room-ride';
import { rollingRoute } from './route-fixtures-testing';
import { gameTrainerPortOver } from './trainer-port';

/** The ride's own simulation, unchanged, with the draft it was last given. */
const seen = vi.hoisted(() => ({ ride: () => ({ distance: 0, speed: 0 }), draft: 1 }));

vi.mock('./simulation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./simulation')>();
  class SeenSimulation extends actual.GameSimulation {
    constructor(...args: ConstructorParameters<typeof actual.GameSimulation>) {
      super(...args);
      seen.ride = () => this.state.ride;
      seen.draft = 1;
    }
    override draftWith(k: number): void {
      seen.draft = k;
      super.draftWith(k);
    }
  }
  return { ...actual, GameSimulation: SeenSimulation };
});

const FRAME_MS = 250;
const THRESHOLD = watts(250);

const CHECKPOINTS: RecordingCheckpointStore = {
  putRecordingSession: (record) => Promise.resolve(record.id),
  appendRecordingChunk: () => Promise.resolve(1),
  readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
  recoverRecording: () => Promise.resolve(undefined),
  deleteRecordingSession: () => Promise.resolve(true),
};

/** One steady block for the whole ride: the workout writes its target once. */
const steady: WorkoutRecord = {
  id: workoutId('w2612-steady'),
  createdBy: ATHLETE_A,
  name: 'Steady',
  workout: {
    name: 'Steady',
    blocks: [{ kind: 'steady', seconds: seconds(3600), target: thresholdShare(0.8) }],
  },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
let controller: RideController | undefined;
let clock: ManualClock;

beforeEach(() => {
  pending = [];
  nowMs = 1_000_000;
  clock = new ManualClock();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  controller?.dispose();
  controller = undefined;
  vi.unstubAllGlobals();
});

function pedalling(): GamePort {
  return {
    listRoutes: () =>
      Promise.resolve([
        { id: 'route-rolling', name: 'Rolling', profile: rollingRoute(), attempts: 0 },
      ]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(200), live: true, paired: true },
      cadence: { value: 88, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
}

function blankRenderer(): GameRenderer {
  return {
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
}

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) await settle();
}

describe('an owner ending a room sends nothing to a rider’s trainer — #2612', () => {
  it('delivers the 4005 close to a rider in an ERG workout, who rides on alone with no trainer command', async () => {
    const { transport, bench } = createSimulator({
      devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A' })],
    });
    const written: number[][] = [];
    const own = createRideController({
      transport,
      store: CHECKPOINTS,
      athleteId: ATHLETE_A,
      newSessionId: () => recordingSessionId('ride-2612'),
      now: () => bench.now,
      openTrainer: simulatedOpenTrainer(bench, { written }),
    });
    controller = own;
    await own.pair('trainer');
    await own.requestTrainerControl();
    await own.start();
    expect(own.startWorkout(steady, THRESHOLD)).toBe(true);

    const room = new ScriptedRoom();
    mounted = await mount(
      <GameView
        port={pedalling()}
        trainer={gameTrainerPortOver(own)}
        renderer={() => Promise.resolve(blankRenderer())}
        now={() => nowMs}
        riderMass={kilograms(72)}
        room={roomPortOver((mass) => room.link(mass), { timers: clock, now: () => nowMs })}
        roomId="room-1"
      />,
    );
    await settle();
    const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
    await act(async () => {
      ride?.click();
      await Promise.resolve();
    });
    await flush();
    room.accept();
    room.welcome(0);

    async function frames(count: number): Promise<void> {
      for (let index = 0; index < count; index += 1) {
        const next = pending.shift();
        if (next === undefined) throw new Error('the ride stopped asking for frames');
        nowMs += FRAME_MS;
        await clock.advance(FRAME_MS);
        await act(async () => {
          if (Math.floor(nowMs / 1000) > Math.floor((nowMs - FRAME_MS) / 1000)) {
            bench.advance(seconds(1));
            await own.tick(bench.now);
          }
          next(nowMs);
          await Promise.resolve();
        });
        await settle();
      }
    }

    // Riding in the room, the workout's one target set.
    await frames(12);
    expect(written.length).toBeGreaterThan(0);
    const beforeTheClose = written.length;
    await frames(8);
    // The control: the workout writes nothing more on its own in a span this long.
    expect(written.length).toBe(beforeTheClose);

    // The owner ends the room: the instance's refusal, then its close.
    room.send({ type: 'refuse', reason: 'room-closed' });
    room.closeFromServer(4005, 'room-closed');
    await frames(8);

    expect(mounted.container.textContent).toContain(ROOM_REFUSED_TEXT['room-closed']);
    // Nothing reached the trainer's control point on or after the close.
    expect(written.slice(beforeTheClose)).toEqual([]);
    // The ride goes on: the view still asks for frames, the device is still
    // recording (ADR 0036 D-3), and the workout still holds the trainer.
    expect(pending.length).toBeGreaterThan(0);
    const after = own.getSnapshot();
    expect(after.phase).toBe('recording');
    expect(after.workout).toBeDefined();
    const samples = after.sampleCount;
    await frames(8);
    expect(own.getSnapshot().sampleCount).toBeGreaterThan(samples);
    expect(written.slice(beforeTheClose)).toEqual([]);
  });
});

/**
 * #3750: the app goes to the background mid-room and comes back. The link
 * died while it was away with no close event; on return the session finds it
 * dead and rejoins on a fresh ticket — or, away past the rejoin window, gives
 * the seat up. The trainer is sent the same octets, write for write, as the
 * same ride with no interruption: a lost or restored link changes no
 * resistance and no ERG target.
 */
describe('the app going to the background mid-room sends nothing to the trainer — #3750', () => {
  type Interruption = 'none' | 'back-in-20-s' | 'away-past-the-window' | 'let-go';
  type Riding = 'workout' | 'gradient';
  /** Alone on the road, or 4 m behind another rider in a room of this kind. */
  type Company = 'alone' | 'drafting in a ride' | 'drafting in a race';

  interface Ridden {
    readonly written: readonly (readonly number[])[];
    readonly room: ScriptedRoom;
    readonly text: string;
    readonly samplesGrew: boolean;
    readonly lostShown: boolean;
    /** How many writes there were when the interruption came, and the draft then and at the end. */
    readonly writesBefore: number;
    readonly draftBefore: number;
    readonly draftAfter: number;
  }

  async function rideThroughTheRoom(
    interruption: Interruption,
    riding: Riding = 'workout',
    company: Company = 'alone',
  ): Promise<Ridden> {
    pending = [];
    nowMs = 1_000_000;
    clock = new ManualClock();
    const { transport, bench } = createSimulator({
      devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A' })],
    });
    const written: number[][] = [];
    const own = createRideController({
      transport,
      store: CHECKPOINTS,
      athleteId: ATHLETE_A,
      newSessionId: () => recordingSessionId('ride-3750'),
      now: () => bench.now,
      openTrainer: simulatedOpenTrainer(bench, { written }),
    });
    controller = own;
    await own.pair('trainer');
    await own.requestTrainerControl();
    await own.start();
    if (riding === 'workout') expect(own.startWorkout(steady, THRESHOLD)).toBe(true);

    const room = new ScriptedRoom();
    const foreground = new ScriptedForeground();
    mounted = await mount(
      <GameView
        port={pedalling()}
        trainer={gameTrainerPortOver(own)}
        renderer={() => Promise.resolve(blankRenderer())}
        now={() => nowMs}
        riderMass={kilograms(72)}
        room={roomPortOver((mass) => room.link(mass), {
          timers: clock,
          now: () => nowMs,
          wallNow: clock.wallNow,
          foreground,
        })}
        roomId="room-1"
      />,
    );
    await settle();
    const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
    await act(async () => {
      ride?.click();
      await Promise.resolve();
    });
    await flush();
    room.accept();
    room.welcome(0, company === 'drafting in a race' ? 'race' : 'ride');

    let tick = 0;
    let lostShown = false;
    /** `count` animation frames; the room sends a frame each second while its socket is open. */
    async function frames(count: number): Promise<void> {
      for (let index = 0; index < count; index += 1) {
        const next = pending.shift();
        if (next === undefined) throw new Error('the ride stopped asking for frames');
        nowMs += FRAME_MS;
        await clock.advance(FRAME_MS);
        await act(async () => {
          if (Math.floor(nowMs / 1000) > Math.floor((nowMs - FRAME_MS) / 1000)) {
            bench.advance(seconds(1));
            await own.tick(bench.now);
            if (room.socket.open) {
              tick += 1;
              room.frame(
                tick,
                company === 'alone'
                  ? // Another rider only: this rider is never corrected.
                    [frameRider(1, tick * 8)]
                  : // This rider where they are, and another just ahead.
                    [0, 4].map((ahead, riderId) =>
                      frameRider(riderId, seen.ride().distance + ahead, seen.ride().speed),
                    ),
              );
            }
          }
          next(nowMs);
          await Promise.resolve();
        });
        await settle();
        if ((mounted?.container.textContent ?? '').includes(ROOM_LOST_TEXT)) lostShown = true;
      }
    }

    // Sheltered: past the first grades, which are eased in from none.
    await frames(company === 'alone' ? 12 : 60);
    const samples = own.getSnapshot().sampleCount;
    const [writesBefore, draftBefore] = [written.length, seen.draft];
    if (interruption === 'let-go') {
      // The instance ended this device's session: the room closes its
      // connection, and no ticket is given for the way back.
      room.ticketAnswer = () => ({ kind: 'refused', reason: 'not-signed-in' });
      room.send({ type: 'refuse', reason: 'ticket-refused' });
      room.closeFromServer(4003, 'ticket-refused');
    } else if (interruption !== 'none') {
      // Away: the socket dies with no close event, the page is frozen, and
      // only the wall clock moves.
      foreground.hide();
      room.dieSilently();
      clock.suspend(interruption === 'back-in-20-s' ? 20_000 : 70_000);
      await act(async () => {
        foreground.show();
        await Promise.resolve();
      });
    }
    await frames(Math.ceil(RETURN_GRACE_MS / FRAME_MS) + 1);
    if (interruption === 'back-in-20-s') {
      // Back in the same seat, on a fresh ticket.
      expect(room.tickets).toHaveLength(2);
      await act(async () => {
        room.accept();
        room.welcome(0);
        await Promise.resolve();
      });
    }
    await frames(riding === 'gradient' ? 160 : 16);
    const after = own.getSnapshot();
    expect(after.phase).toBe('recording');
    expect(after.workout !== undefined).toBe(riding === 'workout');
    return {
      // Copied while riding: the controller's later dispose writes its release here.
      written: written.map((octets) => [...octets]),
      room,
      text: mounted.container.textContent ?? '',
      samplesGrew: after.sampleCount > samples,
      lostShown,
      writesBefore,
      draftBefore,
      draftAfter: seen.draft,
    };
  }

  /** The same ride with no interruption, ridden once for both cases. */
  let twin: Promise<Ridden> | undefined;
  const uninterrupted = (): Promise<Ridden> => (twin ??= rideThroughTheRoom('none'));

  it('rejoins after 20 s away with the trainer sent the same octets as the ride with no interruption', async () => {
    const control = await uninterrupted();
    mounted?.unmount();
    mounted = undefined;
    controller?.dispose();
    controller = undefined;
    const back = await rideThroughTheRoom('back-in-20-s');
    // Non-vacuity: the twin wrote, kept one link, and was never told it was lost.
    expect(control.written.length).toBeGreaterThan(0);
    expect(control.room.tickets).toHaveLength(1);
    expect(control.lostShown).toBe(false);
    // The interrupted ride was lost, said so in one line, and came back.
    expect(back.lostShown).toBe(true);
    expect(back.room.sockets).toHaveLength(2);
    expect(back.text).not.toContain(ROOM_LOST_TEXT);
    expect(back.samplesGrew).toBe(true);
    expect(back.written).toEqual(control.written);
  });

  it('gives the seat up after 70 s away, says so, and sends the trainer the same octets as the ride with no interruption', async () => {
    const control = await uninterrupted();
    mounted?.unmount();
    mounted = undefined;
    controller?.dispose();
    controller = undefined;
    const away = await rideThroughTheRoom('away-past-the-window');
    expect(away.text).toContain(ROOM_GONE_TEXT);
    expect(away.room.tickets).toHaveLength(1);
    expect(away.samplesGrew).toBe(true);
    expect(control.written.length).toBeGreaterThan(0);
    expect(away.written).toEqual(control.written);
  });

  it.each(['workout', 'gradient'] as const)(
    'rides on alone when the room lets this device go, and sends the trainer the same octets as the ride that stayed: %s',
    async (riding) => {
      const control = await rideThroughTheRoom('none', riding);
      mounted?.unmount();
      mounted = undefined;
      controller?.dispose();
      controller = undefined;
      const alone = await rideThroughTheRoom('let-go', riding);
      expect(alone.text).toContain(ROOM_REFUSED_TEXT['not-signed-in']);
      expect(alone.lostShown).toBe(true);
      expect(alone.samplesGrew).toBe(true);
      // Non-vacuity: a workout sets its target, and a road's grade goes on being set.
      expect(control.written.length).toBeGreaterThan(riding === 'gradient' ? 5 : 0);
      expect(alone.written).toEqual(control.written);
    },
  );

  /** The grades written to the trainer, in hundredths of a percent, from the write before `from` on. */
  const gradesFrom = (ridden: Ridden, from: number): number[] =>
    ridden.written
      .slice(from - 1)
      .filter((octets) => octets[0] === 0x11)
      .map((octets) => (((octets[3] as number) | ((octets[4] as number) << 8)) << 16) >> 16);
  const largestStep = (grades: readonly number[]): number =>
    Math.max(...grades.slice(1).map((grade, index) => Math.abs(grade - (grades[index] as number))));

  it.each([
    ['drafting in a ride', 'workout'],
    ['drafting in a ride', 'gradient'],
    ['drafting in a race', 'workout'],
    ['drafting in a race', 'gradient'],
  ] as const)(
    'loses the shelter and changes the trainer no more abruptly than the ride that stayed: %s, %s',
    async (company, riding) => {
      const control = await rideThroughTheRoom('none', riding, company);
      mounted?.unmount();
      mounted = undefined;
      controller?.dispose();
      controller = undefined;
      const alone = await rideThroughTheRoom('let-go', riding, company);
      // Non-vacuity: both were sheltered, and only the one let go lost it.
      expect(alone.draftBefore).toBeLessThan(0.8);
      expect([control.draftAfter < 0.8, alone.draftAfter]).toEqual([true, 1]);
      expect(alone.text).toContain(ROOM_REFUSED_TEXT['not-signed-in']);
      expect(alone.samplesGrew).toBe(true);
      if (riding === 'workout') {
        expect(control.written.length).toBeGreaterThan(0);
        expect(alone.written).toEqual(control.written);
        return;
      }
      const stayed = gradesFrom(control, control.writesBefore);
      const wentOn = gradesFrom(alone, alone.writesBefore);
      expect(stayed.length).toBeGreaterThan(10);
      expect(wentOn.length).toBeGreaterThan(10);
      expect(largestStep(wentOn)).toBeLessThanOrEqual(largestStep(stayed));
      // Nor in the seconds after it: the road's grade, to 0.05 of a percent.
      for (const [index, grade] of wentOn.slice(0, 5).entries()) {
        expect(Math.abs(grade - (stayed[index] as number))).toBeLessThanOrEqual(5);
      }
    },
  );
});
