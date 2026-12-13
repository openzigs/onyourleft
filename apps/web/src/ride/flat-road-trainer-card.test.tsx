// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * What the trainer card says while a workout rides a free stretch as a flat
 * road — #3968.
 *
 * Since #3619 a free-ride block is a `0x11` to grade 0 on a trainer that takes
 * simulation, and the control client then no longer knows an ERG target, so
 * the card said "The trainer may still be holding 200 W — this app can no
 * longer tell" through every free stretch: a deliberate, confirmed flat road
 * read as a lost release. Once the flat road has LANDED the card says so, and
 * it stops saying so on the next write and on loss of control.
 *
 * ⚠️ **Trainer control is a safety area**: the card must never claim a release
 * the app cannot confirm. So every case reads the card off the REAL Ride
 * screen, fed by the REAL controller over the sensor simulator's FTMS trainer,
 * and checks the wire and the machine beside it. The card is read on its own
 * (`.oyl-trainer__erg`): the workout's Now card says the flat road too
 * (`WorkoutNow.tsx`), so the whole page would pass without the trainer card.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { seconds, thresholdShare, unixSeconds, watts, type Watts } from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import { createSimulator, ftmsTrainer, type SimulatorBench } from '@onyourleft/sensors/simulator';
import { recordingSessionId, workoutId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';

import type { RecordingCheckpointStore } from '../recording/recorder';
import { mount, settle, type Mounted } from '../testing/mount';
import { RideView } from '../views/RideView';
import { ON_A_FLAT_ROAD } from '../workout/erg-switch-text';
import { workoutStub } from '../workouts/testing';

import {
  createRideController,
  MANUAL_ERG_DURING_WORKOUT,
  type RideController,
  type TrainerSnapshot,
} from './controller';
import { simulatedOpenTrainer, type SimulatedTrainerOptions } from './simulated-trainer-testing';
import { targetSentence } from './TrainerPanel';

const SET_SIMULATION = 0x11;
const FLOOR = 40;
const THRESHOLD = watts(250);

const CHECKPOINTS: RecordingCheckpointStore = {
  putRecordingSession: (record) => Promise.resolve(record.id),
  appendRecordingChunk: () => Promise.resolve(1),
  readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
  recoverRecording: () => Promise.resolve(undefined),
  deleteRecordingSession: () => Promise.resolve(true),
};

/** 200 W for a minute, two minutes free, then 200 W again. */
const withAFreeStretch: WorkoutRecord = {
  id: workoutId('w3968'),
  createdBy: ATHLETE_A,
  name: 'Free in the middle',
  workout: {
    name: 'Free in the middle',
    blocks: [
      { kind: 'steady', seconds: seconds(60), target: thresholdShare(0.8) },
      { kind: 'free-ride', seconds: seconds(120) },
      { kind: 'steady', seconds: seconds(60), target: thresholdShare(0.8) },
    ],
  },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};

interface Rig {
  readonly controller: RideController;
  readonly bench: SimulatorBench;
  readonly written: number[][];
  readonly targetOnTheTrainer: () => Watts | undefined;
}

let mounted: Mounted | undefined;
let rig: Rig | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  rig?.controller.dispose();
  rig = undefined;
});

async function flushMicrotasks(times = 20): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await Promise.resolve();
  }
}

/** Ride until the workout's clock reads `at`. */
async function rideTo(on: Rig, at: number): Promise<void> {
  for (let guard = 0; (on.controller.getSnapshot().workout?.elapsedSeconds ?? 0) < at; guard += 1) {
    if (guard > at * 3) throw new Error('the workout did not move on');
    on.bench.advance(seconds(1));
    await on.controller.tick(on.bench.now);
  }
  await flushMicrotasks();
}

async function riding(
  trainer: Pick<SimulatedTrainerOptions, 'canSimulate' | 'refuseSimulation'> = {},
): Promise<Rig> {
  const { transport, bench } = createSimulator({
    devices: [
      ftmsTrainer({
        id: 'kickr',
        name: 'KICKR 1F2A',
        retainsTargetsThroughStop: true,
        minTargetPower: watts(FLOOR),
      }),
    ],
  });
  const written: number[][] = [];
  const controller = createRideController({
    transport,
    store: CHECKPOINTS,
    athleteId: ATHLETE_A,
    newSessionId: () => recordingSessionId('ride-3968'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written, ...trainer }),
  });
  rig = {
    controller,
    bench,
    written,
    targetOnTheTrainer: () => bench.device(deviceId('kickr')).inspect().ftms?.targetPower,
  };
  await controller.pair('trainer');
  await controller.requestTrainerControl();
  await controller.start();
  expect(controller.startWorkout(withAFreeStretch, THRESHOLD)).toBe(true);
  await rideTo(rig, 5);
  expect(rig.targetOnTheTrainer()).toBe(200);
  return rig;
}

/**
 * The trainer card's target sentence on the real Ride screen, with the
 * workout's note that ERG cannot be set by hand after it (#605).
 */
async function cardSays(on: Rig): Promise<string> {
  mounted?.unmount();
  mounted = await mount(
    <RideView controller={on.controller} workouts={workoutStub(ATHLETE_A, [])} />,
  );
  await settle();
  // No target sentence at all is what the card shows once control has gone
  // and the control client knows of no target.
  const card = document.querySelector('.oyl-trainer__erg');
  if (card === null) return '<no target sentence>';
  return (card.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('the trainer card on a free stretch ridden as a flat road — #3968', () => {
  it('says the trainer is riding a flat road once the 0x11 has landed, and not that it may still hold a power', async () => {
    const on = await riding();
    const before = on.written.length;
    await rideTo(on, 70);

    // The wire and the machine: one flat road, no ERG target held.
    const sent = on.written.slice(before);
    expect(sent.map((write) => write[0])).toStrictEqual([SET_SIMULATION]);
    expect(on.bench.device(deviceId('kickr')).inspect().ftms?.simulation?.grade).toBe(0);
    expect(on.controller.getSnapshot().workout?.flatRoad).toBe(true);
    // What the defect fed on: the control client no longer vouches for 200 W.
    expect(on.controller.getSnapshot().trainer.target.kind).toBe('unknown');

    const said = await cardSays(on);
    expect(said).toBe(`ERG, optional: ${ON_A_FLAT_ROAD} ${MANUAL_ERG_DURING_WORKOUT}`);
    expect(said).not.toContain('may still be holding');
    expect(said).not.toContain('can no longer tell');
  });

  it('stops saying so once the next block writes a target', async () => {
    const on = await riding();
    await rideTo(on, 70);
    expect(await cardSays(on)).toContain(ON_A_FLAT_ROAD);

    await rideTo(on, 185);
    expect(on.targetOnTheTrainer()).toBe(200);
    expect(on.controller.getSnapshot().workout?.flatRoad).toBe(false);
    const said = await cardSays(on);
    expect(said).toBe(`ERG, optional: Holding 200 W. ${MANUAL_ERG_DURING_WORKOUT}`);
    expect(said).not.toContain('flat road');
  });

  it('stops saying so on loss of control', async () => {
    const on = await riding();
    await rideTo(on, 70);
    expect(await cardSays(on)).toContain(ON_A_FLAT_ROAD);

    on.bench.device(deviceId('kickr')).script({ kind: 'control-permission-lost' });
    on.bench.advance(seconds(1));
    await settle();
    expect(on.controller.getSnapshot().trainer.hasControl).toBe(false);
    expect(on.controller.getSnapshot().workout?.flatRoad).toBe(false);
    const said = await cardSays(on);
    expect(said).not.toContain('flat road');
    // The card says what is true now, that this app has no control, and
    // nothing on the screen says the trainer is on a flat road.
    expect(document.querySelector('.oyl-trainer__state')?.textContent).toContain(
      'This app does not have control of the trainer.',
    );
    expect(document.body.textContent).not.toContain(ON_A_FLAT_ROAD);
  });

  it('a trainer that refuses the flat road never has it said', async () => {
    const on = await riding({ refuseSimulation: true });
    await rideTo(on, 70);
    expect(on.controller.getSnapshot().workout?.flatRoad).toBe(false);
    expect(await cardSays(on)).not.toContain('flat road');
  });

  it('a trainer without simulation support is eased to its floor, and the card says that number', async () => {
    const on = await riding({ canSimulate: false });
    const before = on.written.length;
    await rideTo(on, 70);
    expect(on.written.slice(before).some((write) => write[0] === SET_SIMULATION)).toBe(false);
    expect(on.targetOnTheTrainer()).toBe(FLOOR);
    expect(on.controller.getSnapshot().workout?.flatRoad).toBe(false);
    const said = await cardSays(on);
    expect(said).toBe(`ERG, optional: Holding ${String(FLOOR)} W. ${MANUAL_ERG_DURING_WORKOUT}`);
  });
});

describe('targetSentence on a flat road — #3968', () => {
  const trainer = (overrides: Partial<TrainerSnapshot>): TrainerSnapshot => ({
    paired: true,
    controllable: true,
    controlChoice: { kind: 'none' },
    canSetPower: true,
    canSimulate: true,
    powerRange: undefined,
    hasControl: true,
    requested: undefined,
    target: { kind: 'unknown', attempted: watts(200) },
    lost: undefined,
    refusal: undefined,
    releaseFault: undefined,
    easedOffTo: undefined,
    ergRescue: undefined,
    ergHeld: undefined,
    ...overrides,
  });

  it('is the flat road while control is held', () => {
    expect(targetSentence(trainer({}), true)).toBe(ON_A_FLAT_ROAD);
  });

  it('is never the flat road once this app has no control of the trainer', () => {
    expect(targetSentence(trainer({ hasControl: false }), true)).toBe(
      'The trainer may still be holding 200 W — this app can no longer tell.',
    );
  });

  it('is the write in flight, not the flat road, while one is outstanding', () => {
    expect(targetSentence(trainer({ requested: watts(150) }), true)).toBe(
      'Asked for 150 W — waiting for the trainer to confirm.',
    );
  });

  it('is unchanged without a flat road', () => {
    expect(targetSentence(trainer({}))).toBe(
      'The trainer may still be holding 200 W — this app can no longer tell.',
    );
  });
});
