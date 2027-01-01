// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #14's control loop, driven against the #44 simulator.
 *
 * ⚠️ **This file is the point of the whole slice.** `player.test.ts` proves the
 * player's decisions and `erg-writer.test.ts` proves the writer's queue; each
 * does so against the other's *absence*. Three of #14's criteria are about the
 * two agreeing, and no test inside either package can see that:
 *
 * - *"each interval's target is sent **and acknowledged** before the interval is
 *   treated as begun"* — a claim about a round trip;
 * - *"a trainer disconnect mid-workout pauses the workout and preserves the
 *   recording rather than losing the session"*;
 * - *"a completed ERG workout's recorded power matches the target profile within
 *   a stated tolerance"* — a claim about the machine's **own** power stream.
 *
 * The trainer here is the #44 simulator with its own state, its own control
 * permission rules and its own 1 Hz notification loop, reached through the same
 * octet bridge #43 and #90 use. Power is read from `transport.subscribe('power')`
 * — the stream the ride recorder consumes — so a loop that reported a target it
 * never applied fails here and could not fail against a fake.
 */

import {
  expandWorkout,
  LOW_POWER_REASON,
  RELIEF_SHARE,
  revolutionsPerMinute,
  seconds,
  thresholdShare,
  THRESHOLD_POWER_MAXIMUM,
  TRAINER_SILENT_REASON,
  watts,
  type CadenceReading,
  type Seconds,
  type ThresholdShare,
  type Watts,
  type WorkoutTimeline,
  type Workout,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { SensorError } from '@onyourleft/sensors';
import { ftmsTrainer, type SimulatedDeviceSpec } from '@onyourleft/sensors/simulator';
import type { ScheduleTimeout } from '@onyourleft/sensors/protocol';
import { connectSimulatedTrainer } from '@onyourleft/sensors/protocol/testing';
import { describe, expect, it } from 'vitest';

import {
  CADENCE_HISTORY_SECONDS,
  CARRY_ON_RAMP_SECONDS,
  createWorkoutSession,
  ERG_STEP_RAMP_SECONDS,
  FLAT_ROAD,
  FLAT_ROAD_REFUSED,
  FLOOR_EASE_CEILING,
  LARGEST_RAISE_WATTS,
  raiseRefusedText,
  RELEASE_INCOMPLETE,
  STEP_DOWN_UNCONFIRMED,
  targetCappedText,
  THRESHOLD_NOT_RIDDEN,
  type WorkoutRelease,
  type WorkoutSession,
  type WorkoutTrainer,
} from './session';
import { workoutTrainerOver } from './session-testing';
import { TargetHeldBack } from '../ride/held-back';
import { METRIC_STALE_AFTER_SECONDS } from '../ride/metrics';

/** Control point op codes, FTMS Table 4.15 — written out so a test reads the wire. */
const RESET = 0x01;
const SET_TARGET_POWER = 0x05;
const STOP_OR_PAUSE = 0x08;

const THRESHOLD = watts(250);

const steady = (length: number, share: number): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(length),
  target: thresholdShare(share),
});

const workout = (blocks: readonly WorkoutBlock[]): Workout => ({ name: 'Test', blocks });

/**
 * Two intervals with different targets. Short, because the loop runs at 1 Hz
 * and every tick is a real round trip through the simulator's control point.
 */
const TWO_INTERVALS = () => expandWorkout(workout([steady(6, 0.6), steady(6, 1.0)]));

/**
 * The trainer #372 was measured on: an acknowledged Stop leaves its targets
 * applied. ⚠️ A double built to model one machine's behaviour. It proves
 * nothing about any real trainer; validation 0002 Parts R and S are that.
 */
const RETAINS_THROUGH_STOP = () => ftmsTrainer({ id: 'kickr', retainsTargetsThroughStop: true });

/**
 * The same machine with a Supported Power Range that starts above zero, so an
 * ease to "the floor" is a number a test can tell from 0 W and from a
 * hard-coded one (#441). Read back through `trainer.powerRange`, never typed.
 */
const FLOOR_WATTS = 25;
const MEASURED_TRAINER = (grid = 1) =>
  ftmsTrainer({
    id: 'kickr',
    powerIncrement: watts(grid),
    retainsTargetsThroughStop: true,
    minTargetPower: watts(FLOOR_WATTS),
  });

/**
 * What a hand-built trainer double says of Target Setting bit 13 — #3619: it
 * cannot ride a flat road, so a free stretch is eased to the floor, which is
 * what every double here was written against.
 */
const NO_FLAT_ROAD: Pick<WorkoutTrainer, 'canRideFlat' | 'rideFlat' | 'mayBeOnADescent'> = {
  canRideFlat: () => false,
  mayBeOnADescent: () => false,
  rideFlat: () => Promise.reject(new Error('this double cannot ride a flat road')),
};

/** A `0x05` Set Target Power write, as octets: op code, then sint16 little-endian. */
const targetWrite = (target: number): number[] => [SET_TARGET_POWER, target & 0xff, target >> 8];

async function loop(
  timelineFactory = TWO_INTERVALS,
  spec?: SimulatedDeviceSpec,
  scheduleTimeout?: ScheduleTimeout,
) {
  const trainer = await connectSimulatedTrainer({ spec, scheduleTimeout });
  await trainer.control.requestControl();
  const session = createWorkoutSession({
    timeline: timelineFactory(),
    thresholdPower: THRESHOLD,
    control: workoutTrainerOver(trainer.control),
    powerFloor: trainer.powerRange.minimum,
    powerIncrement: trainer.powerRange.increment,
  });
  return { trainer, session };
}

/**
 * Run the workout second by second, letting every outstanding write settle
 * before the next tick.
 *
 * ⚠️ `settled()` between ticks is what makes this a *test* rather than a race.
 * The loop itself deliberately does not await a write inside a tick — the ride
 * does not stop for a slow machine — so a test that ticked without settling
 * would be asserting against whatever the microtask queue happened to do.
 */
async function ride(
  session: WorkoutSession,
  fromSecond: number,
  toSecond: number,
  cadenceAt?: (second: number) => CadenceReading | undefined,
): Promise<void> {
  for (let second = fromSecond; second <= toSecond; second += 1) {
    const reading = cadenceAt?.(second);
    if (reading !== undefined) {
      session.observeCadence(reading);
    }
    session.tick(seconds(second));
    await session.settled();
  }
}

/**
 * {@link ride}, with the machine's clock kept to the ride's.
 *
 * ⚠️ The bench's clock moves one second per control point write. Until #542
 * the player rewrote its target every second, so that was one second per tick
 * by accident — and a test reading the machine's own power stream was reading
 * a stream the refresh was clocking. A steady block is written once now, so a
 * tick that wrote nothing advances the machine itself.
 */
async function rideClocked(
  trainer: { readonly wire: readonly unknown[]; readonly bench: { advance(by: Seconds): void } },
  session: WorkoutSession,
  fromSecond: number,
  toSecond: number,
): Promise<void> {
  for (let second = fromSecond; second <= toSecond; second += 1) {
    const before = trainer.wire.length;
    session.tick(seconds(second));
    await session.settled();
    if (trainer.wire.length === before) {
      trainer.bench.advance(seconds(1));
    }
  }
}

/**
 * Let a release run out. It is not the writer's, so `settled()` does not wait
 * for it: a Stop queued behind the control's own promise chain lands a few
 * microtasks after the tick that asked for it.
 */
async function flush(): Promise<void> {
  for (let tick = 0; tick < 20; tick += 1) {
    await Promise.resolve();
  }
}

describe('a target reaches the trainer and comes back acknowledged', () => {
  it('holds the first interval on the machine itself', async () => {
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 2);

    // Read from the simulator's own state, not from what the session believes.
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().holding).toBe(150);
  });

  it('does not treat the second interval as begun until the first is answered', async () => {
    // ⚠️ #14's criterion in its literal form. The machine is stalled, so the
    // write for interval one never completes — and the loop must not send
    // interval two's target on top of it.
    const { trainer, session } = await loop();
    session.start(seconds(0));

    trainer.stall();
    session.tick(seconds(0));
    for (let second = 1; second <= 8; second += 1) {
      session.tick(seconds(second));
    }
    await Promise.resolve();

    const writes = trainer.wire.filter((entry) => entry.direction === 'write');
    // One Request Control from the harness, one Set Target Power. Nine ticks
    // spanning both intervals produced exactly one setpoint.
    expect(writes.filter((entry) => entry.bytes[0] === 0x05)).toHaveLength(1);

    trainer.release();
    await session.settled();
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
  });

  it('moves to the second interval once the first has landed', async () => {
    const { trainer, session } = await loop();
    session.start(seconds(0));
    // #4425: the second interval is 100 W up, so it is reached by the ramp.
    await ride(session, 0, 6 + ERG_STEP_RAMP_SECONDS - 1);
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);
  });
});

describe('a completed ERG workout holds the target profile', () => {
  it('matches the machine power stream to the plan within a tolerance', async () => {
    // The simulator reports `targetPower ?? rider.power`, so the power stream
    // follows the setpoint the same way a real ERG trainer's does. The
    // tolerance is not a fudge: it is the quantisation the machine declares
    // (a 1 W increment) plus the one second between a target being sent and
    // the notification that carries it.
    const TOLERANCE_WATTS = 1;
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await rideClocked(trainer, session, 0, 11);

    // Group the power stream by the plan's interval, discarding the first
    // reading of each — the one that may predate the setpoint reaching the
    // machine. What is asserted is the steady state, which is the claim.
    const readings = trainer.powers.map((measurement) => measurement.power as number);
    expect(readings.length).toBeGreaterThan(6);

    const settledReadings = readings.slice(2);
    // #4425: the 100 W rise into the second interval is ramped, so the
    // readings on the ramp lie between the two targets — no more of them than
    // the ramp has steps before the target, each above the last.
    const onTheRamp = settledReadings.filter(
      (reading) => reading > 150 + TOLERANCE_WATTS && reading < 250 - TOLERANCE_WATTS,
    );
    expect(onTheRamp.length).toBeGreaterThan(0);
    expect(onTheRamp.length).toBeLessThanOrEqual(ERG_STEP_RAMP_SECONDS - 1);
    expect(onTheRamp).toStrictEqual([...onTheRamp].sort((a, b) => a - b));
    for (const reading of settledReadings.filter((each) => !onTheRamp.includes(each))) {
      const nearest = [150, 250].reduce((best, target) =>
        Math.abs(reading - target) < Math.abs(reading - best) ? target : best,
      );
      expect(Math.abs(reading - nearest)).toBeLessThanOrEqual(TOLERANCE_WATTS);
    }

    // And both targets were actually visited, so the assertion above is not
    // satisfied by a workout that never left its first interval.
    expect(settledReadings).toContain(150);
    expect(settledReadings).toContain(250);
  });

  it('reaches the finish and lets the trainer go with one Stop — #372', async () => {
    // ⚠️ PR #442 first made this a Reset, and a reviewer who remembers
    // `[RESET]` here is reading the old file: on the owner's trainer a Reset
    // cleared nothing a Stop did not, and it revoked control. So the double
    // keeps its target through the Stop, as the measured machine does, and
    // what is asserted is what was SENT — not that anything let go. Not a
    // target of zero either: a machine holding 0 W is still holding.
    const { trainer, session } = await loop(TWO_INTERVALS, RETAINS_THROUGH_STOP());
    session.start(seconds(0));
    await ride(session, 0, 12);
    await flush();

    expect(session.state().player.status).toBe('finished');
    const writes = trainer.wire.filter((entry) => entry.direction === 'write');
    // #2348: the last interval is stepped down to the floor, and THEN the
    // Stop — so what the measured machine keeps through it is the floor.
    expect(writes.slice(-2).map((entry) => [...entry.bytes])).toStrictEqual([
      targetWrite(trainer.powerRange.minimum),
      [STOP_OR_PAUSE, 0x01],
    ]);
    expect(writes.filter((entry) => entry.bytes[0] === RESET)).toHaveLength(0);
    expect(trainer.control.hasControl()).toBe(true);
    // The measured machine's behaviour, stated rather than hidden: it is still
    // holding a target — the floor, no longer the last interval's 250 W.
    expect(trainer.targetPowerOnTheTrainer()).toBe(trainer.powerRange.minimum);
    expect(session.state().holding).toBe(trainer.powerRange.minimum);
    expect(session.state().lastFault).toBeUndefined();
  });
});

describe('a trainer disconnect pauses the workout and preserves it', () => {
  it('keeps the offset it had reached and writes nothing more', async () => {
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 3);
    const before = trainer.wire.length;

    session.linkLost(seconds(4));
    session.tick(seconds(300));
    await Promise.resolve();

    expect(session.state().player.status).toBe('paused');
    expect(session.state().player.elapsed).toBe(4);
    expect(trainer.wire).toHaveLength(before);
  });

  it('writes targets again once the trainer comes back', async () => {
    // ⚠️ The defect this test was written to find. `linkLost` used to close the
    // ERG writer, which is permanent — so a rider whose trainer dropped and
    // reconnected had a session that never wrote another target. #14 asks a
    // disconnect to *preserve* the session, and a workout that silently stops
    // controlling the trainer is the session lost with the clock still running.
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 1);

    session.linkLost(seconds(2));
    session.resume(seconds(2));
    // #4425: through the ramp to the second interval's 100 W rise.
    await ride(session, 3, 6 + ERG_STEP_RAMP_SECONDS - 1);

    expect(trainer.targetPowerOnTheTrainer()).toBe(250);
  });

  it('writes the SAME target again after the link came back, not only the next one — #1305', async () => {
    // The session remembers the last target it offered so a clamped ramp is
    // not rewritten every tick (#1297). A lost link forgets it: what the
    // machine holds after a reconnection is not known to be that target.
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 1);

    session.linkLost(seconds(2));
    session.resume(seconds(2));
    await ride(session, 3, 4);

    // Still the first interval (150 W): written before the drop, and again after.
    const targets = trainer.wire
      .filter((entry) => entry.direction === 'write' && entry.bytes[0] === SET_TARGET_POWER)
      .map((entry) => [...entry.bytes]);
    expect(targets).toStrictEqual([targetWrite(150), targetWrite(150)]);
  });

  it('resumes where it stopped rather than where the clock is', async () => {
    const { session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 3);
    session.linkLost(seconds(4));

    session.resume(seconds(900));
    session.tick(seconds(902));
    await Promise.resolve();

    expect(session.state().player.status).toBe('running');
    expect(session.state().player.elapsed).toBe(6);
  });
});

/** The `0x05` targets written since `from`, in watts, in order. */
function targetsWritten(
  trainer: { readonly wire: readonly { direction: string; bytes: readonly number[] }[] },
  from = 0,
): number[] {
  return trainer.wire
    .slice(from)
    .filter((entry) => entry.direction === 'write' && entry.bytes[0] === SET_TARGET_POWER)
    .map((entry) => (entry.bytes[1] ?? 0) | ((entry.bytes[2] ?? 0) << 8));
}

describe('a workout carried on after its trainer reconnected eases back up — #2669', () => {
  const ONE_LONG_BLOCK = () => expandWorkout(workout([steady(600, 0.8)]));

  it('ramps from the trainer’s floor to the block’s target over the ramp, one acknowledged step a tick', async () => {
    const { trainer, session } = await loop(ONE_LONG_BLOCK, MEASURED_TRAINER());
    session.start(seconds(0));
    await ride(session, 0, 3);
    // The control: before the drop the block's own 200 W went on at once.
    expect(targetsWritten(trainer)).toStrictEqual([200]);
    session.linkLost(seconds(4));
    const before = trainer.wire.length;

    session.carryOn(seconds(50));
    // Nothing is written by the call itself: the first write is a tick's.
    expect(targetsWritten(trainer, before)).toStrictEqual([]);
    const byTick: number[][] = [];
    for (let second = 50; second <= 50 + CARRY_ON_RAMP_SECONDS + 3; second += 1) {
      const from = trainer.wire.length;
      session.tick(seconds(second));
      await session.settled();
      byTick.push(targetsWritten(trainer, from));
    }

    const ramp = byTick.flat();
    // From the floor, never a step to the block's target, rising every tick…
    expect(ramp[0]).toBe(FLOOR_WATTS);
    for (let step = 1; step < ramp.length; step += 1) {
      expect(ramp[step]).toBeGreaterThan(ramp[step - 1] ?? Infinity);
    }
    // …reaching 200 W only once the ramp has run its length, and then held.
    expect(
      byTick
        .slice(0, CARRY_ON_RAMP_SECONDS)
        .flat()
        .every((written) => written < 200),
    ).toBe(true);
    expect(byTick[CARRY_ON_RAMP_SECONDS]).toStrictEqual([200]);
    expect(byTick.slice(CARRY_ON_RAMP_SECONDS + 1).flat()).toStrictEqual([]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(200);
    expect(session.state().holding).toBe(200);
  });

  it('carries on from where it was, not where the clock is', async () => {
    const { session } = await loop(ONE_LONG_BLOCK, MEASURED_TRAINER());
    session.start(seconds(0));
    await ride(session, 0, 3);
    session.linkLost(seconds(4));

    session.carryOn(seconds(900));
    session.tick(seconds(902));
    await session.settled();

    expect(session.state().player.status).toBe('running');
    expect(session.state().player.elapsed).toBe(6);
  });

  it('holds back nothing on a plain resume: only a carry-on ramps', async () => {
    const { trainer, session } = await loop(ONE_LONG_BLOCK, MEASURED_TRAINER());
    session.start(seconds(0));
    await ride(session, 0, 3);
    session.linkLost(seconds(4));
    const before = trainer.wire.length;

    session.resume(seconds(50));
    await ride(session, 50, 51);

    expect(targetsWritten(trainer, before)).toStrictEqual([200]);
  });

  it('does not carry the carry-on ramp into the next workout started on the same session', async () => {
    const { trainer, session } = await loop(ONE_LONG_BLOCK, MEASURED_TRAINER());
    session.start(seconds(0));
    await ride(session, 0, 1);
    session.linkLost(seconds(2));
    session.carryOn(seconds(10));
    await ride(session, 10, 11);
    const before = trainer.wire.length;

    session.start(seconds(12));
    // #4425: the trainer confirmed only the carry-on's low first steps, so the
    // new workout's 200 W is a large rise and has a ramp of its own — the
    // short one, at 200 W by its last tick, where the carry-on's ten seconds
    // would still be far under it.
    await ride(session, 12, 12 + ERG_STEP_RAMP_SECONDS - 1);

    const written = targetsWritten(trainer, before);
    expect(written).toHaveLength(ERG_STEP_RAMP_SECONDS);
    expect(written.at(-1)).toBe(200);
  });
});

// #4425, the owner's ruling of 2026-12-15: a large rise in ERG target is
// ramped over a few seconds; only what is written changes.
describe('a large rise in ERG target is ramped, not stepped — #4425', () => {
  /** What each tick wrote, by tick, from `from` to `to`. */
  async function writesByTick(
    trainer: Awaited<ReturnType<typeof loop>>['trainer'],
    session: WorkoutSession,
    from: number,
    to: number,
  ): Promise<number[][]> {
    const byTick: number[][] = [];
    for (let second = from; second <= to; second += 1) {
      const before = trainer.wire.length;
      session.tick(seconds(second));
      await session.settled();
      byTick.push(targetsWritten(trainer, before));
    }
    return byTick;
  }

  it('ramps from the target the trainer confirmed to the block’s, one acknowledged step a tick', async () => {
    const { trainer, session } = await loop();
    session.start(seconds(0));
    const byTick = await writesByTick(trainer, session, 0, 6 + ERG_STEP_RAMP_SECONDS);

    // 150 W at once; then the 100 W rise in steps from the confirmed 150 W,
    // the block's 250 W on the ramp's last tick, and nothing after.
    expect(byTick.slice(0, 6)).toStrictEqual([[150], [], [], [], [], []]);
    expect(byTick.slice(6)).toStrictEqual([[170], [190], [210], [230], [250], []]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);
    expect(session.state().holding).toBe(250);
  });

  it('keeps the workout’s own target and clock while the trainer is on the ramp', async () => {
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 7);

    // Mid-ramp: the machine holds a step, and says so…
    expect(trainer.targetPowerOnTheTrainer()).toBe(190);
    expect(session.state().holding).toBe(190);
    // …while the workout is in its second block at the plan's own target,
    // on the ride's clock.
    const player = session.state().player;
    expect(player.elapsed).toBe(7);
    expect(player.segment?.from).toBe(1.0);
    expect(player.intent).toMatchObject({ kind: 'write-target', watts: 250 });
  });

  it('writes a rise of no more than the step, and every fall, at once', async () => {
    const { trainer, session } = await loop(() =>
      expandWorkout(workout([steady(6, 0.6), steady(6, 0.6 + 50 / 250), steady(6, 0.4)])),
    );
    session.start(seconds(0));
    await ride(session, 0, 13);
    // 150 W, 200 W (exactly the step) and 100 W, each in one write.
    expect(targetsWritten(trainer)).toStrictEqual([150, 200, 100]);
  });

  it('writes a fall that arrives mid-ramp at once, never above the plan’s target', async () => {
    // A 150 W block, then a steep falling ramp block that starts 200 W up and
    // falls below the block the ramp began from.
    const timeline = expandWorkout(workout([steady(6, 0.6), steady(30, 0.6)]));
    const { trainer, session } = await loop(() => ({
      ...timeline,
      segments: timeline.segments.map((segment, index) =>
        index === 1
          ? {
              ...segment,
              endsAt: seconds(9),
              from: 1.4 as ThresholdShare,
              to: 0.1 as ThresholdShare,
            }
          : segment,
      ),
    }));
    session.start(seconds(0));
    await ride(session, 0, 5);
    const overshoots: string[] = [];
    for (let second = 6; second <= 8; second += 1) {
      const before = trainer.wire.length;
      session.tick(seconds(second));
      await session.settled();
      const intent = session.state().player.intent;
      for (const written of targetsWritten(trainer, before)) {
        if (intent.kind === 'write-target' && written > intent.watts) {
          overshoots.push(`${second}s: wrote ${written} for a plan of ${intent.watts}`);
        }
      }
    }
    expect(overshoots).toStrictEqual([]);
  });

  it('starts from the target the trainer confirmed, not from anything this workout offered', async () => {
    const { trainer, session } = await loop(() => expandWorkout(workout([steady(30, 0.8)])));
    // A target set on the trainer before the workout, through the same client.
    await trainer.control.setTargetPower(watts(100));
    const before = trainer.wire.length;
    session.start(seconds(0));
    await ride(session, 0, ERG_STEP_RAMP_SECONDS);

    expect(targetsWritten(trainer, before)).toStrictEqual([120, 140, 160, 180, 200]);
  });

  it('plans the ramp again from what the trainer holds when the block changes on it', async () => {
    const { trainer, session } = await loop(() =>
      expandWorkout(workout([steady(6, 0.4), steady(2, 0.8), steady(30, 1.2)])),
    );
    session.start(seconds(0));
    await ride(session, 0, 8 + ERG_STEP_RAMP_SECONDS);

    // 100 W; two steps towards 200 W; then towards 300 W from the 140 W the
    // trainer confirmed, never a jump from where the first ramp would be.
    expect(targetsWritten(trainer)).toStrictEqual([100, 120, 140, 172, 204, 236, 268, 300]);
  });

  it('plans the ramp again from the floor after a pause on it', async () => {
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(6, 0.6), steady(30, 1.0)])),
      MEASURED_TRAINER(),
    );
    session.start(seconds(0));
    await ride(session, 0, 7);
    session.pause(seconds(8));
    await session.settled();
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
    const before = trainer.wire.length;

    session.resume(seconds(20));
    await ride(session, 20, 20 + ERG_STEP_RAMP_SECONDS - 1);

    // From the 25 W floor the pause eased to, not on from where it stopped.
    expect(targetsWritten(trainer, before)).toStrictEqual([70, 115, 160, 205, 250]);
  });

  it('ends the ramp at the ride’s ceiling when the block asks for more', async () => {
    const timeline = expandWorkout(workout([steady(30, 0.6), steady(30, 3.0)]));
    const { trainer, session } = await loop(() => ({
      ...timeline,
      segments: timeline.segments.map((segment, index) =>
        index === 1
          ? { ...segment, from: 3.5 as ThresholdShare, to: 3.5 as ThresholdShare }
          : segment,
      ),
    }));
    session.start(seconds(0));
    await ride(session, 0, 30 + ERG_STEP_RAMP_SECONDS);

    // To 750 W, three times the threshold, in steps of a fifth of 600 W.
    expect(targetsWritten(trainer)).toStrictEqual([150, 270, 390, 510, 630, 750]);
    expect(session.state().lastFault).toBe(targetCappedText(watts(750)));
  });
});

/**
 * Every rise put on the wire, each against the last target the trainer had
 * ANSWERED with success before it — read from the control point's own
 * octets, in the order they crossed it, never from what the session says.
 */
function risesAboveConfirmed(
  wire: readonly { readonly direction: string; readonly bytes: readonly number[] }[],
): number[] {
  const rises: number[] = [];
  let asked: number | undefined;
  let confirmed: number | undefined;
  for (const { direction, bytes } of wire) {
    if (direction === 'write' && bytes[0] === SET_TARGET_POWER) {
      asked = (bytes[1] ?? 0) | ((bytes[2] ?? 0) << 8);
      if (confirmed !== undefined) {
        rises.push(asked - confirmed);
      }
    } else if (direction === 'indication' && bytes[1] === SET_TARGET_POWER && bytes[2] === 0x01) {
      confirmed = asked;
    }
  }
  return rises;
}

// #4552: the ramp's steps are bounded by what the trainer CONFIRMED, not by
// where the ride clock has got to.
describe('each step of an ERG ramp is at most the planned step above the last confirmed target — #4552', () => {
  /** 100 W, then 400 W: a 300 W rise, so a planned step of 60 W. */
  const HARD_START = () => expandWorkout(workout([steady(6, 0.4), steady(60, 1.6)]));
  const PLANNED_STEP = 300 / ERG_STEP_RAMP_SECONDS;

  /** Tick at each of `at`, each write answered before the next. */
  async function tickAt(session: WorkoutSession, at: readonly number[]): Promise<void> {
    for (const second of at) {
      session.tick(seconds(second));
      await session.settled();
    }
  }

  it('climbs one planned step a tick however far apart the ticks are', async () => {
    const { trainer, session } = await loop(HARD_START);
    session.start(seconds(0));
    await tickAt(session, [0, 6, 10, 19, 21, 40, 41, 42]);

    expect(targetsWritten(trainer)).toStrictEqual([100, 160, 220, 280, 340, 400]);
    expect(Math.max(...risesAboveConfirmed(trainer.wire))).toBe(PLANNED_STEP);
    expect(trainer.targetPowerOnTheTrainer()).toBe(400);
  });

  it('is not hurried by ticks that come fast after a gap', async () => {
    const { trainer, session } = await loop(HARD_START);
    session.start(seconds(0));
    // One step at 6 s, nothing until 12 s, then four ticks a second.
    await tickAt(session, [0, 6, 12]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(220);
    await tickAt(session, [12.25, 12.5, 12.75, 13]);
    // A second later it is one planned step on, not four.
    expect(trainer.targetPowerOnTheTrainer()).toBe(280);
    await tickAt(session, [13.25, 13.5, 13.75, 14, 14.25, 14.5, 14.75, 15]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(400);
    expect(Math.max(...risesAboveConfirmed(trainer.wire))).toBeLessThanOrEqual(PLANNED_STEP);
  });

  it('takes one planned step from a step the trainer confirmed late', async () => {
    const { trainer, session } = await loop(HARD_START);
    session.start(seconds(0));
    await ride(session, 0, 5);

    // The first step goes out and is answered only at 15 s, long after the
    // ramp's own five seconds.
    trainer.stall();
    for (let second = 6; second <= 14; second += 1) {
      session.tick(seconds(second));
    }
    await flush();
    expect(targetsWritten(trainer)).toStrictEqual([100, 160]);
    trainer.release();
    await session.settled();
    expect(trainer.targetPowerOnTheTrainer()).toBe(160);

    await ride(session, 15, 20);
    expect(targetsWritten(trainer)).toStrictEqual([100, 160, 220, 280, 340, 400]);
    expect(Math.max(...risesAboveConfirmed(trainer.wire))).toBe(PLANNED_STEP);
  });

  it('says it is on a ramp from the first step confirmed until the target is, and not while a step is refused', async () => {
    const { trainer, session } = await loop(HARD_START);
    session.start(seconds(0));
    await ride(session, 0, 5);
    expect(session.state().ramping).toBe(false);
    await ride(session, 6, 9);
    expect(trainer.targetPowerOnTheTrainer()).toBe(340);
    expect(session.state().ramping).toBe(true);

    // The target itself on its way: what is held is still the ramp's step.
    trainer.stall();
    session.tick(seconds(10));
    await flush();
    expect(targetsWritten(trainer).at(-1)).toBe(400);
    expect(session.state().ramping).toBe(true);
    trainer.release();
    await session.settled();
    expect(session.state().ramping).toBe(false);

    // Again, and this time the machine takes control away on the way up.
    const second = await loop(HARD_START);
    second.session.start(seconds(0));
    await ride(second.session, 0, 7);
    expect(second.session.state().ramping).toBe(true);
    second.trainer.handle().script({ kind: 'control-permission-lost' });
    await ride(second.session, 8, 9);
    expect(second.session.state().ramping).toBe(false);
    // Nor while the next try is on its way: nothing says it will be taken.
    await second.trainer.control.requestControl();
    second.trainer.stall();
    second.session.tick(seconds(10));
    await flush();
    expect(second.session.state().writing).toBe(true);
    expect(second.session.state().ramping).toBe(false);
    second.trainer.release();
    await second.session.settled();
    expect(second.session.state().ramping).toBe(true);
  });

  it('starts again from the last confirmed target when a step is never answered', async () => {
    const timeouts: (() => void)[] = [];
    const { trainer, session } = await loop(HARD_START, undefined, (_after, run) => {
      timeouts.push(run);
      return () => undefined;
    });
    session.start(seconds(0));
    await ride(session, 0, 6);
    expect(targetsWritten(trainer)).toStrictEqual([100, 160]);

    // The step to 220 W is lost: the client gives up on it, and can no longer
    // say what the trainer holds. 160 W is still the last it confirmed.
    trainer.stall();
    session.tick(seconds(7));
    await flush();
    timeouts.at(-1)?.();
    await session.settled();
    expect(trainer.control.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 220 });
    trainer.release();
    await flush();

    const before = trainer.wire.length;
    await ride(session, 13, 13);
    // From 160 W by a fifth of the 240 W left; never the block's 400 W.
    expect(targetsWritten(trainer, before)).toStrictEqual([208]);
    await ride(session, 14, 18);
    expect(targetsWritten(trainer, before)).toStrictEqual([208, 256, 304, 352, 400]);
  });

  it('still reaches the target on a trainer whose increment is coarser than the step', async () => {
    // 100 W to 160 W by 12 W steps, on a machine that holds only every 25 W:
    // the first step lands on the 100 W it already held.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(6, 0.4), steady(60, 0.64)])),
      ftmsTrainer({ id: 'kickr', powerIncrement: watts(25) }),
    );
    session.start(seconds(0));
    await ride(session, 0, 20);

    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().writing).toBe(false);
    // One increment at a time, the least such a machine can be raised by.
    expect(Math.max(...risesAboveConfirmed(trainer.wire))).toBe(25);
  });

  it('holds the bound on a trainer that holds only every 5 W', async () => {
    // 100 W to 185 W: steps of 17 W, on a machine that holds every 5 W.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(6, 0.4), steady(60, 0.74)])),
      ftmsTrainer({ id: 'kickr', powerIncrement: watts(5) }),
    );
    session.start(seconds(0));
    await ride(session, 0, 20);

    expect(trainer.targetPowerOnTheTrainer()).toBe(185);
    expect(Math.max(...risesAboveConfirmed(trainer.wire))).toBeLessThanOrEqual(17);
  });

  // The owner's ruling of 2026-12-19: none confirmed is written at once.
  it('writes the first target after a free ride at once, though the ride cut a ramp short', async () => {
    const { trainer, session } = await flatLoop([
      steady(6, 0.4),
      steady(2, 1.4),
      { kind: 'free-ride', seconds: seconds(6) },
      steady(30, 1.2),
    ]);
    session.start(seconds(0));
    await ride(session, 0, 13);
    expect(trainer.gradeOnTheTrainer()).toBe(0);
    expect(targetsWritten(trainer)).toStrictEqual([100, 150, 200]);

    await ride(session, 14, 16);
    expect(targetsWritten(trainer)).toStrictEqual([100, 150, 200, 300]);
  });

  it('writes a workout’s first target at once, though the one before it stopped on a ramp', async () => {
    const { trainer, session } = await loop(HARD_START);
    session.start(seconds(0));
    await ride(session, 0, 7);
    // The machine can no longer be said to hold the ramp's last step.
    await trainer.control.stop();
    expect(trainer.control.targetPower().kind).toBe('unknown');
    const before = trainer.wire.length;

    session.start(seconds(20), seconds(10));
    await ride(session, 20, 21);
    expect(targetsWritten(trainer, before)).toStrictEqual([400]);
  });
});

// #4647: what is left of a climb after a step is lost, after an ease or a lost
// link, and on a machine that rounds. Read off the control point, as above.
describe('a climb starts from a target the trainer is known to hold, and stays a climb — #4647', () => {
  const HARD_START = () => expandWorkout(workout([steady(6, 0.4), steady(120, 1.6)]));

  /** Every procedure timeout the client armed, to be run by the test. */
  async function timedLoop(timeline: () => WorkoutTimeline, spec = MEASURED_TRAINER()) {
    const timeouts: (() => void)[] = [];
    const looped = await loop(timeline, spec, (_after, run) => {
      timeouts.push(run);
      return () => undefined;
    });
    /** The write on the wire is lost: no answer, and the client gives up on it; so are those behind it. */
    const lose = async (writes = 1): Promise<void> => {
      for (let lost = 0; lost < writes; lost += 1) {
        await flush();
        timeouts.at(-1)?.();
      }
      await looped.session.settled();
      looped.trainer.release();
      await flush();
    };
    return { ...looped, lose };
  }

  describe('carrying on after a reconnect', () => {
    it('climbs a tenth of the rise a tick at most, however far apart the ticks are', async () => {
      const { trainer, session } = await loop(HARD_START, MEASURED_TRAINER());
      session.start(seconds(0));
      await ride(session, 0, 12);
      session.linkLost(seconds(13));
      const before = trainer.wire.length;

      session.carryOn(seconds(50));
      for (const second of [50, 58, 66, 67, 67.25, 67.5, 68, 80]) {
        session.tick(seconds(second));
        await session.settled();
      }
      await ride(session, 81, 95);

      const written = targetsWritten(trainer, before);
      expect(written[0]).toBe(FLOOR_WATTS);
      expect(written.at(-1)).toBe(400);
      // A tenth of the 375 W from the floor, rounded up to a whole watt.
      expect(Math.max(...risesAboveConfirmed(trainer.wire.slice(before)))).toBe(38);
    });

    it('waits at the floor until the trainer has confirmed it', async () => {
      const { trainer, session, lose } = await timedLoop(HARD_START);
      session.start(seconds(0));
      await ride(session, 0, 12);
      session.linkLost(seconds(13));
      const before = trainer.wire.length;

      session.carryOn(seconds(50));
      trainer.stall();
      session.tick(seconds(50));
      await lose();
      await ride(session, 58, 59);
      expect(targetsWritten(trainer, before)).toStrictEqual([FLOOR_WATTS, FLOOR_WATTS, 63]);
    });

    it('goes on by the same steps into a harder block, and into a block that climbs', async () => {
      const { trainer, session } = await loop(
        () =>
          expandWorkout(
            workout([
              steady(10, 0.4),
              {
                kind: 'ramp',
                seconds: seconds(600),
                from: thresholdShare(1.0),
                to: thresholdShare(1.4),
              },
            ]),
          ),
        MEASURED_TRAINER(),
      );
      session.start(seconds(0));
      await ride(session, 0, 6);
      session.linkLost(seconds(7));
      const before = trainer.wire.length;

      session.carryOn(seconds(50));
      await ride(session, 50, 75);
      const rises = risesAboveConfirmed(trainer.wire.slice(before));
      expect(targetsWritten(trainer, before)[0]).toBe(FLOOR_WATTS);
      expect(trainer.targetPowerOnTheTrainer()).toBeGreaterThan(250);
      expect(Math.max(...rises)).toBeLessThanOrEqual(23);
    });

    it('climbs a small rise too, as it did before', async () => {
      const { trainer, session } = await loop(
        () => expandWorkout(workout([steady(120, 0.24)])),
        MEASURED_TRAINER(),
      );
      session.start(seconds(0));
      await ride(session, 0, 2);
      session.linkLost(seconds(3));
      const before = trainer.wire.length;
      session.carryOn(seconds(50));
      await ride(session, 50, 50 + CARRY_ON_RAMP_SECONDS);
      const written = targetsWritten(trainer, before);
      expect(written).toHaveLength(CARRY_ON_RAMP_SECONDS + 1);
      expect(written.at(-1)).toBe(60);
    });

    it('climbs on from the floor on a trainer that refuses its own minimum', async () => {
      const { trainer, session, refuse } = await refusingLoop();
      session.start(seconds(0));
      await ride(session, 0, 2);
      await trainer.control.stop();
      session.linkLost(seconds(3));
      const before = trainer.wire.length;
      refuse.add(FLOOR_WATTS);

      session.carryOn(seconds(50));
      await ride(session, 50, 51);
      // The floor refused; then a tenth of the 225 W above it, not the target.
      expect(targetsWritten(trainer, before)).toStrictEqual([48]);
      await ride(session, 52, 65);
      expect(trainer.targetPowerOnTheTrainer()).toBe(250);
    });

    // A tenth of the rise is under one increment here, so the first step
    // rounded down would be the refused floor again, every second.
    it.each([
      { grid: 5, to: 60, climb: [30, 35, 40, 45, 50, 55, 60] },
      { grid: 10, to: 115, climb: [35, 45, 55, 65, 75, 85, 95, 105, 115] },
      // And here the second step too, once the first has landed.
      { grid: 10, to: 65, climb: [35, 45, 55, 65] },
    ])(
      'asks a trainer that refuses its own minimum for it once, then climbs to $to W on a $grid W grid',
      async ({ grid, to, climb }) => {
        const { trainer, session, refuse, asked } = await refusingLoop(to, grid);
        session.start(seconds(0));
        await ride(session, 0, 2);
        await trainer.control.stop();
        session.linkLost(seconds(3));
        const before = trainer.wire.length;
        asked.length = 0;
        refuse.add(FLOOR_WATTS);

        session.carryOn(seconds(50));
        // Rounded down, a step can take two ticks to earn its increment.
        await ride(session, 50, 50 + 2 * CARRY_ON_RAMP_SECONDS);
        expect(asked.filter((target) => target === FLOOR_WATTS)).toHaveLength(1);
        expect(targetsWritten(trainer, before)).toStrictEqual(climb);
        expect(trainer.targetPowerOnTheTrainer()).toBe(to);
      },
    );

    it('is over once it has reached its target, on a trainer that refuses its own minimum too', async () => {
      const { trainer, session, refuse } = await refusingLoop(250, 1, [
        steady(20, 1.12),
        {
          kind: 'ramp',
          seconds: seconds(60),
          from: thresholdShare(1.12),
          to: thresholdShare(2.08),
        },
      ]);
      session.start(seconds(0));
      await ride(session, 0, 2);
      await trainer.control.stop();
      session.linkLost(seconds(3));
      refuse.add(FLOOR_WATTS);
      session.carryOn(seconds(50));
      await ride(session, 50, 160);
      expect(trainer.targetPowerOnTheTrainer()).toBe(250);
      const before = trainer.wire.length;

      // 117 s of the first block are left: 30 W more is written at once…
      await ride(session, 161, 180);
      expect(targetsWritten(trainer, before)).toStrictEqual([280]);
      // …and the block that climbs is written as it is planned, 4 W a second.
      const climbing = trainer.wire.length;
      await ride(session, 188, 200);
      const written = targetsWritten(trainer, climbing);
      expect(written).toHaveLength(13);
      expect(written.slice(1).map((target, index) => target - (written[index] ?? 0))).toStrictEqual(
        Array.from({ length: 12 }, () => 4),
      );
    });
  });

  // The ruling of 2026-12-19 is about a free ride with no reconnect behind it.
  describe('a free stretch while a carry-on’s climb is still owed', () => {
    /** From the 25 W floor to 400 W, a tenth of the rise a step. */
    const CLIMB = [25, 63, 100, 138, 175, 213, 250, 288, 325, 363, 400];

    type Reconnected = Awaited<ReturnType<typeof reconnected>>;

    /** Riding the 400 W block, or `blocks`, when the link goes; it is back, and control held. */
    async function reconnected(
      blocks: readonly WorkoutBlock[] = [steady(6, 0.4), steady(300, 1.6)],
      supportsSimulation = true,
    ) {
      const timeouts: (() => void)[] = [];
      const { trainer, session } = await flatLoop(blocks, supportsSimulation, (_after, run) => {
        timeouts.push(run);
        return () => undefined;
      });
      const reconnect = async (now: number): Promise<void> => {
        trainer.control.linkLost();
        session.linkLost(seconds(now));
        trainer.control.linkRestored();
        await trainer.control.requestControl();
        session.carryOn(seconds(now));
      };
      /** ERG off for the tick at `now`, then on again. */
      const freeFor = async (now: number): Promise<void> => {
        expect(session.setErg(false)).toBe(true);
        await ride(session, now, now);
        session.setErg(true);
      };
      const lose = async (): Promise<void> => {
        await flush();
        timeouts.at(-1)?.();
        trainer.release();
        await session.settled();
      };
      session.start(seconds(0));
      await ride(session, 0, 12);
      await reconnect(20);
      return { trainer, session, reconnect, freeFor, lose };
    }

    it.each<{ readonly stretch: string; readonly until: (r: Reconnected) => Promise<void> }>([
      {
        stretch: 'before the first step',
        until: async ({ freeFor }) => {
          await freeFor(20);
        },
      },
      {
        stretch: 'part way up',
        until: async ({ session, trainer, freeFor }) => {
          await ride(session, 20, 22);
          expect(trainer.targetPowerOnTheTrainer()).toBe(100);
          await freeFor(23);
        },
      },
      {
        stretch: 'several seconds long, part way up',
        until: async ({ session, freeFor }) => {
          await ride(session, 20, 22);
          session.setErg(false);
          await ride(session, 23, 39);
          await freeFor(40);
        },
      },
      {
        stretch: 'while the floor is never answered',
        until: async ({ session, trainer, lose }) => {
          trainer.stall();
          session.tick(seconds(20));
          await flush();
          session.setErg(false);
          session.tick(seconds(21));
          await lose();
          await ride(session, 22, 23);
          expect(session.state().flatRoad).toBe(true);
          session.setErg(true);
        },
      },
      {
        stretch: 'with a pause in it',
        until: async ({ session }) => {
          await ride(session, 20, 22);
          session.setErg(false);
          await ride(session, 23, 23);
          session.pause(seconds(24));
          await session.settled();
          session.resume(seconds(30));
          await ride(session, 30, 31);
          expect(session.state().flatRoad).toBe(true);
          session.setErg(true);
        },
      },
      {
        stretch: 'after a pause cut the climb short',
        until: async ({ session, freeFor }) => {
          await ride(session, 20, 22);
          session.pause(seconds(23));
          await session.settled();
          session.resume(seconds(30));
          await freeFor(30);
        },
      },
      {
        stretch: 'with a second lost link in it',
        until: async ({ session, reconnect, freeFor }) => {
          await ride(session, 20, 22);
          session.setErg(false);
          await ride(session, 23, 23);
          await reconnect(24);
          await freeFor(24);
        },
      },
      {
        stretch: 'after control was taken part way up and given back',
        until: async ({ session, trainer, freeFor }) => {
          await ride(session, 20, 22);
          trainer.control.linkLost();
          session.linkLost(seconds(23));
          trainer.control.linkRestored();
          await trainer.control.requestControl();
          session.resume(seconds(30));
          await freeFor(30);
        },
      },
    ])('is followed by the whole climb from the floor: $stretch', async ({ until }) => {
      const looped = await reconnected();
      const { trainer, session } = looped;
      await until(looped);
      const before = trainer.wire.length;

      await ride(session, 50, 65);
      expect(targetsWritten(trainer, before)).toStrictEqual(CLIMB);
      expect(trainer.targetPowerOnTheTrainer()).toBe(400);
    });

    it('is followed by the climb when the link was lost in a free-ride block', async () => {
      const { trainer, session } = await reconnected([
        steady(6, 0.4),
        { kind: 'free-ride', seconds: seconds(30) },
        steady(120, 1.6),
      ]);
      const before = trainer.wire.length;
      await ride(session, 20, 60);
      expect(targetsWritten(trainer, before)).toStrictEqual(CLIMB);
    });

    it('is followed by the climb on a trainer that rides no flat road', async () => {
      const { trainer, session } = await reconnected(
        [steady(6, 0.4), { kind: 'free-ride', seconds: seconds(30) }, steady(120, 1.6)],
        false,
      );
      const before = trainer.wire.length;
      await ride(session, 20, 60);
      expect(targetsWritten(trainer, before)).toStrictEqual(CLIMB);
    });

    it('is not followed by a second climb once the first has reached its target', async () => {
      const { trainer, session, freeFor } = await reconnected();
      await ride(session, 20, 35);
      expect(trainer.targetPowerOnTheTrainer()).toBe(400);
      await freeFor(36);
      const before = trainer.wire.length;
      await ride(session, 37, 40);
      // The first target after a free ride, as ruled.
      expect(targetsWritten(trainer, before)).toStrictEqual([400]);
    });

    it('delays neither a Pause nor a Stop before the climb’s floor is answered', async () => {
      const { trainer, session } = await reconnected();
      const before = trainer.wire.length;
      trainer.stall();
      session.tick(seconds(20));
      await flush();
      expect(targetsWritten(trainer, before)).toStrictEqual([FLOOR_WATTS]);

      session.pause(seconds(21));
      trainer.release();
      await session.settled();
      // The Pause's own floor, behind the one on the wire.
      expect(targetsWritten(trainer, before)).toStrictEqual([FLOOR_WATTS, FLOOR_WATTS]);

      session.resume(seconds(22));
      trainer.stall();
      session.tick(seconds(22));
      await flush();
      const stopping = trainer.wire.length;
      session.stop();
      trainer.release();
      await flush();
      expect(
        trainer.wire
          .slice(stopping)
          .filter((entry) => entry.direction === 'write')
          .map((entry) => entry.bytes),
      ).toStrictEqual([targetWrite(FLOOR_WATTS), [STOP_OR_PAUSE, 0x01]]);
    });
  });

  /**
   * One block at `to` watts, then `next`, on a trainer that refuses the targets
   * in `refuse`.
   */
  async function refusingLoop(to = 250, grid = 1, next: readonly WorkoutBlock[] = []) {
    const trainer = await connectSimulatedTrainer({ spec: MEASURED_TRAINER(grid) });
    await trainer.control.requestControl();
    const refuse = new Set<number>();
    /** Every target the session asked for, the refused ones too. */
    const asked: number[] = [];
    const over = workoutTrainerOver(trainer.control);
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(120, to / THRESHOLD), ...next])),
      thresholdPower: THRESHOLD,
      powerFloor: trainer.powerRange.minimum,
      powerIncrement: trainer.powerRange.increment,
      control: {
        ...over,
        setTargetPower: (target) => {
          asked.push(target);
          return refuse.has(target)
            ? Promise.reject(new SensorError('control-rejected', 'the machine refused op code 0x5'))
            : over.setTargetPower(target);
        },
      },
    });
    return { trainer, session, refuse, asked };
  }

  describe('a step lost late in a ramp', () => {
    /** 100 W to 185 W, 17 W a step: 151 W is confirmed, and 34 W are left. */
    const LAST_STEPS = () => expandWorkout(workout([steady(6, 0.4), steady(60, 0.74)]));

    it('is followed by steps when the trainer never answered it', async () => {
      const { trainer, session, lose } = await timedLoop(LAST_STEPS);
      session.start(seconds(0));
      await ride(session, 0, 8);
      expect(trainer.targetPowerOnTheTrainer()).toBe(151);
      trainer.stall();
      session.tick(seconds(9));
      await lose();
      const before = trainer.wire.length;

      await ride(session, 15, 20);
      expect(targetsWritten(trainer, before)).toStrictEqual([158, 165, 171, 178, 185]);
    });

    it('is followed by steps when control was taken for it', async () => {
      const { trainer, session } = await loop(LAST_STEPS, MEASURED_TRAINER());
      session.start(seconds(0));
      await ride(session, 0, 8);
      trainer.handle().script({ kind: 'control-permission-lost' });
      await ride(session, 9, 9);
      expect(session.state().lastFault).toBeDefined();
      await trainer.control.requestControl();
      const before = trainer.wire.length;

      await ride(session, 10, 15);
      expect(targetsWritten(trainer, before)).toStrictEqual([158, 165, 171, 178, 185]);
    });
  });

  describe('after an ease, a pause or a lost link', () => {
    it('writes the floor again after a pause whose floor was never answered, then climbs from it', async () => {
      const { trainer, session, lose } = await timedLoop(HARD_START);
      session.start(seconds(0));
      await ride(session, 0, 9);
      expect(trainer.targetPowerOnTheTrainer()).toBe(340);
      trainer.stall();
      session.pause(seconds(10));
      await lose();
      expect(trainer.control.targetPower()).toStrictEqual({
        kind: 'unknown',
        attempted: FLOOR_WATTS,
      });
      const before = trainer.wire.length;

      session.resume(seconds(20));
      await ride(session, 20, 26);
      expect(targetsWritten(trainer, before)).toStrictEqual([25, 100, 175, 250, 325, 400]);
    });

    it.each([
      { paused: 'mid-ramp', lastTick: 8, held: 280 },
      { paused: 'at the block’s target', lastTick: 12, held: 400 },
    ])(
      'climbs from the floor after a pause $paused, though the trainer has not answered it at the Resume',
      async ({ lastTick, held }) => {
        const { trainer, session } = await loop(HARD_START, MEASURED_TRAINER());
        session.start(seconds(0));
        await ride(session, 0, lastTick);
        const before = trainer.wire.length;

        // The client still says the target held before the pause.
        trainer.stall();
        session.pause(seconds(20));
        await flush();
        expect(trainer.control.targetPower()).toStrictEqual({ kind: 'confirmed', target: held });
        session.resume(seconds(30));
        for (const second of [30, 31]) {
          session.tick(seconds(second));
          await flush();
        }
        trainer.release();
        await session.settled();
        await ride(session, 32, 40);

        expect(targetsWritten(trainer, before)).toStrictEqual([25, 100, 175, 250, 325, 400]);
        expect(Math.max(...risesAboveConfirmed(trainer.wire.slice(before)))).toBe(75);
      },
    );

    it('asks for the floor again when neither the pause’s nor the step planned from it was answered', async () => {
      const { trainer, session, lose } = await timedLoop(HARD_START);
      session.start(seconds(0));
      await ride(session, 0, 12);
      trainer.stall();
      session.pause(seconds(20));
      await flush();
      session.resume(seconds(30));
      session.tick(seconds(30));
      // The floor is lost, then the step that waited behind it.
      await lose(2);
      expect(trainer.control.targetPower().kind).toBe('unknown');
      const before = trainer.wire.length;

      await ride(session, 40, 48);
      expect(targetsWritten(trainer, before)).toStrictEqual([25, 100, 175, 250, 325, 400]);
    });

    it('climbs from the second pause’s floor when the trainer refused the first’s', async () => {
      const trainer = await connectSimulatedTrainer({ spec: MEASURED_TRAINER() });
      await trainer.control.requestControl();
      const over = workoutTrainerOver(trainer.control);
      let refuseFirst: (() => void) | undefined;
      const session = createWorkoutSession({
        timeline: expandWorkout(workout([steady(120, 1.0)])),
        thresholdPower: THRESHOLD,
        powerFloor: trainer.powerRange.minimum,
        control: {
          ...over,
          // The first floor is on the wire until the test has it refused.
          setTargetPower: (target) =>
            target === FLOOR_WATTS && refuseFirst === undefined
              ? new Promise((_resolve, reject) => {
                  refuseFirst = () => {
                    reject(new SensorError('control-rejected', 'the machine refused op code 0x5'));
                  };
                })
              : over.setTargetPower(target),
        },
      });
      session.start(seconds(0));
      await ride(session, 0, 2);
      const before = trainer.wire.length;
      session.pause(seconds(10));
      session.resume(seconds(20));
      session.tick(seconds(20));
      session.pause(seconds(30));

      // Refused, so the client still says 250 W, and the second pause's floor
      // goes out and is not answered before the Resume.
      trainer.stall();
      refuseFirst?.();
      await flush();
      expect(targetsWritten(trainer, before)).toStrictEqual([FLOOR_WATTS]);
      expect(trainer.control.targetPower()).toStrictEqual({ kind: 'confirmed', target: 250 });
      session.resume(seconds(40));
      session.tick(seconds(40));
      trainer.release();
      await session.settled();
      await ride(session, 41, 46);
      expect(targetsWritten(trainer, before)).toStrictEqual([25, 70, 115, 160, 205, 250]);
    });

    it('climbs from the floor after a stall rescue’s ease the trainer never answered', async () => {
      const { trainer, session, lose } = await timedLoop(HARD_START);
      session.start(seconds(0));
      await ride(session, 0, 12);
      const stopped = (second: number): CadenceReading => ({
        at: seconds(second),
        cadence: revolutionsPerMinute(0),
      });
      const before = trainer.wire.length;
      trainer.stall();
      session.observeCadence(stopped(13));
      session.observeCadence(stopped(14));
      session.tick(seconds(14));
      await lose();
      await ride(session, 15, 60, (second) => ({
        at: seconds(second),
        cadence: revolutionsPerMinute(second < 25 ? 0 : 90),
      }));
      expect(targetsWritten(trainer, before)[0]).toBe(FLOOR_WATTS);
      expect(Math.max(...risesAboveConfirmed(trainer.wire.slice(before)))).toBeLessThanOrEqual(75);
      expect(trainer.targetPowerOnTheTrainer()).toBe(400);
    });

    it('writes the floor first after a lost link, never on from the ramp it cut short', async () => {
      const { trainer, session } = await loop(HARD_START, MEASURED_TRAINER());
      session.start(seconds(0));
      await ride(session, 0, 8);
      expect(trainer.targetPowerOnTheTrainer()).toBe(280);
      // The client can no longer vouch for the 280 W.
      await trainer.control.stop();
      session.linkLost(seconds(9));
      const before = trainer.wire.length;

      session.resume(seconds(30));
      await ride(session, 30, 36);
      expect(targetsWritten(trainer, before)).toStrictEqual([25, 100, 175, 250, 325, 400]);
    });

    it('climbs in a block that is itself a ramp too', async () => {
      const { trainer, session } = await loop(
        () =>
          expandWorkout(
            workout([
              {
                kind: 'ramp',
                seconds: seconds(600),
                from: thresholdShare(1.0),
                to: thresholdShare(1.4),
              },
            ]),
          ),
        MEASURED_TRAINER(),
      );
      session.start(seconds(0));
      await ride(session, 0, 8);
      await trainer.control.stop();
      session.linkLost(seconds(9));
      const before = trainer.wire.length;
      session.resume(seconds(30));
      await ride(session, 30, 40);
      expect(targetsWritten(trainer, before)[0]).toBe(FLOOR_WATTS);
      expect(Math.max(...risesAboveConfirmed(trainer.wire.slice(before)))).toBeLessThanOrEqual(46);
      expect(trainer.targetPowerOnTheTrainer()).toBeGreaterThanOrEqual(250);
    });

    // The owner's ruling of 2026-12-19 stays: these two are written at once.
    it('writes the first target after a free ride at once, though the rider paused before it', async () => {
      const { trainer, session } = await flatLoop([
        steady(6, 0.4),
        { kind: 'free-ride', seconds: seconds(6) },
        steady(30, 1.2),
      ]);
      session.start(seconds(0));
      await ride(session, 0, 5);
      session.pause(seconds(6));
      await session.settled();
      session.resume(seconds(20));
      await ride(session, 20, 25);
      expect(trainer.gradeOnTheTrainer()).toBe(0);
      const before = trainer.wire.length;
      await ride(session, 26, 28);
      expect(targetsWritten(trainer, before)).toStrictEqual([300]);
    });

    it('writes a workout’s first target at once, though the link was lost in the one before it', async () => {
      const { trainer, session } = await loop(HARD_START, MEASURED_TRAINER());
      session.start(seconds(0));
      await ride(session, 0, 8);
      await trainer.control.stop();
      session.linkLost(seconds(9));
      const before = trainer.wire.length;
      session.start(seconds(20), seconds(10));
      await ride(session, 20, 21);
      expect(targetsWritten(trainer, before)).toStrictEqual([400]);
    });

    it('delays neither a Pause nor a Stop on the way back up', async () => {
      const { trainer, session } = await loop(HARD_START, MEASURED_TRAINER());
      session.start(seconds(0));
      await ride(session, 0, 12);
      await trainer.control.stop();
      session.linkLost(seconds(13));
      session.carryOn(seconds(30));
      await ride(session, 30, 33);
      const before = trainer.wire.length;
      session.pause(seconds(34));
      await session.settled();
      expect(targetsWritten(trainer, before)).toStrictEqual([FLOOR_WATTS]);
      session.resume(seconds(40));
      await ride(session, 40, 41);
      const stopping = trainer.wire.length;
      session.stop();
      await flush();
      expect(
        trainer.wire
          .slice(stopping)
          .filter((entry) => entry.direction === 'write')
          .map((entry) => entry.bytes),
      ).toStrictEqual([targetWrite(FLOOR_WATTS), [STOP_OR_PAUSE, 0x01]]);
    });
  });

  it.each([
    // Steps of 18 W on a 5 W grid: rounded to the nearest, 118 W went as 120.
    { to: 190, planned: 18, grid: 5 },
    // The target itself rounds up, from 183 W to 185 W.
    { to: 183, planned: 17, grid: 5 },
    // And 313 W to 325 W, 50 W above the 275 W before it.
    { to: 313, planned: 45, grid: 25 },
    { to: 400, planned: 60, grid: 25 },
  ])(
    'never raises more than the planned $planned W a write on a trainer that holds every $grid W',
    async ({ to, planned, grid }) => {
      const { trainer, session } = await loop(
        () => expandWorkout(workout([steady(6, 0.4), steady(60, to / THRESHOLD)])),
        ftmsTrainer({ id: 'kickr', powerIncrement: watts(grid) }),
      );
      session.start(seconds(0));
      // Uneven ticks too: a quarter of a second, then a long gap.
      await ride(session, 0, 6);
      for (const second of [6.25, 6.5, 12, 12.25]) {
        session.tick(seconds(second));
        await session.settled();
      }
      await ride(session, 13, 30);

      expect(trainer.targetPowerOnTheTrainer()).toBe(Math.round(to / grid) * grid);
      expect(Math.max(...risesAboveConfirmed(trainer.wire))).toBeLessThanOrEqual(planned);
    },
  );
});

// #4580: display only. `ramping` is what keeps the graph from marking the way
// back up; what a Resume writes is pinned by the cases above and below.
describe('a Resume is on its way back to the target from the press — #4580', () => {
  /** Ridden 9 s into a 250 W block, paused, and eased to the 25 W floor. */
  async function pausedInTheBlock(timeline = () => expandWorkout(workout([steady(60, 1.0)]))) {
    const { trainer, session } = await loop(timeline, MEASURED_TRAINER());
    session.start(seconds(0));
    await ride(session, 0, 9);
    session.pause(seconds(10));
    await session.settled();
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
    expect(session.state().ramping).toBe(false);
    return { trainer, session };
  }

  it('says so from the press until the target is answered', async () => {
    const { trainer, session } = await pausedInTheBlock();
    session.resume(seconds(20));
    // Nothing written yet: the floor, and on the way up from it.
    expect(session.state().holding).toBe(FLOOR_WATTS);
    expect(session.state().ramping).toBe(true);
    for (let second = 20; second < 20 + ERG_STEP_RAMP_SECONDS - 1; second += 1) {
      await ride(session, second, second);
      expect(session.state().ramping, `at ${String(second)} s`).toBe(true);
    }
    await ride(session, 20 + ERG_STEP_RAMP_SECONDS - 1, 20 + ERG_STEP_RAMP_SECONDS - 1);
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);
    expect(session.state().ramping).toBe(false);
  });

  it('says so of a rise small enough to be written at once, until it is answered', async () => {
    // 60 W from the 25 W floor: one write, and no ramp.
    const { trainer, session } = await pausedInTheBlock(() =>
      expandWorkout(workout([steady(60, 0.24)])),
    );
    session.resume(seconds(20));
    expect(session.state().ramping).toBe(true);
    await ride(session, 20, 20);
    expect(trainer.targetPowerOnTheTrainer()).toBe(60);
    expect(session.state().ramping).toBe(false);
  });

  it('stops saying so when the trainer refuses, so the graph can say what it holds', async () => {
    const { trainer, session } = await pausedInTheBlock();
    session.resume(seconds(20));
    trainer.handle().script({ kind: 'control-permission-lost' });
    await ride(session, 20, 21);
    expect(session.state().lastFault).toBeDefined();
    expect(session.state().ramping).toBe(false);
  });

  it('stops saying so when the rider resumes into a stall: the floor is where it is meant to be', async () => {
    const { trainer, session } = await pausedInTheBlock();
    const before = trainer.wire.length;
    // Not pedalling, before the press and after it: the stall rescue holds the
    // floor from the first tick, so no target is ever written to end it.
    for (let second = 11; second < 20; second += 1) {
      session.observeCadence({ at: seconds(second), cadence: revolutionsPerMinute(0) });
    }
    session.resume(seconds(20));
    await ride(session, 20, 22, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(0),
    }));
    expect(targetsWritten(trainer, before)).toStrictEqual([]);
    expect(session.state().rescue?.kind).toBe('floor');
    expect(session.state().ramping).toBe(false);
  });

  it('says nothing of a resume pressed while the workout is running', async () => {
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 2);
    session.resume(seconds(3));
    await ride(session, 3, 4);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().ramping).toBe(false);
  });

  it('still says so when Resume is pressed twice before the first tick', async () => {
    const { trainer, session } = await pausedInTheBlock();
    session.resume(seconds(20));
    session.resume(seconds(20));
    expect(session.state().holding).toBe(FLOOR_WATTS);
    expect(session.state().ramping).toBe(true);
    await ride(session, 20, 20 + ERG_STEP_RAMP_SECONDS - 1);
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);
    expect(session.state().ramping).toBe(false);
  });

  it('stops saying so when the link is lost before the first tick', async () => {
    const { session } = await pausedInTheBlock();
    session.resume(seconds(20));
    expect(session.state().ramping).toBe(true);
    session.linkLost(seconds(20));
    expect(session.state().player.status).toBe('paused');
    expect(session.state().ramping).toBe(false);
  });

  it('stops saying so when the workout is stopped, before the first tick or on the way up', async () => {
    const pressed = await pausedInTheBlock();
    pressed.session.resume(seconds(20));
    expect(pressed.session.state().ramping).toBe(true);
    pressed.session.stop();
    expect(pressed.session.state().player.status).toBe('finished');
    expect(pressed.session.state().ramping).toBe(false);

    const climbing = await pausedInTheBlock();
    climbing.session.resume(seconds(20));
    await ride(climbing.session, 20, 21);
    expect(climbing.session.state().ramping).toBe(true);
    climbing.session.stop();
    expect(climbing.session.state().ramping).toBe(false);
    await flush();
    expect(climbing.session.state().ramping).toBe(false);
  });

  it('stops saying so when another workout takes the trainer over', async () => {
    const pressed = await pausedInTheBlock();
    pressed.session.resume(seconds(20));
    expect(pressed.session.state().ramping).toBe(true);
    pressed.session.supersede();
    expect(pressed.session.state().ramping).toBe(false);

    const climbing = await pausedInTheBlock();
    climbing.session.resume(seconds(20));
    await ride(climbing.session, 20, 21);
    expect(climbing.session.state().ramping).toBe(true);
    climbing.session.supersede();
    expect(climbing.session.state().ramping).toBe(false);
    await flush();
    expect(climbing.session.state().ramping).toBe(false);
  });

  it('still says so when a write from before the pause is answered after the Resume', async () => {
    // A machine that answers each target only when told to, so the block's
    // first write is still on the wire through the pause and the Resume. The
    // block asks for the floor, so its target is not climbed to (#4647).
    const wire: { readonly target: number; readonly land: () => void }[] = [];
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(60, 0.2)])),
      thresholdPower: THRESHOLD,
      powerFloor: watts(50),
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: (target) =>
          new Promise<Watts>((resolve) => {
            wire.push({
              target,
              land: () => {
                resolve(target);
              },
            });
          }),
        stop: () => Promise.reject(new Error('nothing here stops the machine')),
        targetPower: () => ({ kind: 'none' }),
        letGo: () => Promise.reject(new Error('nothing here lets the machine go')),
      },
    });
    session.start(seconds(0));
    session.tick(seconds(0));
    session.pause(seconds(1));
    session.resume(seconds(2));
    session.tick(seconds(2));
    await flush();
    expect(wire).toHaveLength(1);
    expect(session.state().ramping).toBe(true);

    // The old write lands, and the Resume's own target goes out after it.
    wire[0]?.land();
    await flush();
    expect(wire).toHaveLength(2);
    expect(session.state().writing).toBe(true);
    expect(session.state().ramping).toBe(true);

    // Its own answer is the one that ends it.
    wire[1]?.land();
    await flush();
    expect(wire.map(({ target }) => target)).toStrictEqual([50, 50]);
    expect(session.state().writing).toBe(false);
    expect(session.state().ramping).toBe(false);
  });

  it('stops saying so in a stretch ridden free at the floor', async () => {
    // 160 % for 15 s is short and hard, so it is ridden free — at the floor on
    // this machine, which cannot ride a flat road.
    const { trainer, session } = await pausedInTheBlock(() =>
      expandWorkout(workout([steady(10, 1.0), steady(15, 1.6), steady(60, 1.0)])),
    );
    session.resume(seconds(20));
    await ride(session, 20, 24);
    expect(session.state().player.segment?.from).toBe(1.6);
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
    expect(session.state().ramping).toBe(false);

    // And on one that can, where the stretch is a flat road and not the floor.
    const flat = await flatLoop([steady(10, 1.0), steady(15, 1.6), steady(60, 1.0)]);
    flat.session.start(seconds(0));
    await ride(flat.session, 0, 9);
    flat.session.pause(seconds(10));
    flat.session.resume(seconds(20));
    await ride(flat.session, 20, 24);
    expect(flat.session.state().flatRoad).toBe(true);
    expect(flat.session.state().ramping).toBe(false);
  });
});

describe('the trainer is eased whenever the rider is not riding to a target — #441', () => {
  // ⚠️ This block was "the trainer is let go", and every case asserted a Stop
  // and a machine that dropped its target on one. On the trainer #372 was
  // measured on, a Stop left the ERG target applied — so a pause, a free ride
  // and a stalled rider all went on being held at the last interval. The double
  // here keeps its target through a Stop, as that machine does, and has a floor
  // above zero so the ease is a number with a source.

  it('eases the trainer to its OWN floor when the workout is paused, with a 0x05 and no Stop', async () => {
    const { trainer, session } = await loop(TWO_INTERVALS, MEASURED_TRAINER());
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    const before = trainer.wire.length;

    session.pause(seconds(3));
    await session.settled();

    const sent = trainer.wire.slice(before).filter((entry) => entry.direction === 'write');
    expect(trainer.powerRange.minimum).toBe(FLOOR_WATTS);
    expect(sent.map((entry) => [...entry.bytes])).toStrictEqual([targetWrite(FLOOR_WATTS)]);
    // Read from the device: the machine that ignored a Stop is holding the floor.
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
  });

  it('keeps control through a pause and resumes to the target', async () => {
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(600, 0.6)])),
      MEASURED_TRAINER(),
    );
    session.start(seconds(0));
    await ride(session, 0, 2);

    session.pause(seconds(3));
    await session.settled();
    // PR #444's review: validation 0002 S4 is "the floor while paused, the
    // target on Resume", and this case asserted only the second half. Both are
    // read off the machine, and what went over the wire on Resume is a 0x05.
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
    const beforeResume = trainer.wire.length;
    session.resume(seconds(10));
    await ride(session, 10, 10 + ERG_STEP_RAMP_SECONDS - 1);

    const onResume = trainer.wire
      .slice(beforeResume)
      .filter((entry) => entry.direction === 'write')
      .map((entry) => [...entry.bytes]);
    // #4425: the floor to 150 W is a large rise, so Resume ramps to it from
    // the floor the trainer confirmed, in 0x05s, ending at the target.
    expect(onResume).toStrictEqual([50, 75, 100, 125, 150].map(targetWrite));
    expect(onResume.some((write) => write[0] === STOP_OR_PAUSE)).toBe(false);
    expect(trainer.control.hasControl()).toBe(true);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();
    expect(trainer.wire.some((entry) => entry.bytes[0] === RESET)).toBe(false);
  });

  it('stops again at the end of a workout that passed through a free ride', async () => {
    // ⚠️ The release bookkeeping has to be reset by a *write*, not only by the
    // first one. Without that, a free-ride block marks the trainer released and
    // the ERG block after it sets a target the finish then declines to let go.
    const { trainer, session } = await loop(() =>
      expandWorkout(workout([{ kind: 'free-ride', seconds: seconds(3) }, steady(3, 0.6)])),
    );
    session.start(seconds(0));
    await ride(session, 0, 7);
    await flush();

    expect(session.state().player.status).toBe('finished');
    const writes = trainer.wire.filter((entry) => entry.direction === 'write');
    expect(writes.at(-1)?.bytes).toStrictEqual([STOP_OR_PAUSE, 0x01]);
  });

  it('says so when the machine refuses the ease, and tries again on the next tick', async () => {
    // "A refusal is reported rather than assumed" (#441's third criterion).
    const { trainer } = await loop();
    const asked: number[] = [];
    let refuse = true;
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([{ kind: 'free-ride', seconds: seconds(10) }])),
      thresholdPower: THRESHOLD,
      powerFloor: watts(FLOOR_WATTS),
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: (target) => {
          asked.push(target);
          return refuse
            ? Promise.reject(new SensorError('control-rejected', 'the machine refused op code 0x5'))
            : Promise.resolve(target);
        },
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: (stepDownTo) => workoutTrainerOver(trainer.control).letGo(stepDownTo),
      },
    });
    session.start(seconds(0));
    await ride(session, 0, 1);
    expect(session.state().lastFault).toContain('refused');
    refuse = false;
    await ride(session, 2, 4);

    // Refused twice while `refuse` held (ticks 0 and 1), then written once and
    // not again: the guard is re-armed only by a refusal.
    expect(asked).toStrictEqual([FLOOR_WATTS, FLOOR_WATTS, FLOOR_WATTS]);
  });
});

describe('ending the workout releases the trainer — #372', () => {
  it('releases at the end of a workout whose LAST block is a free ride', async () => {
    // ⚠️ The case the `released` guard used to swallow: the free ride eased
    // the trainer and marked it released, and the finish then declined to call
    // `letGo` at all — so a refusal of it could never be reported. #442 found
    // it and it survives the re-scope. Counted on the session's own trainer
    // rather than the wire, because it is the CALL that was missing.
    const { trainer } = await loop();
    const released: string[] = [];
    const session = createWorkoutSession({
      timeline: expandWorkout(
        workout([steady(3, 0.6), { kind: 'free-ride', seconds: seconds(3) }]),
      ),
      thresholdPower: THRESHOLD,
      powerFloor: trainer.powerRange.minimum,
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: (target) => trainer.control.setTargetPower(target),
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: (stepDownTo) => {
          released.push('letGo');
          return workoutTrainerOver(trainer.control).letGo(stepDownTo);
        },
      },
    });
    session.start(seconds(0));
    await ride(session, 0, 7);
    await flush();

    expect(session.state().player.status).toBe('finished');
    expect(released).toStrictEqual(['letGo']);
  });

  it('releases with a Stop when the rider ends it early, and writes nothing after', async () => {
    const { trainer, session } = await loop(TWO_INTERVALS, RETAINS_THROUGH_STOP());
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    const before = trainer.wire.length;

    session.stop();
    await session.settled();
    await flush();
    session.tick(seconds(5));
    await session.settled();

    const after = trainer.wire.slice(before).filter((entry) => entry.direction === 'write');
    // #2348: the step-down to the floor first, then the Stop, and nothing after.
    expect(after.map((entry) => [...entry.bytes])).toStrictEqual([
      targetWrite(trainer.powerRange.minimum),
      [STOP_OR_PAUSE, 0x01],
    ]);
  });

  it('releases once however many times it is ended', async () => {
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 12);
    session.stop();
    session.stop();
    await session.settled();
    await flush();
    const writes = trainer.wire.filter((entry) => entry.direction === 'write');
    const lastTarget = writes.findLastIndex((entry) => entry.bytes[0] === SET_TARGET_POWER);
    expect(writes.slice(lastTarget + 1).map((entry) => [...entry.bytes])).toStrictEqual([
      [STOP_OR_PAUSE, 0x01],
    ]);
  });

  it('hands over to a replacement with a bare Stop, not the release, so control survives', async () => {
    // `supersede` is how the ride screen swaps one workout for another.
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 2);
    const before = trainer.wire.length;

    session.supersede();
    await session.settled();
    await flush();

    const after = trainer.wire.slice(before).filter((entry) => entry.direction === 'write');
    expect(after.map((entry) => [...entry.bytes])).toStrictEqual([[STOP_OR_PAUSE, 0x01]]);
    expect(trainer.control.hasControl()).toBe(true);
  });

  it('tells the rider when the trainer refused the release', async () => {
    const { trainer } = await loop();
    const session = createWorkoutSession({
      timeline: TWO_INTERVALS(),
      thresholdPower: THRESHOLD,
      powerFloor: trainer.powerRange.minimum,
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: (target) => trainer.control.setTargetPower(target),
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: () =>
          Promise.resolve({
            stop: {
              kind: 'incomplete' as const,
              refusal: new SensorError('control-rejected', 'the machine refused op code 0x8'),
            },
            steppedDown: undefined,
          }),
      },
    });
    session.start(seconds(0));
    await ride(session, 0, 2);

    session.stop();
    await flush();

    expect(session.state().lastFault).toBe(RELEASE_INCOMPLETE);
  });
});

describe('the cadence history is bounded', () => {
  it('keeps only the readings inside the retention window', async () => {
    const { session } = await loop(() => expandWorkout(workout([steady(300, 0.6)])));
    session.start(seconds(0));
    for (let second = 0; second <= 120; second += 1) {
      session.observeCadence({ at: seconds(second), cadence: revolutionsPerMinute(90) });
      session.tick(seconds(second));
      await session.settled();
    }
    // Two minutes of 1 Hz readings, and the session is holding thirty-one of
    // them — the retention window inclusive of both ends — not a hundred and
    // twenty-one. An hour-long workout would otherwise scan 3 600 readings
    // every tick to look at the last eight.
    expect(session.state().cadenceRetained).toBe(CADENCE_HISTORY_SECONDS + 1);
  });
});

describe('with no cadence heard, power guards the spiral against a real control point — #3620', () => {
  const ONE_BLOCK = () => expandWorkout(workout([steady(120, 1.0)]));

  /**
   * Ride second by second, observing `powerAt(second)` — `undefined` is a
   * second the trainer sent nothing. No pause ever comes: this is the rider
   * who switched auto-pause off, or a ride with another movement signal.
   */
  async function rideOnPower(
    session: WorkoutSession,
    from: number,
    to: number,
    powerAt: (second: number) => number | undefined,
  ): Promise<void> {
    for (let second = from; second <= to; second += 1) {
      const power = powerAt(second);
      if (power !== undefined) {
        session.observePower({ at: seconds(second), power: watts(power) });
      }
      session.tick(seconds(second));
      await session.settled();
    }
    await flush();
  }

  it('a rider found stalled while the target waits for its turn gets the ease, and never the target', async () => {
    const trainer = await connectSimulatedTrainer({ spec: MEASURED_TRAINER() });
    await trainer.control.requestControl();
    const turns: Array<() => void> = [];
    let held = true;
    const session = createWorkoutSession({
      timeline: ONE_BLOCK(),
      thresholdPower: THRESHOLD,
      control: {
        ...workoutTrainerOver(trainer.control),
        turn: () => (held ? new Promise<void>((come) => void turns.push(come)) : undefined),
      },
      powerFloor: trainer.powerRange.minimum,
      powerIncrement: trainer.powerRange.increment,
    });
    session.start(seconds(0));
    for (let second = 0; second <= 12; second += 1) {
      session.observePower({ at: seconds(second), power: watts(30) });
      session.tick(seconds(second));
      await flush();
    }
    expect(session.state().rescue?.reason).toBe(LOW_POWER_REASON);
    held = false;
    for (const come of turns.splice(0)) come();
    await flush();

    expect(targetsWritten(trainer)).toStrictEqual([Math.round(250 * RELIEF_SHARE)]);
  });

  it('eases the target on the machine when power falls away under it', async () => {
    const { trainer, session } = await loop(ONE_BLOCK, MEASURED_TRAINER());
    session.start(seconds(0));
    await rideOnPower(session, 0, 30, (second) => (second <= 10 ? 250 : 100));
    expect(targetsWritten(trainer)).toStrictEqual([250, Math.round(250 * RELIEF_SHARE)]);
    expect(session.state().rescue).toMatchObject({ kind: 'relief', reason: LOW_POWER_REASON });
  });

  it('eases to the floor, and says why, when the trainer goes quiet past the stale limit', async () => {
    const { trainer, session } = await loop(ONE_BLOCK, MEASURED_TRAINER());
    session.start(seconds(0));
    await rideOnPower(session, 0, 10, () => 250);
    expect(targetsWritten(trainer)).toStrictEqual([250]);
    // The trainer stops sending; the link stays up and no pause comes.
    await rideOnPower(session, 11, 10 + METRIC_STALE_AFTER_SECONDS, () => undefined);
    expect(targetsWritten(trainer)).toStrictEqual([250]);
    await rideOnPower(session, 11 + METRIC_STALE_AFTER_SECONDS, 40, () => undefined);
    // One write, to the machine's own floor, and nothing after it.
    expect(targetsWritten(trainer)).toStrictEqual([250, FLOOR_WATTS]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
    expect(session.state().rescue).toEqual({ kind: 'floor', reason: TRAINER_SILENT_REASON });
  });

  it('takes its stale limit from the ride', async () => {
    const trainer = await connectSimulatedTrainer({ spec: MEASURED_TRAINER() });
    await trainer.control.requestControl();
    const session = createWorkoutSession({
      timeline: ONE_BLOCK(),
      thresholdPower: THRESHOLD,
      control: workoutTrainerOver(trainer.control),
      powerFloor: trainer.powerRange.minimum,
      staleAfterSeconds: 10,
    });
    session.start(seconds(0));
    await rideOnPower(session, 0, 20, (second) => (second <= 10 ? 250 : undefined));
    expect(targetsWritten(trainer)).toStrictEqual([250]);
    await rideOnPower(session, 21, 21, () => undefined);
    expect(targetsWritten(trainer)).toStrictEqual([250, FLOOR_WATTS]);
  });

  it('judges nothing when no power has been heard at all', async () => {
    const { trainer, session } = await loop(ONE_BLOCK, MEASURED_TRAINER());
    session.start(seconds(0));
    await rideOnPower(session, 0, 60, () => undefined);
    expect(targetsWritten(trainer)).toStrictEqual([250]);
    expect(session.state().rescue).toBeUndefined();
  });

  it('changes nothing while cadence is heard', async () => {
    const { trainer, session } = await loop(ONE_BLOCK, MEASURED_TRAINER());
    session.start(seconds(0));
    for (let second = 0; second <= 40; second += 1) {
      session.observeCadence({ at: seconds(second), cadence: revolutionsPerMinute(90) });
      if (second <= 10) {
        session.observePower({ at: seconds(second), power: watts(second <= 5 ? 250 : 0) });
      }
      session.tick(seconds(second));
      await session.settled();
    }
    expect(targetsWritten(trainer)).toStrictEqual([250]);
    expect(session.state().rescue).toBeUndefined();
  });
});

describe('the ERG spiral is broken against a real control point', () => {
  it('eases the target on the machine when cadence collapses', async () => {
    const { trainer, session } = await loop(() => expandWorkout(workout([steady(30, 1.0)])));
    session.start(seconds(0));

    // A rider settling in, then losing the fight. The readings are the shape
    // #44's rider produces when a target is beyond them.
    const collapse = new Map<number, number>([
      [0, 92],
      [1, 90],
      [2, 88],
      [3, 80],
      [4, 72],
      [5, 64],
      [6, 56],
      [7, 50],
      [8, 46],
    ]);
    await ride(session, 0, 8, (second) => {
      const rpm = collapse.get(second);
      return rpm === undefined
        ? undefined
        : { at: seconds(second), cadence: revolutionsPerMinute(rpm) };
    });

    const held = trainer.targetPowerOnTheTrainer();
    expect(held).toBeDefined();
    // Two thirds of 250 W, quantised by the machine.
    expect(held).toBeLessThan(250);
    expect(held).toBeGreaterThan(150);
  });

  it('rescues a STALLED rider with a lower 0x05 target, and sends no Stop — #441', async () => {
    // ⚠️ The safety case. A rider ground to a halt in ERG used to be "released"
    // with a Stop, and on the trainer #372 was measured on a Stop left the
    // target applied — the rescue rescued nobody. What that trainer obeys is a
    // new target, so the rescue is the machine's own floor.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(60, 1.0)])),
      MEASURED_TRAINER(),
    );
    session.start(seconds(0));
    const stalling = new Map<number, number>([
      [0, 80],
      [1, 78],
      [2, 60],
      [3, 40],
      [4, 20],
      [5, 8],
      [6, 5],
      [7, 4],
    ]);
    await ride(session, 0, 7, (second) => {
      const rpm = stalling.get(second);
      return rpm === undefined
        ? undefined
        : { at: seconds(second), cadence: revolutionsPerMinute(rpm) };
    });
    await flush();

    const writes = trainer.wire.filter((entry) => entry.direction === 'write');
    expect(writes.at(-1)?.bytes).toStrictEqual(targetWrite(FLOOR_WATTS));
    expect(writes.some((entry) => entry.bytes[0] === STOP_OR_PAUSE)).toBe(false);
    // The number on the machine went DOWN — the only thing this suite can say.
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
  });

  it('holds a stalled rider at the floor while their cadence sensor is silent, and steps up only on heard cadence — PR #582', async () => {
    // The review's finding: silence after a stall used to step the rescue UP,
    // from the floor to relief, and hold it there for as long as it lasted.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(300, 1.0)])),
      MEASURED_TRAINER(),
    );
    session.start(seconds(0));
    const stalling = new Map<number, number>([
      [0, 80],
      [1, 78],
      [2, 60],
      [3, 40],
      [4, 20],
      [5, 8],
      [6, 5],
      [7, 4],
    ]);
    // The stall, then sixty seconds of nothing at all from the sensor.
    await ride(session, 0, 70, (second) => {
      const rpm = stalling.get(second);
      return rpm === undefined
        ? undefined
        : { at: seconds(second), cadence: revolutionsPerMinute(rpm) };
    });
    await flush();
    const targets = () =>
      trainer.wire
        .filter((entry) => entry.direction === 'write' && entry.bytes[0] === SET_TARGET_POWER)
        .map((entry) => entry.bytes[1]! | (entry.bytes[2]! << 8));
    const full = targets()[0]!;
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
    // Nothing written after the floor: no step up on silence.
    expect(targets().at(-1)).toBe(FLOOR_WATTS);
    const afterSilence = targets().length;

    // The rider pedals again, and the sensor hears it.
    await ride(session, 71, 100, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(88),
    }));
    await flush();
    const recovery = targets().slice(afterSilence);
    expect(recovery.at(-1)).toBe(full);
    expect(recovery[0]).toBeGreaterThan(FLOOR_WATTS);
    expect(recovery[0]).toBeLessThan(full);
  });

  it('raises a relief target that would fall under the floor to the floor, rather than having it refused', async () => {
    // 20 % of 250 W is 50 W; two thirds of that is 33 W, below this machine's
    // 40 W minimum. Written as asked it would be refused out of range — an ease
    // the machine rejects is no ease.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(60, 0.2)])),
      ftmsTrainer({ id: 'kickr', retainsTargetsThroughStop: true, minTargetPower: watts(40) }),
    );
    session.start(seconds(0));
    await ride(session, 0, 8, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(Math.max(20, 80 - second * 8)),
    }));

    expect(trainer.targetPowerOnTheTrainer()).toBe(40);
    expect(session.state().lastFault).toBeUndefined();
  });

  it('holds the full target for a rider grinding at 60 rpm on purpose', async () => {
    const { trainer, session } = await loop(() => expandWorkout(workout([steady(30, 1.0)])));
    session.start(seconds(0));
    await ride(session, 0, 8, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(62 - second * 0.2),
    }));
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);
  });
});

describe('a workout target under the trainer’s minimum is written as that minimum — #1297', () => {
  /**
   * A machine whose Supported Power Range starts at 100 W. 30 % of the 250 W
   * threshold is 75 W, which this machine refuses as out of range: it does not
   * clamp, and it keeps the target it had.
   */
  const MINIMUM = 100;
  const HIGH_MINIMUM = () =>
    ftmsTrainer({ id: 'kickr', retainsTargetsThroughStop: true, minTargetPower: watts(MINIMUM) });

  const targetWrites = (trainer: {
    readonly wire: readonly { readonly direction: string; readonly bytes: readonly number[] }[];
  }) =>
    trainer.wire
      .filter((entry) => entry.direction === 'write' && entry.bytes[0] === SET_TARGET_POWER)
      .map((entry) => [...entry.bytes]);

  it('replaces a harder block’s target with the minimum, rather than leaving the harder one applied', async () => {
    // ⚠️ The defect in its dangerous form: the easy block after a hard one. The
    // 75 W write was refused and the trainer went on holding 250 W.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(6, 1.0), steady(6, 0.3)])),
      HIGH_MINIMUM(),
    );
    expect(trainer.powerRange.minimum).toBe(MINIMUM);
    session.start(seconds(0));
    await ride(session, 0, 3);
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);

    await ride(session, 4, 8);

    // Read from the machine's own state and from the wire, not from the session.
    expect(trainer.targetPowerOnTheTrainer()).toBe(MINIMUM);
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(250), targetWrite(MINIMUM)]);
    expect(session.state().lastFault).toBeUndefined();
  });

  it('reports the minimum as what the trainer holds, and the target as answered', async () => {
    // `holding` is what the ride screen's "Holding … W." line reads.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(30, 0.3)])),
      HIGH_MINIMUM(),
    );
    session.start(seconds(0));
    await ride(session, 0, 2);

    expect(trainer.targetPowerOnTheTrainer()).toBe(MINIMUM);
    expect(session.state().holding).toBe(MINIMUM);
    expect(session.state().player.pending).toBeUndefined();
    expect(session.state().lastFault).toBeUndefined();
  });

  it('writes the raised target once for the block, not on every tick', async () => {
    // The player asked for 75 W and was told 100 W. It must not read that as a
    // target still to be written (#542).
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(30, 0.3)])),
      HIGH_MINIMUM(),
    );
    session.start(seconds(0));
    await ride(session, 0, 20);

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(MINIMUM)]);
  });

  it('writes a ramp that stays under the minimum once, not once per new asked wattage', async () => {
    // Review of #1301: the player asks for a new wattage every tick of a ramp
    // (75 W rising to 100 W here), and every one clamps to the same minimum.
    const { trainer, session } = await loop(
      () =>
        expandWorkout(
          workout([
            {
              kind: 'ramp',
              seconds: seconds(30),
              from: thresholdShare(0.2),
              to: thresholdShare(0.4),
            },
          ]),
        ),
      HIGH_MINIMUM(),
    );
    session.start(seconds(0));
    await ride(session, 0, 20);

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(MINIMUM)]);
  });

  it('follows a ramp out from under the minimum: the asks the clamp swallowed do not leave the player waiting — #1305', async () => {
    // 50 W rising to 200 W over 30 s. Every ask up to 100 W clamps to the one
    // 100 W already written, so nothing is offered for it; the player must
    // still be told its ask is answered, or it waits for an answer for ever.
    const { trainer, session } = await loop(
      () =>
        expandWorkout(
          workout([
            {
              kind: 'ramp',
              seconds: seconds(30),
              from: thresholdShare(0.2),
              to: thresholdShare(0.8),
            },
          ]),
        ),
      HIGH_MINIMUM(),
    );
    session.start(seconds(0));
    await ride(session, 0, 8);
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(MINIMUM)]);
    expect(session.state().player.pending).toBeUndefined();

    await ride(session, 9, 25);

    // Read from the machine: it has left the minimum and is on the ramp.
    expect(trainer.targetPowerOnTheTrainer()).toBeGreaterThan(150);
    expect(session.state().holding).toBe(trainer.targetPowerOnTheTrainer());
  });

  it('writes the minimum again after a refused write, and after a resume', async () => {
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(30, 0.3)])),
      HIGH_MINIMUM(),
    );
    session.start(seconds(0));
    await ride(session, 0, 3);
    session.pause(seconds(4));
    await session.settled();
    session.resume(seconds(5));
    await ride(session, 5, 8);

    // minimum, the pause's ease (same number), then the resumed target.
    expect(targetWrites(trainer)).toStrictEqual([
      targetWrite(MINIMUM),
      targetWrite(MINIMUM),
      targetWrite(MINIMUM),
    ]);
  });

  it('stops saying the target is raised once the block it was raised for is over — #1305', async () => {
    // `raisedFrom` is what the screen's "This block asks for … W" reads. A
    // free ride, a lost link and the end of the workout each leave the
    // trainer on the minimum that was written for the raised block, so the
    // number still matches and only the session can say the block is over.
    const raisedThen = (after: readonly WorkoutBlock[]) =>
      loop(() => expandWorkout(workout([steady(3, 0.3), ...after])), HIGH_MINIMUM());

    const eased = await raisedThen([{ kind: 'free-ride', seconds: seconds(5) }]);
    eased.session.start(seconds(0));
    await ride(eased.session, 0, 2);
    expect(eased.session.state().raisedFrom).toBe(75);
    await ride(eased.session, 3, 5);
    expect(eased.session.state().holding).toBe(MINIMUM);
    expect(eased.session.state().raisedFrom).toBeUndefined();

    const dropped = await raisedThen([steady(5, 0.3)]);
    dropped.session.start(seconds(0));
    await ride(dropped.session, 0, 2);
    expect(dropped.session.state().raisedFrom).toBe(75);
    dropped.session.linkLost(seconds(3));
    expect(dropped.session.state().holding).toBe(MINIMUM);
    expect(dropped.session.state().raisedFrom).toBeUndefined();

    const ended = await raisedThen([]);
    ended.session.start(seconds(0));
    await ride(ended.session, 0, 2);
    expect(ended.session.state().raisedFrom).toBe(75);
    await ride(ended.session, 3, 5);
    await flush();
    expect(ended.session.state().player.status).toBe('finished');
    expect(ended.session.state().holding).toBe(MINIMUM);
    expect(ended.session.state().raisedFrom).toBeUndefined();
  });

  it('does not say the target is raised until the raise has landed: a machine that keeps refusing it — #1305', async () => {
    // 250 W acknowledged, then the 75 W block's raise to 100 W is refused by
    // the machine with control kept. The trainer holds 250 W, and the screen
    // must not read "Holding 250 W. This block asks for 75 W, …".
    const trainer = await connectSimulatedTrainer({ spec: HIGH_MINIMUM() });
    await trainer.control.requestControl();
    let refuse = false;
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(3, 1.0), steady(30, 0.3)])),
      thresholdPower: THRESHOLD,
      powerFloor: trainer.powerRange.minimum,
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: (target) =>
          refuse
            ? Promise.reject(new SensorError('control-rejected', 'the machine refused op code 0x5'))
            : trainer.control.setTargetPower(target),
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: (stepDownTo) => workoutTrainerOver(trainer.control).letGo(stepDownTo),
      },
    });
    session.start(seconds(0));
    await ride(session, 0, 2);
    refuse = true;
    await ride(session, 3, 6);

    expect(trainer.targetPowerOnTheTrainer()).toBe(250);
    expect(session.state().holding).toBe(250);
    expect(session.state().raisedFrom).toBeUndefined();

    refuse = false;
    await ride(session, 7, 8);

    expect(trainer.targetPowerOnTheTrainer()).toBe(MINIMUM);
    expect(session.state().holding).toBe(MINIMUM);
    expect(session.state().raisedFrom).toBe(75);
  });

  it('writes a target above the minimum as the workout’s own number', async () => {
    // 50 % of 250 W is 125 W, inside this machine’s range: not raised, not lowered.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(30, 0.5)])),
      HIGH_MINIMUM(),
    );
    session.start(seconds(0));
    await ride(session, 0, 2);

    expect(trainer.targetPowerOnTheTrainer()).toBe(125);
    expect(session.state().holding).toBe(125);
  });
});

describe('a raise of more than 50 W to the trainer’s minimum is refused only when it could raise what the trainer holds — #1305', () => {
  /** A machine whose reported minimum is `minimum` W. Read back, never trusted from here. */
  const machine = (minimum: number) =>
    ftmsTrainer({ id: 'kickr', retainsTargetsThroughStop: true, minTargetPower: watts(minimum) });

  const targetWrites = (trainer: {
    readonly wire: readonly { readonly direction: string; readonly bytes: readonly number[] }[];
  }) =>
    trainer.wire
      .filter((entry) => entry.direction === 'write' && entry.bytes[0] === SET_TARGET_POWER)
      .map((entry) => [...entry.bytes]);

  /** 250 W, then a block asking for 75 W (30 % of the 250 W threshold). */
  const HARD_THEN_EASY = () => expandWorkout(workout([steady(6, 1.0), steady(6, 0.3)]));
  /** One block asking for 75 W. */
  const EASY = () => expandWorkout(workout([steady(30, 0.3)]));

  const REFUSED_AT_150 =
    "This trainer's lowest target is 150 W, more than 50 W above what this block asks for, so no target was sent for it.";
  /** #1305's second pass: a stall relief that lowers nothing, as the rider is told it. */
  const RELIEF_AT_150 =
    'The trainer is holding its lowest target, 150 W, so it cannot be eased any further.';

  it('is 50 W, one named constant', () => {
    expect(LARGEST_RAISE_WATTS).toBe(50);
  });

  // --- Written: the minimum is at or below a target the trainer may hold. ---

  it('after a harder block: writes the minimum whatever the gap, so the trainer is not left on the harder one', async () => {
    // 75 W asked, 150 W minimum, the trainer holding 250 W: 150 W only eases.
    // The first pass refused this and left 250 W on through the recovery.
    const { trainer, session } = await loop(HARD_THEN_EASY, machine(150));
    expect(trainer.powerRange.minimum).toBe(150);
    session.start(seconds(0));
    await ride(session, 0, 3);
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);

    await ride(session, 4, 9);

    // The wire and the machine, not the session.
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(250), targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    const state = session.state();
    expect(state.lastFault).toBeUndefined();
    expect(state.holding).toBe(150);
    expect(state.raisedFrom).toBe(75);
    expect(state.player.pending).toBeUndefined();
  });

  it('after an easier block that was itself raised to the minimum: stays on the minimum, written once', async () => {
    // 110 W is raised by 40 W to the 150 W minimum; the 75 W block after it
    // is 75 W under. The trainer holds 150 W, so 150 W is no raise at all.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(4, 0.44), steady(6, 0.3)])),
      machine(150),
    );
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(session.state().raisedFrom).toBe(110);

    await ride(session, 3, 7);

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();
    expect(session.state().raisedFrom).toBe(75);
    expect(session.state().player.pending).toBeUndefined();
  });

  it('first block, after a target set by hand before the workout: the minimum is written, because the control client knows of that target', async () => {
    // The session has had nothing acknowledged itself. What it knows of the
    // hand-set 200 W is what the control client says: `confirmed`.
    const trainer = await connectSimulatedTrainer({ spec: machine(150) });
    await trainer.control.requestControl();
    await trainer.control.setTargetPower(watts(200));
    expect(trainer.targetPowerOnTheTrainer()).toBe(200);
    const session = createWorkoutSession({
      timeline: EASY(),
      thresholdPower: THRESHOLD,
      control: workoutTrainerOver(trainer.control),
      powerFloor: trainer.powerRange.minimum,
    });
    session.start(seconds(0));
    await ride(session, 0, 2);

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(200), targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();
    expect(session.state().raisedFrom).toBe(75);
  });

  it('after a lost link: writes the minimum, though the client can no longer vouch for the 250 W', async () => {
    // ⚠️ The simulator keeps its target through the drop, which is this
    // file's standing assumption about a trainer and not a measurement of one.
    const { trainer, session } = await loop(HARD_THEN_EASY, machine(150));
    session.start(seconds(0));
    await ride(session, 0, 3);

    // The transport tells the client, and the controller tells the session.
    // At 6 s, so the first target asked for afterwards is the 75 W block's.
    trainer.control.linkLost();
    session.linkLost(seconds(6));
    expect(trainer.control.targetPower()).toStrictEqual({ kind: 'unknown', attempted: 250 });
    trainer.control.linkRestored();
    await trainer.control.requestControl();
    session.resume(seconds(6));
    await ride(session, 6, 8);

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(250), targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();
  });

  it('after the machine took control away and a write was refused: writes the minimum once control is back', async () => {
    // A `0xFF` leaves the client knowing of NO target (`none`). The 250 W this
    // session had acknowledged stands in, so the 75 W block is not refused
    // and left at 250 W.
    const { trainer, session } = await loop(HARD_THEN_EASY, machine(150));
    session.start(seconds(0));
    await ride(session, 0, 3);

    trainer.handle().script({ kind: 'control-permission-lost' });
    await ride(session, 4, 7);
    expect(trainer.control.targetPower()).toStrictEqual({ kind: 'none' });
    // The write was attempted and refused: a fault of the machine's, not the
    // refusal sentence, and the trainer still on 250 W.
    expect(session.state().lastFault).toBe(
      'The trainer refused that target. The next one will be sent again.',
    );
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);

    await trainer.control.requestControl();
    await ride(session, 8, 9);

    expect(targetWrites(trainer).at(-1)).toStrictEqual(targetWrite(150));
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();
  });

  it('a ramp falling through the minimum: follows it down to the minimum and stays there, written once', async () => {
    // 250 W falling to 50 W over 40 s, minimum 150 W. Under 100 W the gap is
    // more than 50 W, and the trainer already holds 150 W: nothing to refuse.
    const { trainer, session } = await loop(
      () =>
        expandWorkout(
          workout([
            {
              kind: 'ramp',
              seconds: seconds(40),
              from: thresholdShare(1.0),
              to: thresholdShare(0.2),
            },
          ]),
        ),
      machine(150),
    );
    session.start(seconds(0));
    await ride(session, 0, 38);

    const writes = targetWrites(trainer);
    expect(writes.at(0)).toStrictEqual(targetWrite(250));
    expect(writes.at(-1)).toStrictEqual(targetWrite(150));
    expect(writes.filter((bytes) => bytes[1] === 150 && bytes[2] === 0)).toHaveLength(1);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();
    expect(session.state().raisedFrom).toBeLessThan(100);
    expect(session.state().player.pending).toBeUndefined();
  });

  it('a ramp starting under the minimum after a harder block: the minimum at once, then the ramp’s own numbers', async () => {
    const { trainer, session } = await loop(
      () =>
        expandWorkout(
          workout([
            steady(4, 1.0),
            {
              kind: 'ramp',
              seconds: seconds(40),
              from: thresholdShare(0.2),
              to: thresholdShare(1.0),
            },
          ]),
        ),
      machine(150),
    );
    session.start(seconds(0));
    await ride(session, 0, 6);

    // 50 W asked, 100 W under the minimum, and written as the minimum.
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(250), targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();

    await ride(session, 7, 40);
    expect(trainer.targetPowerOnTheTrainer()).toBeGreaterThan(200);
    expect(session.state().holding).toBe(trainer.targetPowerOnTheTrainer());
    expect(session.state().raisedFrom).toBeUndefined();
  });

  // --- Refused: nothing the trainer may hold is at or above the minimum. ---

  it('raises by exactly 50 W, and refuses 51 W, on a trainer this app has set no target on', async () => {
    const atTheLimit = await loop(EASY, machine(125));
    atTheLimit.session.start(seconds(0));
    await ride(atTheLimit.session, 0, 3);
    expect(atTheLimit.trainer.targetPowerOnTheTrainer()).toBe(125);
    expect(atTheLimit.session.state().lastFault).toBeUndefined();
    expect(atTheLimit.session.state().raisedFrom).toBe(75);

    const pastIt = await loop(EASY, machine(126));
    expect(pastIt.trainer.control.targetPower()).toStrictEqual({ kind: 'none' });
    pastIt.session.start(seconds(0));
    await ride(pastIt.session, 0, 3);
    // Nothing on the wire, and nothing on the machine: it is as it was.
    expect(targetWrites(pastIt.trainer)).toStrictEqual([]);
    expect(pastIt.trainer.targetPowerOnTheTrainer()).toBeUndefined();
    expect(pastIt.session.state().holding).toBeUndefined();
    expect(pastIt.session.state().raisedFrom).toBeUndefined();
    expect(pastIt.session.state().player.pending).toBeUndefined();
    expect(pastIt.session.state().lastFault).toBe(raiseRefusedText(watts(126)));
    expect(pastIt.session.state().lastFault).toBe(
      "This trainer's lowest target is 126 W, more than 50 W above what this block asks for, so no target was sent for it.",
    );
  });

  it('refuses when the minimum is ABOVE the target the trainer holds, and leaves that target on it', async () => {
    // ⚠️ Not a state the ride screen can reach: there the floor IS the
    // machine's reported minimum, and the client sends nothing under it. Here
    // the session is given a floor of 150 W on a machine that accepts 100 W,
    // so that the comparison itself is held: 150 W would raise the 120 W the
    // trainer holds, and is 75 W above the block.
    const trainer = await connectSimulatedTrainer({ spec: machine(100) });
    await trainer.control.requestControl();
    await trainer.control.setTargetPower(watts(120));
    const session = createWorkoutSession({
      timeline: EASY(),
      thresholdPower: THRESHOLD,
      control: workoutTrainerOver(trainer.control),
      powerFloor: watts(150),
    });
    session.start(seconds(0));
    await ride(session, 0, 3);

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(120)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(120);
    expect(session.state().lastFault).toBe(REFUSED_AT_150);
  });

  it('stops saying so once a later block’s target is written', async () => {
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(4, 0.3), steady(6, 0.8)])),
      machine(150),
    );
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(session.state().lastFault).toBe(REFUSED_AT_150);

    await ride(session, 3, 7);

    expect(trainer.targetPowerOnTheTrainer()).toBe(200);
    expect(session.state().lastFault).toBeUndefined();
  });

  it('a ramp starting under the minimum on a trainer with no target: nothing until it is within 50 W, then the minimum, then its own numbers', async () => {
    // 50 W rising to 250 W over 40 s, minimum 150 W: refused under 100 W,
    // raised to 150 W from 100 W, the ramp's own wattage past 150 W.
    const { trainer, session } = await loop(
      () =>
        expandWorkout(
          workout([
            {
              kind: 'ramp',
              seconds: seconds(40),
              from: thresholdShare(0.2),
              to: thresholdShare(1.0),
            },
          ]),
        ),
      machine(150),
    );
    session.start(seconds(0));
    await ride(session, 0, 8);
    expect(targetWrites(trainer)).toStrictEqual([]);
    expect(session.state().lastFault).toBe(REFUSED_AT_150);

    await ride(session, 9, 18);
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(150)]);
    expect(session.state().lastFault).toBeUndefined();
    expect(session.state().raisedFrom).toBeGreaterThanOrEqual(100);

    await ride(session, 19, 35);
    expect(trainer.targetPowerOnTheTrainer()).toBeGreaterThan(200);
    expect(session.state().raisedFrom).toBeUndefined();
  });

  it('a pause inside a refused block eases to the minimum, and the block is then written as the minimum', async () => {
    // ⚠️ The pause's ease is NOT covered by the ruling: it writes the minimum
    // whatever the block asked. After it the trainer holds the minimum, so
    // the block's own target is no longer a raise.
    const { trainer, session } = await loop(EASY, machine(150));
    session.start(seconds(0));
    await ride(session, 0, 3);
    expect(targetWrites(trainer)).toStrictEqual([]);
    expect(session.state().lastFault).toBe(REFUSED_AT_150);

    session.pause(seconds(4));
    await session.settled();
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();

    session.resume(seconds(5));
    await ride(session, 5, 7);
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(150), targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();
    expect(session.state().raisedFrom).toBe(75);
  });

  it('stops saying so when the link is lost, and when the workout ends on such a block', async () => {
    const dropped = await loop(EASY, machine(150));
    dropped.session.start(seconds(0));
    await ride(dropped.session, 0, 3);
    expect(dropped.session.state().lastFault).toBe(REFUSED_AT_150);
    dropped.session.linkLost(seconds(4));
    expect(dropped.session.state().lastFault).toBeUndefined();

    const ended = await loop(() => expandWorkout(workout([steady(6, 0.3)])), machine(150));
    ended.session.start(seconds(0));
    await ride(ended.session, 0, 3);
    expect(ended.session.state().lastFault).toBe(REFUSED_AT_150);
    await ride(ended.session, 4, 8);
    await flush();
    expect(ended.session.state().player.status).toBe('finished');
    expect(ended.session.state().lastFault).toBeUndefined();
  });

  /**
   * The three below are about the session's own bookkeeping of the sentence,
   * in orders the simulator's control client does not produce on its own: a
   * refusal while an ease is still unanswered, and a refusal after a raise
   * that failed. A control that never answers, or always refuses, and knows
   * of no target. Nothing is asserted about a trainer.
   */
  const sessionOver = (
    timeline: ReturnType<typeof EASY>,
    setTargetPower: WorkoutTrainer['setTargetPower'],
  ) =>
    createWorkoutSession({
      timeline,
      thresholdPower: THRESHOLD,
      powerFloor: watts(150),
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower,
        stop: () => Promise.resolve(),
        targetPower: () => ({ kind: 'none' }),
        letGo: () => Promise.resolve({ stop: { kind: 'stopped' }, steppedDown: undefined }),
      },
    });
  const neverAnswers = (): Promise<never> => new Promise<never>(() => undefined);

  it('stops saying so once a free ride follows, though the trainer was already being eased before the refused block', () => {
    // free ride (the ease is sent and not yet answered), 75 W on a 150 W
    // floor (refused), free ride again: the second ease is skipped by the
    // `released` guard, so it must not be the only thing that clears the
    // sentence.
    const session = sessionOver(
      expandWorkout(
        workout([
          { kind: 'free-ride', seconds: seconds(3) },
          steady(3, 0.3),
          { kind: 'free-ride', seconds: seconds(4) },
        ]),
      ),
      neverAnswers,
    );
    session.start(seconds(0));
    for (let second = 0; second <= 4; second += 1) {
      session.tick(seconds(second));
    }
    expect(session.state().lastFault).toBe(REFUSED_AT_150);

    for (let second = 6; second <= 8; second += 1) {
      session.tick(seconds(second));
    }

    expect(session.state().lastFault).toBeUndefined();
  });

  it('stops saying so while paused, after a pause that follows a refused block', () => {
    const session = sessionOver(
      expandWorkout(workout([{ kind: 'free-ride', seconds: seconds(3) }, steady(10, 0.3)])),
      neverAnswers,
    );
    session.start(seconds(0));
    for (let second = 0; second <= 5; second += 1) {
      session.tick(seconds(second));
    }
    expect(session.state().lastFault).toBe(REFUSED_AT_150);

    session.pause(seconds(6));

    expect(session.state().lastFault).toBeUndefined();
  });

  it('a stall inside a refused block: the relief IS written as the minimum, on a trainer no target was known on', async () => {
    // ⚠️ What is built, written down so it is not left to inference. The
    // stall relief is not covered by the ruling ("stays as it is"), so it is
    // the one write here that puts the minimum on a trainer this app knew of
    // no target on: 75 W asked and refused, then a collapsing cadence, and
    // 150 W on the wire.
    const { trainer, session } = await loop(EASY, machine(150));
    session.start(seconds(0));
    await ride(session, 0, 1);
    expect(targetWrites(trainer)).toStrictEqual([]);
    expect(session.state().lastFault).toBe(REFUSED_AT_150);

    await ride(session, 2, 10, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(Math.max(20, 80 - second * 8)),
    }));

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().lastFault).toBeUndefined();
    expect(session.state().raisedFrom).toBeUndefined();
    // #1305's second pass: the rider is told what the trainer holds, not that
    // it "has been eased".
    expect(session.state().rescue).toStrictEqual({
      ...session.state().player.rescue,
      reason: RELIEF_AT_150,
    });
  });

  it('does not say the trainer holds its lowest until the trainer has acknowledged it — #1305', () => {
    // A refused 75 W block, then a stall: the relief offers 150 W, which this
    // control never answers. Nothing is known to be held, so the rescue's own
    // reason stands.
    const session = sessionOver(EASY(), neverAnswers);
    session.start(seconds(0));
    for (let second = 0; second <= 10; second += 1) {
      session.observeCadence({
        at: seconds(second),
        cadence: revolutionsPerMinute(Math.max(20, 80 - second * 8)),
      });
      session.tick(seconds(second));
    }

    expect(session.state().holding).toBeUndefined();
    expect(session.state().player.rescue?.kind).toBe('relief');
    expect(session.state().rescue).toStrictEqual(session.state().player.rescue);
  });

  it('a stall relief on a block already raised to the minimum says the trainer holds its lowest, not that the target was eased — #1305', async () => {
    // 125 W asked on a 150 W minimum: raised to 150 W. Two thirds of 125 W is
    // 83 W, raised to the same 150 W: nothing lower can be written.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(60, 0.5)])),
      machine(150),
    );
    session.start(seconds(0));
    await ride(session, 0, 1);
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(150)]);
    expect(session.state().rescue).toBeUndefined();

    await ride(session, 2, 10, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(Math.max(20, 80 - second * 8)),
    }));

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    const player = session.state().player.rescue;
    expect(player?.kind).toBe('relief');
    expect(player?.reason).toContain('eased');
    expect(session.state().rescue).toStrictEqual({ ...player, reason: RELIEF_AT_150 });

    // A rider who then stops is told the stall's own sentence: "dropped to
    // the trainer's lowest" says where it is, so it is left as it is.
    await ride(session, 11, 13, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(5),
    }));
    expect(session.state().player.rescue?.kind).toBe('floor');
    expect(session.state().rescue).toStrictEqual(session.state().player.rescue);
  });

  it('a stall relief on a block exactly AT the minimum says the trainer holds its lowest — #1305, #1424 review', async () => {
    // 150 W asked on a 150 W minimum: written as asked, no raise. Two thirds
    // of 150 W is 100 W, raised to the same 150 W: the relief lowers nothing,
    // and the boundary is "at or under", not "under".
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(60, 0.6)])),
      machine(150),
    );
    session.start(seconds(0));
    await ride(session, 0, 1);
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(150)]);
    expect(session.state().raisedFrom).toBeUndefined();

    await ride(session, 2, 10, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(Math.max(20, 80 - second * 8)),
    }));

    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    const player = session.state().player.rescue;
    expect(player?.kind).toBe('relief');
    expect(session.state().rescue).toStrictEqual({ ...player, reason: RELIEF_AT_150 });
  });

  it('still raises the stall relief to the minimum, however far under it the relief falls', async () => {
    // ⚠️ Not covered by the ruling either. 350 W asked on a machine whose
    // minimum is 300 W; two thirds of 350 W is 233 W, 67 W under the minimum.
    // The relief is written as 300 W: it lowers what the trainer holds.
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(60, 1.4)])),
      machine(300),
    );
    session.start(seconds(0));
    await ride(session, 0, 1);
    expect(trainer.targetPowerOnTheTrainer()).toBe(350);

    await ride(session, 2, 10, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(Math.max(20, 80 - second * 8)),
    }));

    expect(trainer.targetPowerOnTheTrainer()).toBe(300);
    expect(session.state().lastFault).toBeUndefined();
    expect(session.state().raisedFrom).toBeUndefined();
    // #1305's second pass: this relief DID lower the target (350 W to 300 W),
    // so the rescue's own "it has been eased" stands.
    expect(session.state().rescue?.kind).toBe('relief');
    expect(session.state().rescue).toStrictEqual(session.state().player.rescue);
  });
});

describe('a refused write is reported and retried, not thrown', () => {
  it('tells the rider control was lost, and asks again on the next tick', async () => {
    // Control permission is revoked by the machine. The next setpoint — the
    // second interval's, since #542 stopped the first being rewritten every
    // second — is refused, which the loop turns into a fault a screen can show,
    // and the workout carries on rather than ending. (In the client the `0xFF`
    // status also reaches the ride controller's `onControlLost`, which pauses
    // the workout; that is `controller.test.ts`'s, not this file's.)
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 1);

    trainer.handle().script({ kind: 'control-permission-lost' });
    await ride(session, 2, 6);

    expect(session.state().lastFault).toContain('trainer');
    expect(session.state().player.status).toBe('running');
    // A refused write is the one way an unchanged target is asked for again:
    // once control is taken back, the next tick asks for the same 250 W with no
    // interval boundary to prompt it. #4552: what was refused was the first
    // step of the ramp to it, so the ramp starts again from the 150 W the
    // trainer last confirmed, and does not go to 250 W at once.
    await trainer.control.requestControl();
    const before = trainer.wire.filter((entry) => entry.direction === 'write').length;
    await ride(session, 7, 7);
    const writes = trainer.wire.filter((entry) => entry.direction === 'write');
    expect(writes.slice(before).map((entry) => entry.bytes)).toStrictEqual([targetWrite(170)]);
    await ride(session, 8, 7 + ERG_STEP_RAMP_SECONDS - 1);
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);
  });
});

describe('a target the ride controller held back — #721, #724', () => {
  // By class, never by wording: the controller's reason is told verbatim,
  // whatever it says — including words a refusal by the machine would use.
  it.each([
    'Nothing was sent to the trainer: a forget is still running.',
    'Held back: the forget timed out and is still running.',
  ])('tells the rider the reason verbatim: %s', async (reason) => {
    const { trainer } = await loop();
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(60, 1.0)])),
      thresholdPower: THRESHOLD,
      powerFloor: watts(FLOOR_WATTS),
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: () => Promise.reject(new TargetHeldBack('forget-running', reason)),
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: (stepDownTo) => workoutTrainerOver(trainer.control).letGo(stepDownTo),
      },
    });
    session.start(seconds(0));
    session.tick(seconds(0));
    await flush();
    expect(session.state().lastFault).toBe(reason);
  });
});

describe('a target held back by one of the game handle’s holds — #729', () => {
  // Unreachable from a workout today (`gatedTargets` throws only
  // `'forget-running'`), but if one arrives the rider reads a sentence, not
  // the controller's log reason, and not that the trainer was let go.
  it.each([
    [
      'letting-go-to-forget',
      'That target was held back: this app asked the trainer to let go so it can be forgotten.',
    ],
    ['let-go', 'No more targets are being sent: this app has stopped driving the trainer.'],
    // #732.
    [
      'disconnected',
      'No more targets are being sent: this trainer is not connected to this app any more.',
    ],
  ] as const)('words %s for the rider', async (hold, sentence) => {
    const { trainer } = await loop();
    const reason = 'the ride controller was disposed and writes nothing again';
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(60, 1.0)])),
      thresholdPower: THRESHOLD,
      powerFloor: watts(FLOOR_WATTS),
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: () => Promise.reject(new TargetHeldBack(hold, reason)),
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: (stepDownTo) => workoutTrainerOver(trainer.control).letGo(stepDownTo),
      },
    });
    session.start(seconds(0));
    session.tick(seconds(0));
    await flush();
    const fault = session.state().lastFault;
    expect(fault).toBe(sentence);
    expect(fault).not.toMatch(/has let|let the trainer go|released|refused/);
  });
});

describe('a target the trainer never answered — 2026-12-15', () => {
  // The protocol client's own procedure timeout, in its own words, which say
  // "did not answer" and neither "timed out" nor "timeout".
  it('tells the rider the trainer did not answer, not that it refused', async () => {
    const { trainer } = await loop();
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(60, 1.0)])),
      thresholdPower: THRESHOLD,
      powerFloor: watts(FLOOR_WATTS),
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: () =>
          Promise.reject(
            new SensorError(
              'control-timed-out',
              'the machine did not answer op code 0x5 within 5 s',
            ),
          ),
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: (stepDownTo) => workoutTrainerOver(trainer.control).letGo(stepDownTo),
      },
    });
    session.start(seconds(0));
    session.tick(seconds(0));
    await flush();
    expect(session.state().lastFault).toBe(
      'The trainer did not answer. The next target will be sent again.',
    );
  });
});

describe('an acknowledged, unchanged target is written once — #542', () => {
  // ⚠️ Validation 0002 Part S, 2026-09-25: `05 C8 00` written fourteen times in
  // sixteen seconds, every one acknowledged `80 05 01`. The player refreshed an
  // unchanged target every second. What a machine that revokes control does is
  // say so, and the case above is that path.
  const targetWrites = (trainer: {
    readonly wire: readonly { direction: string; bytes: readonly number[] }[];
  }) =>
    trainer.wire
      .filter((entry) => entry.direction === 'write' && entry.bytes[0] === SET_TARGET_POWER)
      .map((entry) => entry.bytes);

  it('writes a steady minute once, against a machine that answers 200 W as 200 W', async () => {
    const { trainer, session } = await loop(() => expandWorkout(workout([steady(90, 0.8)])));
    session.start(seconds(0));
    await rideClocked(trainer, session, 0, 59);

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(200)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(200);
    expect(session.state().holding).toBe(200);
  });

  it('still eases at once: a pause after a long steady stretch writes the floor on that tick — #441', async () => {
    const { trainer, session } = await loop(
      () => expandWorkout(workout([steady(90, 0.8)])),
      MEASURED_TRAINER(),
    );
    session.start(seconds(0));
    await rideClocked(trainer, session, 0, 30);
    session.pause(seconds(31));
    await session.settled();

    expect(targetWrites(trainer)).toStrictEqual([targetWrite(200), targetWrite(FLOOR_WATTS)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
  });

  it('still relieves at once: a collapse after a long steady stretch writes the relief on that tick — #441', async () => {
    const { trainer, session } = await loop(() => expandWorkout(workout([steady(90, 1.0)])));
    session.start(seconds(0));
    // Twenty steady seconds at 90 rpm, written once.
    await ride(session, 0, 20, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(90),
    }));
    expect(targetWrites(trainer)).toStrictEqual([targetWrite(250)]);

    // Then the fight is lost, and the relief goes on the tick the verdict turns.
    const collapse = [80, 70, 60, 52, 46, 42];
    await ride(session, 21, 26, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(collapse[second - 21] ?? 42),
    }));
    const writes = targetWrites(trainer);
    expect(writes.length).toBeGreaterThan(1);
    const relieved = (writes[1]?.[1] ?? 0) + ((writes[1]?.[2] ?? 0) << 8);
    expect(relieved).toBeLessThan(250);
    expect(trainer.targetPowerOnTheTrainer()).toBeLessThan(250);
  });

  it('does not write the newest target again when an OLDER write fails late — PR #574’s review', async () => {
    // A write on the wire, a pause that forgets it, and a resume that asks for
    // the same target afresh: two writes of one target, the second queued behind
    // the first. When the FIRST then fails, its outcome is about a write the
    // player has already stopped waiting for. Until PR #574's review it reached
    // `writeFailed`, which forgot the NEWER ask while that ask still had its
    // own answer coming — so the next tick queued it a third time. The
    // writer merges queued writes, so it was one extra write per slow round
    // trip rather than a loop; with #542's refresh gone it was the only
    // duplicate left. The block asks for the floor: any higher target would be
    // climbed to from the floor after the pause (#4647).
    const { trainer } = await loop();
    const asked: number[] = [];
    const answers: Array<{ resolve: (value: number) => void; reject: (error: unknown) => void }> =
      [];
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(60, 0.2)])),
      thresholdPower: THRESHOLD,
      powerFloor: watts(50),
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: (target) => {
          asked.push(target);
          return new Promise((resolve, reject) => {
            answers.push({ resolve: (value) => resolve(watts(value)), reject });
          });
        },
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: (stepDownTo) => workoutTrainerOver(trainer.control).letGo(stepDownTo),
      },
    });
    session.start(seconds(0));
    session.tick(seconds(0));
    session.pause(seconds(1));
    session.resume(seconds(2));
    session.tick(seconds(2));
    await flush();
    expect(asked).toStrictEqual([50]);

    answers[0]?.reject(new SensorError('control-rejected', 'the machine refused op code 0x5'));
    await flush();
    // The newer one is on the wire now, and has not been answered.
    expect(asked).toStrictEqual([50, 50]);

    session.tick(seconds(3));
    await flush();
    answers[1]?.resolve(50);
    await flush();
    answers[2]?.resolve(50);
    await flush();
    session.tick(seconds(4));
    session.tick(seconds(5));
    await flush();

    expect(asked).toStrictEqual([50, 50]);
    expect(session.state().holding).toBe(50);
  });

  it('does not write the newest target again when an OLDER queued write is superseded — PR #574’s review', async () => {
    // The same, reached through `superseded`: a restart forgets the write on
    // the wire twice over, so one ask is queued and the next replaces it. The
    // replaced one's outcome is not about the player's current ask. (Nothing
    // in the client restarts a session today; the guard is one rule for every
    // outcome that is not an answer, and this is what pins it.)
    const { trainer } = await loop();
    const asked: number[] = [];
    const answers: Array<(value: number) => void> = [];
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(60, 1.0)])),
      thresholdPower: THRESHOLD,
      powerFloor: watts(FLOOR_WATTS),
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: (target) => {
          asked.push(target);
          return new Promise((resolve) => {
            answers.push((value) => resolve(watts(value)));
          });
        },
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: (stepDownTo) => workoutTrainerOver(trainer.control).letGo(stepDownTo),
      },
    });
    session.start(seconds(0));
    session.tick(seconds(0));
    session.start(seconds(1));
    session.tick(seconds(1));
    session.start(seconds(2));
    session.tick(seconds(2));
    await flush();
    expect(asked).toStrictEqual([250]);

    answers[0]?.(250);
    await flush();
    expect(asked).toStrictEqual([250, 250]);
    session.tick(seconds(3));
    await flush();
    answers[1]?.(250);
    answers[2]?.(250);
    await flush();
    session.tick(seconds(4));
    await flush();

    expect(asked).toStrictEqual([250, 250]);
  });

  it('does not mark the NEWER target answered when an OLDER write is written late — #579', async () => {
    // The `written` half of PR #574's rule. 200 W goes on the wire, a pause
    // forgets it, and the resume moves into a block at the floor, so 50 W is asked
    // for while 200 W is still unanswered. Until #579 the late "written" for
    // 200 W reached `acknowledge`: the player's pending 50 W was cleared while
    // it was still in flight, and 200 W was reported as held. (At the floor,
    // because a higher target would be climbed to after the pause: #4647.)
    const { trainer } = await loop();
    const asked: number[] = [];
    const answers: Array<(value: number) => void> = [];
    const heldSeen: Array<number | undefined> = [];
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(2, 0.8), steady(60, 0.2)])),
      thresholdPower: THRESHOLD,
      powerFloor: watts(50),
      onChange: (state) => heldSeen.push(state.player.held),
      control: {
        ...NO_FLAT_ROAD,
        setTargetPower: (target) => {
          asked.push(target);
          return new Promise((resolve) => {
            answers.push((value) => resolve(watts(value)));
          });
        },
        stop: () => trainer.control.stop(),
        targetPower: () => trainer.control.targetPower(),
        letGo: (stepDownTo) => workoutTrainerOver(trainer.control).letGo(stepDownTo),
      },
    });
    session.start(seconds(0));
    session.tick(seconds(0));
    session.pause(seconds(1));
    session.resume(seconds(2));
    session.tick(seconds(3));
    await flush();
    expect(asked).toStrictEqual([200]);
    expect(session.state().player.pending).toBe(50);

    // The older write is answered late. The newer one goes on the wire.
    answers[0]?.(200);
    await flush();
    expect(asked).toStrictEqual([200, 50]);
    expect(session.state().player.pending).toBe(50);
    expect(session.state().player.held).toBeUndefined();

    // Its own answer is what settles it.
    answers[1]?.(50);
    await flush();
    expect(session.state().player.pending).toBeUndefined();
    expect(session.state().player.held).toBe(50);
    session.tick(seconds(4));
    await flush();
    expect(asked).toStrictEqual([200, 50]);
    // Never, at any change a screen was told about, was 200 W the player's held.
    expect(heldSeen).not.toContain(200);
  });
});

describe('a free ride eases the trainer once, not every second', () => {
  it('writes the floor once for the whole block, and no Stop — #441', async () => {
    const { trainer, session } = await loop(
      () => expandWorkout(workout([{ kind: 'free-ride', seconds: seconds(8) }])),
      MEASURED_TRAINER(),
    );
    session.start(seconds(0));
    await ride(session, 0, 6);

    const writes = trainer.wire.filter((entry) => entry.direction === 'write');
    // ⚠️ Seven ticks, one ease. Without the `released` guard this is seven
    // writes, each of which occupies a control point that runs one procedure
    // at a time. It is exactly one rather than zero because `released` starts
    // false: the session does not assume the trainer was left holding nothing.
    expect(writes.filter((entry) => entry.bytes[0] === SET_TARGET_POWER)).toHaveLength(1);
    expect(writes.some((entry) => entry.bytes[0] === STOP_OR_PAUSE)).toBe(false);
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
  });
});

describe('what the trainer is never asked to do', () => {
  it('sends no Reset for the whole of a workout, the end included', async () => {
    // ⚠️ FTMS §4.16.2.1: a client-initiated Reset revokes the client's own
    // control permission. `ErgSink` and `WorkoutTrainer` both narrow it away,
    // so this is a belt-and-braces assertion over the actual octets. ⚠️ PR #442
    // first made the END of a workout a Reset and rewrote this test to allow
    // one; the re-scope put it back, because on the measured trainer the Reset
    // cleared nothing and cost the rider their control.
    const { trainer, session } = await loop();
    session.start(seconds(0));
    await ride(session, 0, 12);
    await flush();
    expect(
      trainer.wire.filter((entry) => entry.direction === 'write' && entry.bytes[0] === RESET),
    ).toHaveLength(0);
  });
});

describe('a revised plan is written at the next block, by the workout’s own writer — #1244', () => {
  const THREE = (middle: number) =>
    expandWorkout(workout([steady(6, 0.6), steady(6, middle), steady(6, 0.4)]));
  const targetsWritten = (trainer: { readonly wire: readonly { bytes: readonly number[] }[] }) =>
    trainer.wire
      .filter((entry) => entry.bytes[0] === SET_TARGET_POWER)
      .map((entry) => (entry.bytes[1] ?? 0) + ((entry.bytes[2] ?? 0) << 8));

  it('sends the trainer nothing when the plan is revised, and the revised target at the boundary', async () => {
    const { trainer, session } = await loop(() => THREE(1.0));
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(targetsWritten(trainer)).toEqual([150]);

    expect(session.revise(THREE(0.8))).toBe(true);
    await session.settled();
    await ride(session, 3, 5);
    // Nothing since the revision: the block being ridden is the one loaded.
    expect(targetsWritten(trainer)).toEqual([150]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.plan().waiting?.segments[1]?.from).toBe(0.8);

    await ride(session, 6, 7);
    expect(targetsWritten(trainer)).toEqual([150, 200]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(200);
    expect(session.plan().waiting).toBeUndefined();
  });

  it('keeps the plan it had when the revision is dropped, and writes nothing for dropping it', async () => {
    const { trainer, session } = await loop(() => THREE(1.0));
    session.start(seconds(0));
    await ride(session, 0, 2);
    session.revise(THREE(0.8));
    expect(session.keepPlan()).toBe(true);
    await session.settled();
    expect(targetsWritten(trainer)).toEqual([150]);
    // #4425: the kept plan's 250 W, by the ramp; never the revision's 200 W.
    await ride(session, 3, 6 + ERG_STEP_RAMP_SECONDS - 1);
    expect(targetsWritten(trainer)).toEqual([150, 170, 190, 210, 230, 250]);
  });

  it('will not take a revision of the block being ridden', async () => {
    const { trainer, session } = await loop(() => THREE(1.0));
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(
      session.revise(expandWorkout(workout([steady(6, 0.9), steady(6, 1.0), steady(6, 0.4)]))),
    ).toBe(false);
    await ride(session, 3, 5);
    expect(targetsWritten(trainer)).toEqual([150]);
  });

  it('drops a waiting revision when the ride pauses', async () => {
    const { trainer, session } = await loop(() => THREE(1.0));
    session.start(seconds(0));
    await ride(session, 0, 2);
    session.revise(THREE(0.8));
    session.pause(seconds(3));
    await session.settled();
    expect(session.plan().waiting).toBeUndefined();
    session.resume(seconds(10));
    // #4425: the second block begins at 13 and is ramped to from there.
    await ride(session, 10, 13 + ERG_STEP_RAMP_SECONDS - 1);
    expect(targetsWritten(trainer).at(-1)).toBe(250);
    expect(targetsWritten(trainer)).not.toContain(200);
  });
});

describe('the end of a workout asks for a step-down to the floor — #2348', () => {
  // What the session decides. What is SENT for it, through the real
  // controller and the simulated trainer, is `ride/controller.test.ts` §"#2348".
  /** A trainer whose targets are answered only when the test says, and whose release is recorded. */
  function heldTrainer() {
    const calls: Array<readonly ['set' | 'letGo', number | undefined]> = [];
    const answers: Array<(value: number) => void> = [];
    let release: WorkoutRelease = { stop: { kind: 'stopped' }, steppedDown: true };
    const control: WorkoutTrainer = {
      ...NO_FLAT_ROAD,
      setTargetPower: (target) => {
        calls.push(['set', target]);
        return new Promise((resolve) => {
          answers.push((value) => resolve(watts(value)));
        });
      },
      stop: () => Promise.resolve(),
      targetPower: () => ({ kind: 'none' }),
      letGo: (stepDownTo) => {
        calls.push(['letGo', stepDownTo]);
        return Promise.resolve(release);
      },
    };
    return {
      calls,
      answers,
      control,
      answerWith(next: WorkoutRelease) {
        release = next;
      },
    };
  }
  const session = (control: WorkoutTrainer) =>
    createWorkoutSession({
      timeline: expandWorkout(workout([steady(60, 1.0)])),
      thresholdPower: THRESHOLD,
      powerFloor: watts(FLOOR_WATTS),
      control,
    });

  it('a target still on the wire counts as held: the step-down is asked for', async () => {
    // The client says `none` — nothing confirmed yet — but 250 W is in flight
    // and will land, so the end must step down behind it.
    const trainer = heldTrainer();
    const riding = session(trainer.control);
    riding.start(seconds(0));
    riding.tick(seconds(0));

    riding.stop();
    await flush();

    expect(trainer.calls).toStrictEqual([
      ['set', 250],
      ['letGo', FLOOR_WATTS],
    ]);
  });

  it('a workout that never wrote anything is not stepped down', async () => {
    const trainer = heldTrainer();
    const riding = session(trainer.control);
    riding.start(seconds(0));

    riding.stop();
    await flush();

    expect(trainer.calls).toStrictEqual([['letGo', undefined]]);
  });

  it('a target waiting behind the one on the wire is dropped, never written after the Stop', async () => {
    // 250 W in flight, then a pause queues the ease behind it. Ending the
    // workout closes the writer first, so when 250 W is answered nothing that
    // was waiting follows the release.
    const trainer = heldTrainer();
    const riding = session(trainer.control);
    riding.start(seconds(0));
    riding.tick(seconds(0));
    riding.pause(seconds(1));

    riding.stop();
    trainer.answers[0]?.(250);
    await flush();
    await riding.settled();

    expect(trainer.calls).toStrictEqual([
      ['set', 250],
      ['letGo', FLOOR_WATTS],
    ]);
  });

  it('a confirmed step-down is what the finished session says it holds', async () => {
    const trainer = heldTrainer();
    const riding = session(trainer.control);
    riding.start(seconds(0));
    riding.tick(seconds(0));
    trainer.answers[0]?.(250);
    await flush();
    expect(riding.state().holding).toBe(250);

    riding.stop();
    await flush();

    expect(riding.state().holding).toBe(FLOOR_WATTS);
    expect(riding.state().lastFault).toBeUndefined();
  });

  it('an unconfirmed step-down is told as one instruction, and the old target is not unsaid', async () => {
    const trainer = heldTrainer();
    trainer.answerWith({ stop: { kind: 'stopped' }, steppedDown: false });
    const riding = session(trainer.control);
    riding.start(seconds(0));
    riding.tick(seconds(0));
    trainer.answers[0]?.(250);
    await flush();

    riding.stop();
    await flush();

    expect(riding.state().lastFault).toBe(STEP_DOWN_UNCONFIRMED);
    expect(riding.state().holding).toBe(250);
  });

  it('a step-down unconfirmed AND a Stop refused is told as the step-down, the one instruction', async () => {
    const trainer = heldTrainer();
    trainer.answerWith({
      stop: {
        kind: 'incomplete',
        refusal: new SensorError('control-rejected', 'the machine refused op code 0x8'),
      },
      steppedDown: false,
    });
    const riding = session(trainer.control);
    riding.start(seconds(0));
    riding.tick(seconds(0));
    trainer.answers[0]?.(250);
    await flush();

    riding.stop();
    await flush();

    expect(riding.state().lastFault).toBe(STEP_DOWN_UNCONFIRMED);
    // The early return: the Stop's own notice does not replace it.
    expect(riding.state().lastFault).not.toBe(RELEASE_INCOMPLETE);
    expect(riding.state().holding).toBe(250);
  });

  it('a step-down confirmed but a Stop refused is the release notice, as before', async () => {
    const trainer = heldTrainer();
    trainer.answerWith({
      stop: {
        kind: 'incomplete',
        refusal: new SensorError('control-rejected', 'the machine refused op code 0x8'),
      },
      steppedDown: true,
    });
    const riding = session(trainer.control);
    riding.start(seconds(0));
    riding.tick(seconds(0));
    trainer.answers[0]?.(250);
    await flush();

    riding.stop();
    await flush();

    expect(riding.state().lastFault).toBe(RELEASE_INCOMPLETE);
    expect(riding.state().holding).toBe(FLOOR_WATTS);
  });
});

/** FTMS Set Indoor Bike Simulation Parameters — #3619. */
const SET_SIMULATION = 0x11;
type Wired = { readonly wire: readonly { direction: string; bytes: readonly number[] }[] };
/** Every write since `from`, as octets. */
const writesSince = (trainer: Wired, from: number): number[][] =>
  trainer.wire
    .slice(from)
    .filter((entry) => entry.direction === 'write')
    .map((entry) => [...entry.bytes]);
/** A `0x11`'s grade, octets 3 and 4: sint16 little-endian, 0.01 % (FTMS 4.16.2.18). */
const gradeOf = (write: readonly number[]): number => (write[3] ?? 0) + ((write[4] ?? 0) << 8);

/** A session over the simulator, told the simulator's own answer about bit 13. */
async function flatLoop(
  blocks: readonly WorkoutBlock[],
  supportsSimulation = true,
  scheduleTimeout?: ScheduleTimeout,
) {
  const trainer = await connectSimulatedTrainer({
    scheduleTimeout,
    spec: ftmsTrainer({
      id: 'kickr',
      retainsTargetsThroughStop: true,
      minTargetPower: watts(FLOOR_WATTS),
      supportsSimulation,
    }),
  });
  await trainer.control.requestControl();
  const session = createWorkoutSession({
    timeline: expandWorkout(workout(blocks)),
    thresholdPower: THRESHOLD,
    control: workoutTrainerOver(trainer.control, supportsSimulation),
    powerFloor: trainer.powerRange.minimum,
  });
  return { trainer, session };
}

describe('a reported floor above the ceiling is not written as an ease', () => {
  it('a pause on a machine whose floor is over the ceiling rides a flat road, not its floor in ERG', async () => {
    const high = FLOOR_EASE_CEILING + 50;
    const trainer = await connectSimulatedTrainer({
      spec: ftmsTrainer({
        id: 'kickr',
        retainsTargetsThroughStop: true,
        minTargetPower: watts(high),
      }),
    });
    await trainer.control.requestControl();
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(600, 1.0)])),
      thresholdPower: THRESHOLD,
      control: workoutTrainerOver(trainer.control, true),
      powerFloor: trainer.powerRange.minimum,
    });
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);
    const before = trainer.wire.length;

    session.pause(seconds(3));
    await ride(session, 3, 4);
    await session.settled();

    const sent = writesSince(trainer, before);
    expect(sent.map((write) => write[0])).toStrictEqual([SET_SIMULATION]);
    expect(trainer.targetPowerOnTheTrainer()).toBeUndefined();
  });

  it('the same floor on a machine with no flat road is still written: it is below the target it relieves', async () => {
    const high = FLOOR_EASE_CEILING + 50;
    const trainer = await connectSimulatedTrainer({
      spec: ftmsTrainer({
        id: 'kickr',
        retainsTargetsThroughStop: true,
        minTargetPower: watts(high),
        supportsSimulation: false,
      }),
    });
    await trainer.control.requestControl();
    const session = createWorkoutSession({
      timeline: expandWorkout(workout([steady(600, 1.0)])),
      thresholdPower: THRESHOLD,
      control: workoutTrainerOver(trainer.control, false),
      powerFloor: trainer.powerRange.minimum,
    });
    session.start(seconds(0));
    await ride(session, 0, 2);
    const before = trainer.wire.length;

    session.pause(seconds(3));
    await session.settled();

    expect(writesSince(trainer, before)).toStrictEqual([targetWrite(high)]);
  });
});

describe('a free stretch is a flat road, not the ERG floor, where the trainer can ride one — #3619', () => {
  // ⚠️ The floor is still ERG: a trainer holding it LOWERS resistance as the
  // rider pushes, so a free sprint could not be ridden as one. Every case reads
  // the wire and the device through the #44 simulator's own control point.

  it('a free-ride block on a machine with bit 13: one 0x11 at grade 0 and no 0x05 for its length, then 0x05 again', async () => {
    const { trainer, session } = await flatLoop([
      steady(4, 0.6),
      { kind: 'free-ride', seconds: seconds(6) },
      steady(4, 0.6),
    ]);
    session.start(seconds(0));
    await ride(session, 0, 3);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    const before = trainer.wire.length;

    await ride(session, 4, 9);
    const free = writesSince(trainer, before);
    expect(free.map((write) => write[0])).toStrictEqual([SET_SIMULATION]);
    expect(gradeOf(free[0] ?? [])).toBe(0);
    // Read from the device: a flat road, and no ERG target at all.
    expect(trainer.gradeOnTheTrainer()).toBe(0);
    expect(trainer.targetPowerOnTheTrainer()).toBeUndefined();
    expect(session.state().flatRoad).toBe(true);
    expect(session.state().holding).toBeUndefined();

    // The next block asks for the same 150 W it asked before the free ride,
    // and it is written again: the machine is not holding it any more.
    const afterFree = trainer.wire.length;
    await ride(session, 10, 12);
    expect(writesSince(trainer, afterFree)).toStrictEqual([targetWrite(150)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().flatRoad).toBe(false);
    expect(session.state().holding).toBe(150);
  });

  it('a free-ride block on a machine without bit 13 still writes the floor, once, and no 0x11 — #441', async () => {
    const { trainer, session } = await flatLoop(
      [steady(4, 0.6), { kind: 'free-ride', seconds: seconds(6) }, steady(4, 0.6)],
      false,
    );
    session.start(seconds(0));
    await ride(session, 0, 3);
    const before = trainer.wire.length;

    await ride(session, 4, 9);
    expect(writesSince(trainer, before)).toStrictEqual([targetWrite(FLOOR_WATTS)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
    expect(session.state().flatRoad).toBe(false);
    expect(session.state().holding).toBe(FLOOR_WATTS);
  });

  it('a short hard stretch is ridden on the flat road, and the stretches either side in ERG', async () => {
    const { trainer, session } = await flatLoop([steady(4, 0.6), steady(15, 2.0), steady(4, 0.6)]);
    session.start(seconds(0));
    await ride(session, 0, 3);
    const before = trainer.wire.length;

    await ride(session, 4, 18);
    // 500 W for 15 s is never written: the sprint is a flat road…
    expect(writesSince(trainer, before).map((write) => write[0])).toStrictEqual([SET_SIMULATION]);
    expect(trainer.gradeOnTheTrainer()).toBe(0);
    // …while the workout's clock and block went on as planned.
    expect(session.state().player.elapsed).toBe(18);
    expect(session.state().player.segment?.block).toBe(1);

    const after = trainer.wire.length;
    await ride(session, 19, 21);
    expect(writesSince(trainer, after)).toStrictEqual([targetWrite(150)]);
  });

  it('a stretch of 21 s at twice threshold is held in ERG: over the limit', async () => {
    const { trainer, session } = await flatLoop([steady(21, 2.0)]);
    session.start(seconds(0));
    await ride(session, 0, 5);
    expect(writesSince(trainer, 0).map((write) => write[0])).not.toContain(SET_SIMULATION);
    expect(trainer.targetPowerOnTheTrainer()).toBe(500);
  });

  it('a flat road the machine refuses is followed by the floor at once, and not asked again in that stretch', async () => {
    const { trainer } = await flatLoop([steady(1, 1.0)]);
    const flat: number[] = [];
    const session = createWorkoutSession({
      timeline: expandWorkout(
        workout([steady(3, 1.0), { kind: 'free-ride', seconds: seconds(6) }]),
      ),
      thresholdPower: THRESHOLD,
      powerFloor: trainer.powerRange.minimum,
      control: {
        ...workoutTrainerOver(trainer.control, true),
        rideFlat: () => {
          flat.push(1);
          return Promise.reject(new SensorError('control-rejected', 'the machine refused 0x11'));
        },
      },
    });
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(trainer.targetPowerOnTheTrainer()).toBe(250);

    // The refusal's own tick, not the next one: not one second left on 250 W
    // with nothing judging cadence (#441).
    await ride(session, 3, 3);
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
    await ride(session, 4, 8);
    expect(trainer.targetPowerOnTheTrainer()).toBe(FLOOR_WATTS);
    expect(flat).toHaveLength(1);
    expect(session.state().lastFault).toBe(FLAT_ROAD_REFUSED);
  });

  it.each([
    ['an ordinary floor', FLOOR_WATTS],
    ['a floor over the ceiling of an ease', FLOOR_EASE_CEILING + 50],
  ] as const)(
    'a flat road the app did not send, on %s: the floor once, and not asked again while a release still runs',
    async (_name, floor) => {
      const { trainer } = await flatLoop([steady(1, 1.0)]);
      let asked = 0;
      const session = createWorkoutSession({
        timeline: expandWorkout(workout([{ kind: 'free-ride', seconds: seconds(6) }])),
        thresholdPower: THRESHOLD,
        powerFloor: watts(floor),
        control: {
          // `true` throughout, as it is while a release is in progress.
          ...workoutTrainerOver(trainer.control, true),
          rideFlat: () => {
            asked += 1;
            // Bounded, so that asking without end fails here and does not hang.
            return asked > 20 ? new Promise(() => undefined) : Promise.resolve(false);
          },
        },
      });
      const before = trainer.wire.length;
      session.start(seconds(0));
      await ride(session, 0, 5);

      expect(asked).toBe(1);
      expect(writesSince(trainer, before)).toStrictEqual([targetWrite(floor)]);
      expect(session.state().lastFault).toBeUndefined();
    },
  );

  it('the only simulation a workout writes is grade 0', () => {
    expect(FLAT_ROAD.grade).toBe(0);
    expect(Object.isFrozen(FLAT_ROAD)).toBe(true);
  });
});

describe('the rider’s ERG switch — #3619', () => {
  const twoBlocks = (supportsSimulation = true) =>
    flatLoop([steady(6, 0.6), steady(30, 0.8)], supportsSimulation);

  it('off: the clock and the block move on, the trainer is on a flat road, and no 0x05 is written', async () => {
    const { trainer, session } = await twoBlocks();
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);

    expect(session.setErg(false)).toBe(true);
    const before = trainer.wire.length;
    await ride(session, 3, 12);

    const off = writesSince(trainer, before);
    expect(off.map((write) => write[0])).toStrictEqual([SET_SIMULATION]);
    expect(off.some((write) => write[0] === SET_TARGET_POWER)).toBe(false);
    expect(trainer.gradeOnTheTrainer()).toBe(0);
    expect(session.state().ergOff).toBe(true);
    expect(session.state().flatRoad).toBe(true);
    // Elapsed and the block index kept moving, through the 6 s boundary.
    expect(session.state().player.elapsed).toBe(12);
    expect(session.state().player.segment?.block).toBe(1);
    expect(session.state().player.status).toBe('running');
  });

  it('on again: the next tick writes the CURRENT block’s target', async () => {
    const { trainer, session } = await twoBlocks();
    session.start(seconds(0));
    await ride(session, 0, 2);
    session.setErg(false);
    await ride(session, 3, 12);
    const before = trainer.wire.length;

    expect(session.setErg(true)).toBe(true);
    await ride(session, 13, 15);
    expect(writesSince(trainer, before)).toStrictEqual([targetWrite(200)]);
    expect(trainer.targetPowerOnTheTrainer()).toBe(200);
    expect(session.state().ergOff).toBe(false);
    expect(session.state().holding).toBe(200);
  });

  it('on again inside the same block writes its target, though the player had it acknowledged before', async () => {
    const { trainer, session } = await twoBlocks();
    session.start(seconds(0));
    await ride(session, 0, 1);
    session.setErg(false);
    await ride(session, 2, 3);
    const before = trainer.wire.length;
    session.setErg(true);
    await ride(session, 4, 5);
    expect(writesSince(trainer, before)).toStrictEqual([targetWrite(150)]);
  });

  it('is refused on a machine without bit 13, and the workout goes on in ERG', async () => {
    const { trainer, session } = await twoBlocks(false);
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(session.setErg(false)).toBe(false);
    expect(session.state().ergOff).toBe(false);
    await ride(session, 3, 8);
    expect(trainer.targetPowerOnTheTrainer()).toBe(200);
    expect(writesSince(trainer, 0).some((write) => write[0] === SET_SIMULATION)).toBe(false);
  });

  it('is refused once the workout is over', async () => {
    const { session } = await twoBlocks();
    session.start(seconds(0));
    session.stop();
    expect(session.setErg(false)).toBe(false);
  });

  it('a flat road overtaken by ERG coming back is never written over the target', async () => {
    // The flat road waits for the writer to go idle. Switched back on first,
    // the target is written and the flat road must be dropped: written after
    // it, it would take the machine out of ERG in a block that is in ERG.
    const { trainer, session } = await twoBlocks();
    session.start(seconds(0));
    trainer.stall();
    session.tick(seconds(0));
    session.setErg(false);
    session.tick(seconds(1));
    session.setErg(true);
    session.tick(seconds(2));
    trainer.release();
    await session.settled();
    await flush();

    expect(writesSince(trainer, 0).some((write) => write[0] === SET_SIMULATION)).toBe(false);
    expect(trainer.targetPowerOnTheTrainer()).toBe(150);
    expect(session.state().flatRoad).toBe(false);
  });

  it('tells no stall rescue while ERG is off: nothing it would ease is on the machine', async () => {
    const { session } = await twoBlocks();
    session.start(seconds(0));
    await ride(session, 0, 2, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(90),
    }));
    session.setErg(false);
    // Cadence collapses: in ERG this is the spiral, and the rescue would act.
    await ride(session, 3, 20, (second) => ({
      at: seconds(second),
      cadence: revolutionsPerMinute(30),
    }));
    expect(session.state().player.rescue).toBeDefined();
    expect(session.state().rescue).toBeUndefined();
  });
});

describe('a threshold no workout is ridden against', () => {
  it('builds no session, and nothing reaches the machine', async () => {
    const trainer = await connectSimulatedTrainer({});
    await trainer.control.requestControl();
    const before = trainer.wire.filter((entry) => entry.direction === 'write').length;

    for (const threshold of [watts(THRESHOLD_POWER_MAXIMUM + 1), Number.NaN as Watts, 0 as Watts]) {
      expect(() =>
        createWorkoutSession({
          timeline: TWO_INTERVALS(),
          thresholdPower: threshold,
          control: workoutTrainerOver(trainer.control),
          powerFloor: trainer.powerRange.minimum,
        }),
      ).toThrow(THRESHOLD_NOT_RIDDEN);
    }
    await flush();

    expect(trainer.wire.filter((entry) => entry.direction === 'write')).toHaveLength(before);
    expect(trainer.targetPowerOnTheTrainer()).toBeUndefined();
  });

  it('builds one at the maximum itself', async () => {
    const trainer = await connectSimulatedTrainer({});
    await trainer.control.requestControl();
    const session = createWorkoutSession({
      timeline: TWO_INTERVALS(),
      thresholdPower: THRESHOLD_POWER_MAXIMUM,
      control: workoutTrainerOver(trainer.control),
      powerFloor: trainer.powerRange.minimum,
    });
    session.start(seconds(0));
    await ride(session, 0, 2);
    expect(trainer.targetPowerOnTheTrainer()).toBe(360);
  });
});

describe('a per-ride ERG ceiling from the threshold', () => {
  /**
   * A 30 s block (so it is ridden in ERG, not free as a short hard block,
   * `short-hard-block.ts`) whose share is set past the format's maximum. No
   * parsed workout carries one; it stands for a target made another way,
   * which the ceiling exists for.
   */
  const beyondTheFormat = (share: number) => (): WorkoutTimeline => {
    const timeline = expandWorkout(workout([steady(30, 3.0)]));
    return {
      ...timeline,
      segments: timeline.segments.map((segment) => ({
        ...segment,
        from: share as ThresholdShare,
        to: share as ThresholdShare,
      })),
    };
  };

  it('writes a target above the ceiling AT it, on the machine itself, and says so', async () => {
    const { trainer, session } = await loop(beyondTheFormat(3.5));
    session.start(seconds(0));
    await ride(session, 0, 2);

    // 3.5 × 250 W asked; 3 × 250 W is the ceiling.
    expect(trainer.targetPowerOnTheTrainer()).toBe(750);
    expect(session.state().holding).toBe(750);
    expect(session.state().lastFault).toBe(targetCappedText(watts(750)));
  });

  it('leaves a target at the ceiling as asked, and says nothing', async () => {
    const { trainer, session } = await loop(() => expandWorkout(workout([steady(30, 3.0)])));
    session.start(seconds(0));
    await ride(session, 0, 2);

    expect(trainer.targetPowerOnTheTrainer()).toBe(750);
    expect(session.state().lastFault).toBeUndefined();
  });
});
