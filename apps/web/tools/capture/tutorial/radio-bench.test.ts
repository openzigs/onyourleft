// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The made-up devices, through the app's own transport and ride controller —
 * #5009: what a rider's screen is told in each state is the app's answer to
 * the radio, never this file's. `browser/tutorial.browser.spec.ts` reads the
 * same off the screens.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STALLING_CADENCE, watts } from '@onyourleft/domain';
import { athleteId, recordingSessionId } from '@onyourleft/store';
import { createIndoorBikeDataProfile, heartRateProfile } from '@onyourleft/sensors/protocol';
import { createWebBluetoothTransport } from '@onyourleft/sensors/web-bluetooth';

import { browserClock, createRideController } from '../../../src/ride/controller';
import {
  linkNotMade,
  NOT_FOUND,
  NOT_PERMITTED,
  POWER_BUT_NO_CONTROL,
} from '../../../src/ride/pairing-words';
import { openWebBluetoothTrainer } from '../../../src/ride/trainer';
import * as guard from '../capture-stays-out';
import {
  CAPTURE_RADIO_MARK,
  createCaptureRadio,
  STRAP_NAME,
  strapReading,
  TICK_MS,
  trainerReading,
  TRAINER_NAME,
  type BluetoothChange,
} from './radio-bench';

function bench() {
  const radio = createCaptureRadio();
  const transport = createWebBluetoothTransport({
    profiles: [createIndoorBikeDataProfile(), heartRateProfile],
    bluetooth: radio.bluetooth,
  });
  const controller = createRideController({
    transport,
    store: {
      putRecordingSession: (record) => Promise.resolve(record.id),
      appendRecordingChunk: () => Promise.resolve(0),
      readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
      recoverRecording: () => Promise.resolve(undefined),
      deleteRecordingSession: () => Promise.resolve(false),
    },
    athleteId: athleteId('check'),
    newSessionId: () => recordingSessionId('check'),
    now: browserClock,
    openTrainer: openWebBluetoothTrainer(transport),
  });
  setInterval(() => {
    radio.tick();
  }, TICK_MS);
  return {
    change: (change: BluetoothChange) => {
      radio.change(change);
    },
    radio,
    controller,
    snapshot: () => controller.getSnapshot(),
    askForControl: async () => {
      void controller.requestTrainerControl();
      await vi.advanceTimersByTimeAsync(1000);
      return controller.getSnapshot();
    },
    pair: async (role: 'trainer' | 'heart-rate') => {
      void controller.pair(role);
      await vi.advanceTimersByTimeAsync(3000);
      return controller.getSnapshot();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** What the trainer's row and the page's notice are told. */
type Snapshot = ReturnType<ReturnType<typeof bench>['snapshot']>;
const trainerOf = ({ sensors, trainer, pairingError }: Snapshot) => ({
  link: sensors.find(({ role }) => role === 'trainer')?.state,
  control: trainer.hasControl,
  lost: trainer.lost,
  refusal: trainer.refusal,
  error: pairingError,
});

describe('pairing without hardware', () => {
  it('pairs the trainer and the strap, gives control when it is asked for, and reads the rider from both', async () => {
    const { pair, askForControl, snapshot } = bench();
    expect(trainerOf(await pair('trainer'))).toMatchObject({ link: 'connected', error: undefined });
    expect(trainerOf(await askForControl())).toMatchObject({ control: true, refusal: undefined });
    await pair('heart-rate');
    expect(snapshot().sensors.map(({ name }) => name)).toEqual([TRAINER_NAME, STRAP_NAME]);
    const live = snapshot()
      .metrics.filter(({ state }) => state.kind === 'live')
      .map(({ id }) => id);
    expect(live).toEqual(expect.arrayContaining(['power', 'cadence', 'heartRate']));
  });

  it('not in the list, and not allowed to look', async () => {
    const { change, pair } = bench();
    change({ trainer: 'not-listed' });
    expect(trainerOf(await pair('trainer'))).toMatchObject({ link: undefined, error: NOT_FOUND });
    change({ trainer: 'blocked' });
    expect(trainerOf(await pair('trainer'))).toMatchObject({ error: NOT_PERMITTED });
  });

  it('refused: chosen, and the connection never comes up; then ready again, it pairs', async () => {
    const { change, pair } = bench();
    change({ trainer: 'refused' });
    expect(trainerOf(await pair('trainer'))).toMatchObject({
      link: undefined,
      error: linkNotMade(TRAINER_NAME),
    });
    change({ trainer: 'ready' });
    expect(trainerOf(await pair('trainer'))).toMatchObject({ link: 'connected', error: undefined });
  });

  it('held by another app: it connects and sends readings, and will not give control', async () => {
    const { change, pair, askForControl } = bench();
    change({ trainer: 'held' });
    expect(trainerOf(await pair('trainer'))).toMatchObject({ link: 'connected', error: undefined });
    expect(trainerOf(await askForControl())).toMatchObject({
      control: false,
      refusal: POWER_BUT_NO_CONTROL,
    });
    change({ trainer: 'ready' });
    expect(trainerOf(await askForControl())).toMatchObject({ control: true, refusal: undefined });
  });

  it('taken by another app once this one has control: the machine says it is lost', async () => {
    const { change, pair, askForControl, snapshot } = bench();
    await pair('trainer');
    await askForControl();
    change({ trainer: 'held' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(trainerOf(snapshot())).toMatchObject({
      link: 'connected',
      control: false,
      lost: 'permission-lost',
    });
  });

  it('lost: the link drops, and the other device’s does not', async () => {
    const { change, pair, snapshot } = bench();
    await pair('trainer');
    await pair('heart-rate');
    change({ trainer: 'lost' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(snapshot().sensors.map(({ role, state }) => [role, state])).toEqual([
      ['trainer', 'disconnected'],
      ['heart-rate', 'connected'],
    ]);
  });
});

describe('the rider on the made-up trainer — #5011', () => {
  /** What the power and cadence readings are, or the state they are in. */
  const reads = (now: Snapshot): Record<string, number | string> =>
    Object.fromEntries(
      now.metrics
        .filter(({ id }) => id === 'power' || id === 'cadence')
        .map(({ id, state }) => [id, state.kind === 'live' ? state.value : state.kind]),
    );

  it('not pedalling yet, connected and sending nothing; then the readings come, and stop again', async () => {
    const { change, pair, controller, snapshot } = bench();
    change({ legs: 'still' });
    expect(trainerOf(await pair('trainer'))).toMatchObject({ link: 'connected' });
    expect(reads(snapshot())).toEqual({ power: 'waiting', cadence: 'waiting' });
    change({ legs: 'steady' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads(snapshot())['cadence']).toBeGreaterThan(80);
    change({ legs: 'still' });
    await vi.advanceTimersByTimeAsync(8000);
    // As the Ride screen asks it to every second.
    await controller.tickNow();
    expect(reads(snapshot())).toEqual({ power: 'stale', cadence: 'stale' });
    expect(trainerOf(snapshot())).toMatchObject({ link: 'connected' });
  });

  it('slows, below the cadence a held target is eased at', async () => {
    const { change, pair, snapshot } = bench();
    await pair('trainer');
    change({ legs: 'slow' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads(snapshot())['cadence']).toBeLessThan(STALLING_CADENCE);
    // The strap’s change leaves the legs as they were.
    change({ strap: 'ready' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads(snapshot())['cadence']).toBeLessThan(STALLING_CADENCE);
  });

  it('rides the power the app holds it at, until it is let go', async () => {
    const { pair, askForControl, controller, snapshot } = bench();
    await pair('trainer');
    expect(reads(snapshot())['power']).toBeGreaterThan(170);
    await askForControl();
    void controller.setTargetPower(watts(300));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(Math.abs(Number(reads(snapshot())['power']) - 300)).toBeLessThanOrEqual(3);
    void controller.clearTargetPower();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reads(snapshot())['power']).toBeLessThan(195);
    expect(reads(snapshot())['power']).toBeGreaterThan(170);
  });
});

describe('Bluetooth switched off — #5011', () => {
  it('is what the app’s own check is told, and on again', async () => {
    const { radio } = bench();
    const available = () => radio.bluetooth.getAvailability?.();
    expect(await available()).toBe(true);
    radio.change({ radio: 'off' });
    expect(await available()).toBe(false);
    radio.change({ trainer: 'ready' });
    expect(await available()).toBe(false);
    radio.change({ radio: 'on' });
    expect(await available()).toBe(true);
  });
});

describe('a list drawn in the browser’s place — #5010', () => {
  it('keeps the app waiting until a device is chosen from it, then pairs that one', async () => {
    const { radio, pair, snapshot } = bench();
    radio.openList();
    expect(trainerOf(await pair('trainer'))).toMatchObject({ link: undefined, error: undefined });
    radio.closeList(TRAINER_NAME);
    await vi.advanceTimersByTimeAsync(3000);
    expect(trainerOf(snapshot())).toMatchObject({ link: 'connected', error: undefined });
    // For one press only.
    await pair('heart-rate');
    expect(snapshot().sensors).toHaveLength(2);
  });

  it('is closed with nothing chosen, as the browser’s own is', async () => {
    const { radio, pair, snapshot } = bench();
    radio.openList();
    await pair('trainer');
    radio.closeList();
    await vi.advanceTimersByTimeAsync(3000);
    expect(trainerOf(snapshot())).toMatchObject({ link: undefined, error: NOT_FOUND });
  });

  it('refuses a device the app did not ask for, and a choice nobody is waiting for', async () => {
    const { radio, pair } = bench();
    expect(() => {
      radio.closeList(TRAINER_NAME);
    }).toThrow(/not choosing a device/u);
    radio.openList();
    await pair('trainer');
    expect(() => {
      radio.closeList(STRAP_NAME);
    }).toThrow(/did not ask for Demo strap/u);
  });
});

describe('what the made-up devices send', () => {
  it('is the same on every run, and changes as a rider’s does', () => {
    const readings = (): string[] =>
      Array.from({ length: 30 }, (_, n) => `${trainerReading(n).join()} ${strapReading(n).join()}`);
    expect(readings()).toEqual(readings());
    expect(new Set(readings()).size).toBeGreaterThan(5);
  });
});

describe('none of it reaches a release build', () => {
  it('begins every made-up device’s id with the mark the build’s guard looks for', async () => {
    expect(CAPTURE_RADIO_MARK).toBe(guard.CAPTURE_RADIO_MARK);
    const { pair } = bench();
    await pair('trainer');
    const { sensors } = await pair('heart-rate');
    expect(sensors).toHaveLength(2);
    for (const { id } of sensors) expect(id.startsWith(CAPTURE_RADIO_MARK)).toBe(true);
  });
});
