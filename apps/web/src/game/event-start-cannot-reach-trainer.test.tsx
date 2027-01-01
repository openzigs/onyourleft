// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **An upcoming group ride's start line, and every way off it, reach the
 * trainer through the one limiter** — #5130, ADR 0128 D-9.5, D-9.6 and the
 * parts of gate *(x)* that do not need a pacer or the keep-together factor,
 * neither of which exists yet.
 *
 * The rider waits on the line on the slope of the line, whatever they pedal,
 * and the start changes nothing. Then each way a ride can end badly: the ride
 * is cancelled on the line or on the road, the instance restarts and refuses
 * the way back, the app gives a rejoin up, and the rider rides on alone.
 *
 * As `room-end-cannot-reach-trainer.test.tsx`: the real `GameView`, ride
 * controller and trainer control over the simulator's FTMS trainer, and
 * **every byte written to its control point is read**, whichever code wrote
 * it. Only a slope may be among them, and no two slopes may be further apart
 * than the limiter allows for the time between them.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, seconds, watts } from '@onyourleft/domain';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import { recordingSessionId } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';

import { roomPortOver } from '../net/room-port';
import { frameRider, ManualClock, ScriptedRoom } from '../net/testing';
import type { RecordingCheckpointStore } from '../recording/recorder';
import { createRideController, type RideController } from '../ride/controller';
import { simulatedOpenTrainer } from '../ride/simulated-trainer-testing';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { GameView, type GamePort } from './GameView';
import type { GameRenderer } from './port';
import { RACE_TEXT, RIDE_NOTICE_LABEL, ROOM_GONE_TEXT, ROOM_REFUSED_TEXT } from './room-ride';
import { northRoute } from './route-fixtures-testing';
import { gameTrainerPortOver } from './trainer-port';

/** The ride's own simulation, unchanged, seen. */
const seen = vi.hoisted(() => ({ ride: () => ({ distance: 0, speed: 0 }) }));

vi.mock('./simulation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./simulation')>();
  class SeenSimulation extends actual.GameSimulation {
    constructor(...args: ConstructorParameters<typeof actual.GameSimulation>) {
      super(...args);
      seen.ride = () => this.state.ride;
    }
  }
  return { ...actual, GameSimulation: SeenSimulation };
});

const FRAME_MS = 250;
/** The road leaves the line at 6 %, and turns down 4 % after 150 m. */
const HILL = northRoute(4_000, (along) => (along <= 150 ? along * 0.06 : 9 - (along - 150) * 0.04));
/**
 * What the trainer is sent at a standstill on that line: the road is averaged
 * around the rider (`@onyourleft/domain`), and behind the line there is none.
 */
const LINE_PERCENT = 3;
/** `gradient.ts`: at most this much a second, and a trainer reads hundredths. */
const LIMIT_PER_SECOND = 2;
const ROUNDING = 0.011;

const CHECKPOINTS: RecordingCheckpointStore = {
  putRecordingSession: (record) => Promise.resolve(record.id),
  appendRecordingChunk: () => Promise.resolve(1),
  readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
  recoverRecording: () => Promise.resolve(undefined),
  deleteRecordingSession: () => Promise.resolve(true),
};

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
let controller: RideController | undefined;

beforeEach(() => {
  pending = [];
  nowMs = 1_000_000;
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

const port: GamePort = {
  listRoutes: () =>
    Promise.resolve([{ id: 'route-hill', name: 'Hill', profile: HILL, attempts: 0 }]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(260), live: true, paired: true },
    cadence: { value: 88, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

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

interface Written {
  readonly atMs: number;
  readonly octets: readonly number[];
}

/** One rider in an event's room, from the press of *Ride*. */
async function onTheLine() {
  const clock = new ManualClock();
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A' })],
  });
  const octets: number[][] = [];
  const own = createRideController({
    transport,
    store: CHECKPOINTS,
    athleteId: ATHLETE_A,
    newSessionId: () => recordingSessionId('ride-5130'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written: octets }),
  });
  controller = own;
  await own.pair('trainer');
  await own.requestTrainerControl();
  await own.start();
  const room = new ScriptedRoom();
  mounted = await mount(
    <GameView
      port={port}
      trainer={gameTrainerPortOver(own)}
      renderer={() => Promise.resolve(blankRenderer())}
      now={() => nowMs}
      riderMass={kilograms(72)}
      room={roomPortOver((mass) => room.link(mass), {
        timers: clock,
        now: () => nowMs,
        wallNow: clock.wallNow,
      })}
      roomId="room-1"
      roomStartsByClock
    />,
  );
  await settle();
  // Everything before the ride asks for its first frame is the pairing's.
  const paired = octets.length;
  const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  await act(async () => {
    ride?.click();
    await Promise.resolve();
  });
  for (let index = 0; index < 6; index += 1) await settle();

  const writes: Written[] = [];
  let tick = 0;
  /** Whether the room is riding: it sends a frame a second, with the rider where they are. */
  let riding = false;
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
          if (riding && room.socket.open) {
            tick += 1;
            room.frame(tick, [frameRider(0, seen.ride().distance, seen.ride().speed)]);
          }
        }
        next(nowMs);
        await Promise.resolve();
      });
      await settle();
      for (const each of octets.slice(paired + writes.length)) {
        writes.push({ atMs: nowMs, octets: [...each] });
      }
    }
  }
  return {
    room,
    frames,
    writes,
    text: () => mounted?.container.textContent ?? '',
    welcome: (startsInMs?: number) => {
      room.accept();
      room.welcome(0);
      if (startsInMs !== undefined) room.send({ type: 'countdown', startsInMs });
    },
    start: () => {
      riding = true;
    },
    stop: () => {
      riding = false;
    },
  };
}

/** The slope one write asks for, in percent — or a failure, for a byte that is no slope. */
function slopeOf({ octets }: Written): number {
  expect(octets[0], `an octet that is no slope: ${octets.join(' ')}`).toBe(0x11);
  return ((((octets[3] as number) | ((octets[4] as number) << 8)) << 16) >> 16) / 100;
}

/** Every byte written, read, and no two slopes further apart than the limiter allows. */
function heldToTheLimiter(writes: readonly Written[]): readonly number[] {
  const slopes = writes.map(slopeOf);
  // From flat, which is what the trainer held before the ride.
  let [last, lastAt] = [0, (writes[0]?.atMs ?? 0) - 1_000];
  for (const [index, slope] of slopes.entries()) {
    const at = (writes[index] as Written).atMs;
    const allowed = (LIMIT_PER_SECOND * (at - lastAt)) / 1000 + ROUNDING;
    expect(Math.abs(slope - last), `write ${String(index)}`).toBeLessThanOrEqual(allowed);
    [last, lastAt] = [slope, at];
  }
  return slopes;
}

describe('waiting on the line (D-9.5)', () => {
  it('writes the line’s slope whatever the rider pedals, and the start sends no jump', async () => {
    const w = await onTheLine();
    // Before the room has said a word, and once it has said how long is left.
    await w.frames(8);
    expect(w.text()).toContain(`${RIDE_NOTICE_LABEL}: ${RACE_TEXT.rideWaiting}`);
    w.welcome(20_000);
    await w.frames(80);
    expect(w.text()).toContain('The ride starts in 0 seconds.');
    expect(seen.ride()).toMatchObject({ distance: 0, speed: 0 });
    const waiting = heldToTheLimiter(w.writes);
    expect(waiting.at(-1)).toBeCloseTo(LINE_PERCENT, 1);
    // Walked up from flat to the line's own slope, and never past it.
    expect(Math.max(...waiting)).toBeLessThanOrEqual(LINE_PERCENT + ROUNDING);
    expect([...waiting].sort((a, b) => a - b)).toEqual(waiting);

    const held = w.writes.length;
    w.start();
    await w.frames(12);
    expect(seen.ride().distance).toBeGreaterThan(0);
    // The first slope of the ride is the road a few metres on: no jump, and no walk back to flat.
    const onward = heldToTheLimiter(w.writes).slice(held);
    expect(onward.length).toBeGreaterThan(0);
    expect(Math.abs((onward[0] as number) - LINE_PERCENT)).toBeLessThan(0.5);
    for (const slope of onward) expect(slope).toBeGreaterThanOrEqual(LINE_PERCENT);
    expect(w.text()).not.toContain('The ride starts in');
    await w.frames(200);
    // Non-vacuity: the road went on being sent, over the top and down.
    expect(heldToTheLimiter(w.writes).at(-1)).toBeLessThan(0);
  });
});

describe('every way off the line, and out of the ride (D-9.6, gate (x))', () => {
  it('is cancelled on the line: the rider is let go, and rides on alone from it', async () => {
    const w = await onTheLine();
    w.welcome(600_000);
    await w.frames(40);
    expect(seen.ride().distance).toBe(0);
    w.room.send({ type: 'refuse', reason: 'room-closed' });
    w.room.closeFromServer(4005, 'room-closed');
    await w.frames(120);
    expect(w.text()).toContain(ROOM_REFUSED_TEXT['room-closed']);
    expect(seen.ride().distance).toBeGreaterThan(20);
    heldToTheLimiter(w.writes);
  });

  type Way = 'stays' | 'cancelled' | 'restarts, and refuses the way back' | 'gives a rejoin up';

  /** Rides past the top of the hill in the room, is put out of it one way, and rides on. */
  async function ridden(way: Way): Promise<{ slopes: readonly number[]; text: string }> {
    const w = await onTheLine();
    w.welcome(2_000);
    await w.frames(8);
    w.start();
    await w.frames(120);
    expect(seen.ride().distance).toBeGreaterThan(50);
    if (way === 'cancelled') {
      w.room.send({ type: 'refuse', reason: 'room-closed' });
      w.room.closeFromServer(4005, 'room-closed');
    } else if (way === 'restarts, and refuses the way back') {
      // What let the rider in was in the memory of the process that stopped.
      w.room.ticketAnswer = () => ({ kind: 'refused', reason: 'no-such-room' });
      w.room.closeFromServer(1001, 'server-stopping');
    } else if (way === 'gives a rejoin up') {
      w.room.ticketAnswer = () => ({ kind: 'unreachable' });
      w.room.closeFromServer(1006);
    }
    // Two minutes is how long the app tries to come back; the others say so at once.
    await w.frames(way === 'stays' || way === 'gives a rejoin up' ? 480 : 120);
    return { slopes: heldToTheLimiter(w.writes), text: w.text() };
  }

  /** The ride of the rider who stays, ridden once: the same for every way out. */
  let stays: Awaited<ReturnType<typeof ridden>> | undefined;
  async function whoStayed() {
    if (stays !== undefined) return stays;
    stays = await ridden('stays');
    mounted?.unmount();
    mounted = undefined;
    controller?.dispose();
    controller = undefined;
    pending = [];
    nowMs = 1_000_000;
    return stays;
  }

  it('stays: the slopes of the ride every other is compared with', async () => {
    const stayed = await whoStayed();
    expect(stayed.slopes.length).toBeGreaterThan(20);
    expect(stayed.text).not.toContain(ROOM_GONE_TEXT);
  });

  it.each([
    ['cancelled', ROOM_REFUSED_TEXT['room-closed']],
    ['restarts, and refuses the way back', ROOM_REFUSED_TEXT['no-such-room']],
    ['gives a rejoin up', ROOM_GONE_TEXT],
  ] as const)(
    '%s mid-ride: rides on alone, said, and the trainer is sent what the rider who stayed is',
    async (way, words) => {
      const stayed = await whoStayed();
      const alone = await ridden(way);
      expect(stayed.text).not.toContain(words);
      expect(alone.text).toContain(words);
      expect(alone.slopes.length).toBeGreaterThan(20);
      // The same slopes, write for write: alone, a rider's place is their own.
      expect(alone.slopes).toEqual(stayed.slopes.slice(0, alone.slopes.length));
    },
  );

  it('loses the link on the line and never gets back: held through the countdown, then let go', async () => {
    const w = await onTheLine();
    w.welcome(10_000);
    await w.frames(8);
    w.room.ticketAnswer = () => ({ kind: 'unreachable' });
    w.room.closeFromServer(1006);
    // Past the start by its own countdown: only the room, or the end of the
    // tries to come back to it, lets a rider go.
    await w.frames(80);
    expect(seen.ride().distance).toBe(0);
    await w.frames(320);
    expect(w.text()).toContain(ROOM_GONE_TEXT);
    expect(seen.ride().distance).toBeGreaterThan(20);
    heldToTheLimiter(w.writes);
  });
});
