// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A threshold test ridden through the test player** — #3677.
 *
 * Every assertion is on what reached the simulated trainer's control point,
 * as `0x05` Set Target Power writes read off the wire, never on the session's
 * state alone. The safety claim is the issue's: in a ramp, the first stall
 * verdict in the effort, or *Stop the test*, eases the trainer off once, and
 * **nothing above its floor is written afterwards**. Before #3677 the
 * ordinary player answered a stall with relief and then the full, higher
 * target, again and again to the cap.
 *
 * How it eases off depends on the trainer (#3619, owner ruling 2026-12-05 on
 * #3719): the ramp's cool-down is a free-ride block, so a trainer that takes
 * simulation parameters (Target Setting bit 13) is put on a flat road (`0x11`)
 * and one that does not is eased to its ERG floor (`0x05` at the floor). Most
 * cases here ride the second; the block "on a trainer that can ride a flat
 * road" rides the first.
 *
 * ⚠️ No test here can prove a real trainer lets go: that is the owner's ride
 * on #733.
 */

import {
  expandWorkout,
  RAMP_TEST,
  revolutionsPerMinute,
  seconds,
  tailorWorkout,
  thresholdShare,
  watts,
  type CadenceReading,
  type ThresholdTest,
} from '@onyourleft/domain';
import { ftmsTrainer } from '@onyourleft/sensors/simulator';
import { connectSimulatedTrainer } from '@onyourleft/sensors/protocol/testing';
import { describe, expect, it } from 'vitest';

import { createWorkoutSession, type WorkoutSession } from './session';
import { workoutTrainerOver } from './session-testing';

const SET_TARGET_POWER = 0x05;
/** Set Indoor Bike Simulation Parameters: the flat road of a free stretch (#3619). */
const SET_SIMULATION = 0x11;
const THRESHOLD = watts(250);
/** The machine's own minimum, so an ease to it is a number a test can tell from any target. */
const FLOOR = 50;

/** The ramp's warm-up, and where its nth step (from 1) begins. */
const WARM_UP = 480;
const stepStarts = (n: number): number => WARM_UP + (n - 1) * 60;
/** The ramp's written end: its 24th step's end, where the cool-down begins. */
const WRITTEN_END = stepStarts(25);
/** The whole test, cool-down included. */
const THE_END = WRITTEN_END + 600;

type Wire = readonly { readonly direction: string; readonly bytes: readonly number[] }[];

/** The `0x05` targets written since `from`, in watts, in order. */
function targetsWritten(wire: Wire, from = 0): number[] {
  return wire
    .slice(from)
    .filter((entry) => entry.direction === 'write' && entry.bytes[0] === SET_TARGET_POWER)
    .map((entry) => (entry.bytes[1] ?? 0) | ((entry.bytes[2] ?? 0) << 8));
}

/** The op codes written since `from`, in order. */
function opCodesWritten(wire: Wire, from = 0): number[] {
  return wire
    .slice(from)
    .filter((entry) => entry.direction === 'write')
    .map((entry) => entry.bytes[0] ?? -1);
}

async function rig(
  options: { readonly test?: ThresholdTest; readonly canRideFlat?: boolean } = { test: RAMP_TEST },
) {
  const canRideFlat = options.canRideFlat ?? false;
  const trainer = await connectSimulatedTrainer({
    spec: ftmsTrainer({
      id: 'kickr',
      retainsTargetsThroughStop: true,
      minTargetPower: watts(FLOOR),
      supportsSimulation: canRideFlat,
    }),
  });
  await trainer.control.requestControl();
  const session = createWorkoutSession({
    timeline: expandWorkout(tailorWorkout(RAMP_TEST.template, {})),
    thresholdPower: THRESHOLD,
    control: workoutTrainerOver(trainer.control, canRideFlat),
    powerFloor: trainer.powerRange.minimum,
    test: options.test,
  });
  return { trainer, session };
}

/** Let a release run out: it is not the writer's, so `settled()` does not wait for it. */
async function flush(session: WorkoutSession): Promise<void> {
  await session.settled();
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
}

/** Ride second by second, observing `cadenceAt` before each tick. */
async function ride(
  session: WorkoutSession,
  from: number,
  to: number,
  cadenceAt: (second: number) => number = () => 90,
): Promise<void> {
  for (let second = from; second <= to; second += 1) {
    const reading: CadenceReading = {
      at: seconds(second),
      cadence: revolutionsPerMinute(cadenceAt(second)),
    };
    session.observeCadence(reading);
    session.tick(seconds(second));
    await session.settled();
  }
}

/** A rider who loses the fight from `at`: the shape #44's rider makes against a target beyond them. */
const collapsingFrom =
  (at: number, until = Infinity) =>
  (second: number): number => {
    if (second < at || second >= until) return 90;
    const fall = [80, 70, 60, 52, 46, 42];
    return fall[second - at] ?? 40;
  };

describe('a ramp is released at the first stall verdict, and nothing higher is written — #3677', () => {
  it('stalls on step 9: the next command is the ease to the floor, and none above it follows', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    const collapse = stepStarts(9) + 15;
    await ride(session, 0, collapse - 1);
    const mark = trainer.wire.length;
    // The rider recovers after a while: the ordinary rescue would then give
    // the full target back. The test is over, so nothing comes back.
    await ride(session, collapse, THE_END + 5, collapsingFrom(collapse, collapse + 40));
    await flush(session);

    const after = targetsWritten(trainer.wire, mark);
    expect(after[0], `written after the collapse: ${after.join(', ')}`).toBe(FLOOR);
    expect(after.filter((target) => target > FLOOR)).toEqual([]);
    expect(session.state().test?.endedBy).toBe('stalled');
    // The step they stalled in was the last asked: round(250 × 1.08).
    expect(Math.max(...targetsWritten(trainer.wire).slice(0, -after.length))).toBe(270);
  });

  it('Stop the test on step 7: the same, and it ended by the rider’s press', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    await ride(session, 0, stepStarts(7) + 30);
    const mark = trainer.wire.length;
    session.finishEffort(seconds(stepStarts(7) + 31));
    await flush(session);
    await ride(session, stepStarts(7) + 32, THE_END + 5);
    await flush(session);

    const after = targetsWritten(trainer.wire, mark);
    expect(after[0]).toBe(FLOOR);
    expect(after.filter((target) => target > FLOOR)).toEqual([]);
    expect(session.state().test?.endedBy).toBe('done');
    expect(session.state().test?.effortEndsAt).toBe(stepStarts(7) + 31);
  });

  it('ridden to its last step: the top target is round(1.98 × threshold), and the cool-down asks for nothing', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    await ride(session, 0, WRITTEN_END - 1);
    const effort = targetsWritten(trainer.wire);
    expect(Math.max(...effort)).toBe(Math.round(1.98 * THRESHOLD));
    const mark = trainer.wire.length;
    await ride(session, WRITTEN_END, THE_END + 5);
    await flush(session);
    // The free ride's release, the ease to the floor, and no target.
    expect(targetsWritten(trainer.wire, mark).filter((target) => target > FLOOR)).toEqual([]);
    expect(session.state().test?.endedBy).toBeUndefined();
  });
});

describe('on a trainer that can ride a flat road, the effort’s end is a flat road — #3677, #3619', () => {
  it('Stop the test on step 7: the next command is the flat road, and no target above the floor follows', async () => {
    const { trainer, session } = await rig({ test: RAMP_TEST, canRideFlat: true });
    session.start(seconds(0));
    await ride(session, 0, stepStarts(7) + 30);
    await flush(session);
    const mark = trainer.wire.length;
    session.finishEffort(seconds(stepStarts(7) + 31));
    await flush(session);
    await ride(session, stepStarts(7) + 32, THE_END + 5);
    await flush(session);

    const ops = opCodesWritten(trainer.wire, mark);
    expect(ops[0], `written after the press: ${ops.join(', ')}`).toBe(SET_SIMULATION);
    // Once for the cool-down, not once a tick.
    expect(ops.filter((op) => op === SET_SIMULATION)).toHaveLength(1);
    const after = targetsWritten(trainer.wire, mark);
    expect(after.filter((target) => target > FLOOR)).toEqual([]);
    expect(session.state().test?.endedBy).toBe('done');
  });

  it('stalls on step 9: the next command is the flat road, and no target above the floor follows', async () => {
    const { trainer, session } = await rig({ test: RAMP_TEST, canRideFlat: true });
    session.start(seconds(0));
    const collapse = stepStarts(9) + 15;
    await ride(session, 0, collapse - 1);
    await flush(session);
    const mark = trainer.wire.length;
    await ride(session, collapse, THE_END + 5, collapsingFrom(collapse, collapse + 40));
    await flush(session);

    const ops = opCodesWritten(trainer.wire, mark);
    expect(ops[0], `written after the collapse: ${ops.join(', ')}`).toBe(SET_SIMULATION);
    // Once for the cool-down, not once a tick.
    expect(ops.filter((op) => op === SET_SIMULATION)).toHaveLength(1);
    const after = targetsWritten(trainer.wire, mark);
    expect(after.filter((target) => target > FLOOR)).toEqual([]);
    expect(session.state().test?.endedBy).toBe('stalled');
  });
});

describe('Stop the test writes nothing where there is no effort to end — #3677', () => {
  async function wireAfterPress(
    session: WorkoutSession,
    trainer: { readonly wire: Wire },
    at: number,
  ): Promise<readonly unknown[]> {
    // Whatever the last tick asked for lands first, so only the press is measured.
    await flush(session);
    const before = trainer.wire.length;
    session.finishEffort(seconds(at));
    await flush(session);
    return trainer.wire.slice(before);
  }

  it('in the warm-up', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    await ride(session, 0, 120);
    expect(await wireAfterPress(session, trainer, 120)).toEqual([]);
    expect(session.state().test?.endedBy).toBeUndefined();
  });

  it('in the cool-down', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    await ride(session, 0, WRITTEN_END + 30);
    expect(await wireAfterPress(session, trainer, WRITTEN_END + 30)).toEqual([]);
    expect(session.state().test?.endedBy).toBeUndefined();
  });

  it('a second time', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    await ride(session, 0, stepStarts(7) + 30);
    session.finishEffort(seconds(stepStarts(7) + 30));
    await flush(session);
    expect(await wireAfterPress(session, trainer, stepStarts(7) + 31)).toEqual([]);
    expect(session.state().test?.effortEndsAt).toBe(stepStarts(7) + 30);
  });

  it('on a workout that is not a test', async () => {
    const { trainer, session } = await rig({});
    session.start(seconds(0));
    await ride(session, 0, stepStarts(7) + 30);
    expect(await wireAfterPress(session, trainer, stepStarts(7) + 30)).toEqual([]);
    expect(session.state().test).toBeUndefined();
  });
});

describe('Stop the test pressed while the ride is paused or the trainer is lost — #3677', () => {
  it('paused: the press ends the effort, and after Resume nothing above the floor is written', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    await ride(session, 0, stepStarts(7) + 30);
    session.pause(seconds(stepStarts(7) + 31));
    await flush(session);
    session.finishEffort(seconds(stepStarts(7) + 40));
    await flush(session);
    expect(session.state().test?.endedBy).toBe('done');

    const mark = trainer.wire.length;
    session.resume(seconds(stepStarts(7) + 50));
    await ride(session, stepStarts(7) + 51, THE_END + 60);
    await flush(session);
    const after = targetsWritten(trainer.wire, mark);
    expect(
      after.filter((target) => target > FLOOR),
      `written: ${after.join(', ')}`,
    ).toEqual([]);
    // The effort ended where the pause kept the clock.
    expect(session.state().test?.effortEndsAt).toBe(stepStarts(7) + 31);
  });

  it('link lost: the press ends the effort, and after Carry on nothing above the floor is written', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    await ride(session, 0, stepStarts(7) + 30);
    session.linkLost(seconds(stepStarts(7) + 31));
    await flush(session);
    session.finishEffort(seconds(stepStarts(7) + 40));
    await flush(session);
    expect(session.state().test?.endedBy).toBe('done');

    const mark = trainer.wire.length;
    session.carryOn(seconds(stepStarts(7) + 50));
    await ride(session, stepStarts(7) + 51, THE_END + 60);
    await flush(session);
    const after = targetsWritten(trainer.wire, mark);
    expect(
      after.filter((target) => target > FLOOR),
      `written: ${after.join(', ')}`,
    ).toEqual([]);
  });
});

describe('the test rule is the effort’s only — #3677', () => {
  it('a stall in the warm-up is the ordinary rescue: relief, then the target back', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    await ride(session, 0, 99);
    const held = targetsWritten(trainer.wire).at(-1) ?? 0;
    const mark = trainer.wire.length;
    await ride(session, 100, 200, collapsingFrom(100, 115));
    const after = targetsWritten(trainer.wire, mark);
    // Relief: lower than what was held, and not the floor the test's end eases to.
    expect(after[0]).toBeLessThan(held);
    expect(after[0]).toBeGreaterThan(FLOOR);
    // And then the warm-up's own target back, above the relief.
    expect(Math.max(...after.slice(1))).toBeGreaterThan(after[0] ?? Infinity);
    expect(session.state().test?.endedBy).toBeUndefined();
  });
});

describe('a trainer lost in the effort and carried on (#2669) — #3677', () => {
  it('resumes in the block it was in, and a stall after it still writes nothing above the floor', async () => {
    const { trainer, session } = await rig();
    session.start(seconds(0));
    await ride(session, 0, stepStarts(8) + 20);
    const block = session.state().player.segment?.block;
    session.linkLost(seconds(stepStarts(8) + 21));
    session.carryOn(seconds(stepStarts(8) + 25));
    await ride(session, stepStarts(8) + 25, stepStarts(9) + 14);
    expect(session.state().player.segment?.block).toBe((block ?? 0) + 1);

    const collapse = stepStarts(9) + 15;
    const mark = trainer.wire.length;
    await ride(session, collapse, THE_END + 5, collapsingFrom(collapse, collapse + 40));
    await flush(session);
    const after = targetsWritten(trainer.wire, mark);
    expect(after[0]).toBe(FLOOR);
    expect(after.filter((target) => target > FLOOR)).toEqual([]);
    expect(session.state().test?.endedBy).toBe('stalled');
  });
});

describe('a test refuses what it is not — #3677', () => {
  it('a start part way in', async () => {
    const { trainer, session } = await rig();
    expect(() => {
      session.start(seconds(0), seconds(stepStarts(3)));
    }).toThrow(RangeError);
    expect(session.state().player.status).toBe('idle');
    expect(trainer.wire.filter((entry) => entry.bytes[0] === SET_TARGET_POWER)).toEqual([]);
  });

  it('a re-plan, and keeping one', async () => {
    const { session } = await rig();
    session.start(seconds(0));
    const plan = session.plan();
    expect(
      session.revise(
        expandWorkout({
          name: 'Other',
          blocks: [{ kind: 'steady', seconds: seconds(60), target: thresholdShare(0.5) }],
        }),
      ),
    ).toBe(false);
    expect(session.keepPlan()).toBe(false);
    expect(session.plan()).toEqual(plan);
    expect(plan.waiting).toBeUndefined();
  });
});
