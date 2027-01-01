// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';

import { beatsPerMinute, revolutionsPerMinute, seconds, watts, type Seconds } from '../quantities';

import {
  CADENCE_SILENT_REASON,
  COLLAPSE_RPM,
  LOW_POWER_REASON,
  LOW_POWER_SECONDS,
  NO_POWER_REASON,
  RECOVERING_REASON,
  RELIEF_SHARE,
  TRAINER_SILENT_REASON,
  TREND_WINDOW,
  type CadenceReading,
  type PowerReading,
} from './erg-safety';
import { createWorkoutPlayer, targetWattsOf, type PlayerIntent } from './player';
import { expandWorkout } from './timeline';
import { thresholdShare, type Workout, type WorkoutBlock } from './workout';

const steady = (length: number, share: number): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(length),
  target: thresholdShare(share),
});

const freeRide = (length: number): WorkoutBlock => ({
  kind: 'free-ride',
  seconds: seconds(length),
});

const workout = (blocks: readonly WorkoutBlock[]): Workout => ({ name: 'Test', blocks });

const THRESHOLD = watts(250);

/** Two blocks with different targets, so a boundary crossing changes the number. */
const twoBlocks = () => expandWorkout(workout([steady(60, 0.6), steady(60, 1.0)]));

const player = (timeline = twoBlocks()) =>
  createWorkoutPlayer({ timeline, thresholdPower: THRESHOLD });

/** The watts a `write-target` intent asked for; fails loudly on any other kind. */
const wroteWatts = (intent: PlayerIntent): number => {
  if (intent.kind !== 'write-target') {
    throw new Error(`expected a write-target intent, got ${intent.kind}`);
  }
  return intent.watts;
};

/**
 * Whether the trainer is left on a relief target by this tick: either the
 * player writes an eased one, or it writes nothing over the eased one it last
 * had acknowledged. Since #542 an unchanged target is not written again, so
 * "still eased" is usually a `hold` — and never a write of the full target.
 */
const leavesEased = (intent: PlayerIntent): boolean =>
  intent.kind === 'hold' || (intent.kind === 'write-target' && intent.eased);

/** A cadence history falling from `from` to `to` across the trend window. */
const falling = (from: number, to: number, endingAt: number): readonly CadenceReading[] => [
  { at: seconds(endingAt - 6), cadence: revolutionsPerMinute(from) },
  { at: seconds(endingAt), cadence: revolutionsPerMinute(to) },
];

describe('a workout does not run until it is started', () => {
  it('is idle, with no segment and nothing to write', () => {
    const state = player().state();
    expect(state.status).toBe('idle');
    expect(state.segment).toBeUndefined();
    expect(state.intent).toEqual({ kind: 'hold' });
  });

  it('ignores a tick before the start, rather than advancing an unstarted clock', () => {
    const subject = player();
    const state = subject.tick(seconds(1000));
    expect(state.status).toBe('idle');
    expect(state.elapsed).toBe(0);
    expect(state.intent).toEqual({ kind: 'hold' });
  });

  it('starts from zero however late in the day the clock says it is', () => {
    // The clock is a wall clock, not an offset: `start` anchors, it does not
    // adopt. A player that adopted `now` as its elapsed time would report an
    // hour-long workout as finished the moment it began.
    const state = player().start(seconds(86_400));
    expect(state.status).toBe('running');
    expect(state.elapsed).toBe(0);
  });
});

describe('a workout can start part way into its plan — #3616', () => {
  it('starts its clock at the chosen offset, and asks for that point’s target first', () => {
    // The second block, 60 s in: 1.0 of 250 W. Started at nought, the first
    // write would be the first block's 150 W.
    const subject = player();
    const started = subject.start(seconds(500), seconds(60));
    expect(started.elapsed).toBe(60);
    expect(started.segment?.block).toBe(1);
    const state = subject.tick(seconds(501));
    expect(state.elapsed).toBe(61);
    expect(wroteWatts(state.intent)).toBe(250);
  });

  it('asks for the target at a time inside a ramp, not the ramp’s start', () => {
    // 0.4 → 0.8 over 100 s; at 50 s that is 0.6 of 250 W.
    const ramp = expandWorkout(
      workout([
        {
          kind: 'ramp',
          seconds: seconds(100),
          from: thresholdShare(0.4),
          to: thresholdShare(0.8),
        },
      ]),
    );
    const subject = player(ramp);
    subject.start(seconds(0), seconds(50));
    expect(wroteWatts(subject.tick(seconds(0)).intent)).toBe(150);
  });

  it('keeps the offset through a pause and a resume', () => {
    const subject = player();
    subject.start(seconds(0), seconds(60));
    subject.tick(seconds(10));
    subject.pause(seconds(10));
    subject.resume(seconds(100));
    expect(subject.tick(seconds(105)).elapsed).toBe(75);
  });

  it('refuses a start at or past the end, before the start, or not a number, and stays idle', () => {
    const subject = player();
    for (const at of [120, 500, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => subject.start(seconds(0), at as Seconds)).toThrow(RangeError);
      expect(subject.state().status).toBe('idle');
    }
    // The last second of the plan is a start.
    expect(subject.start(seconds(0), seconds(119)).elapsed).toBe(119);
  });
});

describe('an interval has not begun until its target is acknowledged', () => {
  it('asks for the target of the segment it is in', () => {
    const subject = player();
    subject.start(seconds(100));
    const state = subject.tick(seconds(101));
    // 0.6 of 250 W.
    expect(wroteWatts(state.intent)).toBe(150);
    expect(state.pending).toBe(150);
  });

  it('asks for nothing more while the first ask is outstanding', () => {
    const subject = player();
    subject.start(seconds(100));
    subject.tick(seconds(101));
    // Far enough on to be in the second block, which wants a different number.
    const state = subject.tick(seconds(180));
    expect(state.intent).toEqual({ kind: 'hold' });
    expect(state.pending).toBe(150);
  });

  it('asks for the new segment as soon as the acknowledgement arrives', () => {
    const subject = player();
    subject.start(seconds(100));
    subject.tick(seconds(101));
    subject.acknowledge(watts(150));
    const state = subject.tick(seconds(180));
    // 1.0 of 250 W: the second block, and only now.
    expect(wroteWatts(state.intent)).toBe(250);
  });

  it('does not stop the clock while a target is pending', () => {
    // ⚠️ The counter-rule, and the one a reader is most likely to assume the
    // other way round. A machine that answers slowly does not lengthen the
    // interval: the rider is riding throughout.
    const subject = player();
    subject.start(seconds(100));
    subject.tick(seconds(101));
    const state = subject.tick(seconds(140));
    expect(state.elapsed).toBe(40);
    expect(state.segment?.startsAt).toBe(0);
  });

  it('reads a quantised acknowledgement as an answer, not as a change', () => {
    // ⚠️ The defect this test was written to find. `setTargetPower` quantises,
    // so a machine asked for 150 W answers 151 W. A player that compared the
    // next tick against the READBACK would see 0.604 where it wanted 0.6, call
    // that a change, and rewrite the same target on every tick forever. The
    // comparison is against what was asked.
    const subject = player();
    subject.start(seconds(100));
    subject.tick(seconds(101));
    subject.acknowledge(watts(151));
    const state = subject.tick(seconds(102));
    expect(state.intent).toEqual({ kind: 'hold' });
  });

  it('reports what the trainer holds beside what it was asked for', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(0));
    const state = subject.acknowledge(watts(151));
    expect(state.held).toBe(151);
    expect(state.pending).toBeUndefined();
  });

  it('forgets what the trainer held when a new workout starts', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(0));
    subject.acknowledge(watts(151));
    expect(subject.start(seconds(0)).held).toBeUndefined();
  });
});

describe('an acknowledged, unchanged target is written once — #542', () => {
  /**
   * Tick once a second from `from` to `to`, acknowledging every write at
   * exactly what was asked — the owner's trainer answered 200 W as 200 W — and
   * return what was written, in order.
   */
  const rideAcknowledging = (
    subject: ReturnType<typeof player>,
    from: number,
    to: number,
  ): number[] => {
    const written: number[] = [];
    for (let second = from; second <= to; second += 1) {
      const { intent } = subject.tick(seconds(second));
      if (intent.kind === 'write-target') {
        written.push(intent.watts);
        subject.acknowledge(intent.watts);
      }
    }
    return written;
  };

  it('writes a steady block once, however long it lasts', () => {
    // ⚠️ The defect #542 recorded on hardware: fourteen `05 C8 00` writes in
    // sixteen seconds, every one acknowledged. The refresh wrote this block
    // sixty times.
    const subject = player();
    subject.start(seconds(0));
    expect(rideAcknowledging(subject, 0, 59)).toEqual([150]);
  });

  it('writes the next block once as well, at its boundary', () => {
    const subject = player();
    subject.start(seconds(0));
    expect(rideAcknowledging(subject, 0, 119)).toEqual([150, 250]);
  });

  it('does not write a slow ramp again until the watts it rounds to move', () => {
    // 150 W to 160 W over 100 s: the share moves every tick, the watts every
    // ten seconds, and only the watts reach the wire.
    const subject = player(
      expandWorkout(
        workout([
          {
            kind: 'ramp',
            seconds: seconds(100),
            from: thresholdShare(0.6),
            to: thresholdShare(0.64),
          },
        ]),
      ),
    );
    subject.start(seconds(0));
    const written = rideAcknowledging(subject, 0, 99);
    expect(written).toHaveLength(new Set(written).size);
    expect(written[0]).toBe(150);
    expect(written.at(-1)).toBe(160);
  });
});

describe('a ramp is written as it climbs', () => {
  it('follows the interpolated target rather than the block it started in', () => {
    const timeline = expandWorkout(
      workout([
        {
          kind: 'ramp',
          seconds: seconds(100),
          from: thresholdShare(0.5),
          to: thresholdShare(1.5),
        },
      ]),
    );
    const subject = player(timeline);
    subject.start(seconds(0));
    expect(wroteWatts(subject.tick(seconds(0)).intent)).toBe(125);
    subject.acknowledge(watts(125));
    // Halfway up: 1.0 of threshold.
    expect(wroteWatts(subject.tick(seconds(50)).intent)).toBe(250);
  });
});

describe('a free ride releases the trainer rather than writing a small number', () => {
  it('releases inside a free-ride block', () => {
    const subject = player(expandWorkout(workout([freeRide(60), steady(60, 0.8)])));
    subject.start(seconds(0));
    const state = subject.tick(seconds(10));
    expect(state.intent.kind).toBe('release');
    expect(state.pending).toBeUndefined();
  });

  it('picks the target up again on the far side of it', () => {
    const subject = player(expandWorkout(workout([freeRide(60), steady(60, 0.8)])));
    subject.start(seconds(0));
    subject.tick(seconds(10));
    expect(wroteWatts(subject.tick(seconds(70)).intent)).toBe(200);
  });
});

describe('the ERG spiral is broken by easing the target, not by ending the interval', () => {
  it('holds the full target for a rider who is simply grinding', () => {
    // 60 rpm steadily is a choice, not a spiral, and interrupting it would be
    // the workout deciding the rider failed.
    const subject = player();
    subject.start(seconds(0));
    const steadyGrind: readonly CadenceReading[] = [
      { at: seconds(0), cadence: revolutionsPerMinute(62) },
      { at: seconds(6), cadence: revolutionsPerMinute(60) },
    ];
    const state = subject.tick(seconds(6), { cadence: steadyGrind });
    expect(wroteWatts(state.intent)).toBe(150);
    expect(state.intent).toMatchObject({ eased: false });
  });

  it('eases the target when cadence collapses under it', () => {
    const subject = player();
    subject.start(seconds(0));
    const state = subject.tick(seconds(10), { cadence: falling(70, 70 - COLLAPSE_RPM - 5, 10) });
    expect(wroteWatts(state.intent)).toBe(Math.round(250 * 0.6 * RELIEF_SHARE));
    expect(state.intent).toMatchObject({ eased: true, share: 0.6 });
  });

  it('reports the share the workout asked for beside the reduced watts', () => {
    // A screen showing "60%" beside an eased wattage is telling the truth about
    // both, which it could not do if the player collapsed them into one number.
    const subject = player();
    subject.start(seconds(0));
    const state = subject.tick(seconds(10), { cadence: falling(70, 45, 10) });
    if (state.intent.kind !== 'write-target') throw new Error('expected a write');
    expect(state.intent.share).toBe(0.6);
    expect(state.intent.watts).toBeLessThan(150);
  });

  it('releases entirely when the rider has stopped pedalling', () => {
    const subject = player();
    subject.start(seconds(0));
    const stopped: readonly CadenceReading[] = [
      { at: seconds(4), cadence: revolutionsPerMinute(30) },
      { at: seconds(10), cadence: revolutionsPerMinute(4) },
    ];
    const state = subject.tick(seconds(10), { cadence: stopped });
    expect(state.intent.kind).toBe('release');
    expect(state.pending).toBeUndefined();
  });

  it('reads the cadence history on the clock it was given, not on elapsed time', () => {
    // ⚠️ The defect this test was written to find, and every other case in
    // this file was blind to it: they all start at zero, where `now` and
    // `elapsed` are the same number. A caller whose clock is a wall clock — the
    // ride screen — stamps readings in the thousands while `elapsed` is in the
    // tens, so a player judging at `elapsed` finds an empty window on every
    // tick and the spiral rule never fires at all.
    const subject = player();
    const startedAt = 1_700_000_000;
    subject.start(seconds(startedAt));
    const collapsing: readonly CadenceReading[] = [
      { at: seconds(startedAt + 4), cadence: revolutionsPerMinute(70) },
      { at: seconds(startedAt + 10), cadence: revolutionsPerMinute(45) },
    ];
    const state = subject.tick(seconds(startedAt + 10), { cadence: collapsing });
    expect(state.intent).toMatchObject({ eased: true });
  });

  it('runs no spiral check at all when the trainer reports no cadence', () => {
    // A trainer with no cadence is a trainer, not a stalled rider. Treating
    // silence as a fault would ease every target on such a machine forever.
    const subject = player();
    subject.start(seconds(0));
    expect(wroteWatts(subject.tick(seconds(10)).intent)).toBe(150);
  });

  it('restores the full target once cadence has held for a whole trend window — #441', () => {
    // ⚠️ This used to restore the full target on the FIRST good reading, and a
    // reviewer who remembers that is reading the old file. The full target is
    // what caused the spiral, so putting it straight back flapped the target
    // under a rider who was already struggling (see the next case).
    const subject = player();
    subject.start(seconds(0));
    const eased = subject.tick(seconds(10), { cadence: falling(70, 45, 10) });
    subject.acknowledge(watts(wroteWatts(eased.intent)));
    const steadyAt = (from: number, to: number): readonly CadenceReading[] =>
      Array.from({ length: to - from + 1 }, (_, index) => ({
        at: seconds(from + index),
        cadence: revolutionsPerMinute(82),
      }));

    // Recovered, but not for a whole window yet: still eased.
    expect(leavesEased(subject.tick(seconds(20), { cadence: steadyAt(14, 20) }).intent)).toBe(true);
    expect(
      leavesEased(
        subject.tick(seconds(20 + TREND_WINDOW - 1), { cadence: steadyAt(20, 27) }).intent,
      ),
    ).toBe(true);

    // A whole window of `holding`: the full target, and only now.
    const state = subject.tick(seconds(20 + TREND_WINDOW), { cadence: steadyAt(21, 28) });
    expect(wroteWatts(state.intent)).toBe(150);
    expect(state.intent).toMatchObject({ eased: false });
  });

  it('does not flap the target when cadence hovers either side of the stalling line — #441', () => {
    // 48 rpm is `spiralling` (below 50), 52 rpm a moment later is `holding` by
    // the verdict alone. Without the latch that is full → eased → full → eased
    // at 1 Hz. With it, the target stays eased the whole time — and since #542
    // an eased target that has not changed is written once, not every second.
    const subject = player();
    subject.start(seconds(0));
    const written: boolean[] = [];
    for (let second = 10; second <= 30; second += 1) {
      const cadence = second % 2 === 0 ? 48 : 52;
      const state = subject.tick(seconds(second), {
        cadence: [
          { at: seconds(second - 1), cadence: revolutionsPerMinute(cadence) },
          { at: seconds(second), cadence: revolutionsPerMinute(cadence) },
        ],
      });
      if (state.intent.kind === 'write-target') {
        written.push(state.intent.eased);
        subject.acknowledge(state.intent.watts);
      }
    }
    expect(written).toEqual([true]);
  });

  it('never eases a rider grinding low on purpose who has not spiralled', () => {
    // The latch is set by a verdict and by nothing else, so `assessErgCadence`
    // stays the one judge of a spiral — a steady 55 rpm is not one.
    const subject = player();
    subject.start(seconds(0));
    const grinding: readonly CadenceReading[] = [
      { at: seconds(4), cadence: revolutionsPerMinute(56) },
      { at: seconds(10), cadence: revolutionsPerMinute(55) },
    ];
    expect(subject.tick(seconds(10), { cadence: grinding }).intent).toMatchObject({
      eased: false,
    });
  });

  // PR #444's review: the latch outlives a free-ride block and a pause, and
  // that was neither written down nor tested. It is a decision now — see the
  // module note §"A rescue survives a free ride and a pause" — so it is pinned.
  const steadyCadence = (from: number, to: number): readonly CadenceReading[] =>
    Array.from({ length: to - from + 1 }, (_, index) => ({
      at: seconds(from + index),
      cadence: revolutionsPerMinute(82),
    }));

  it('carries a rescue across a free-ride block: the next target starts eased — #441', () => {
    const subject = player(
      expandWorkout(workout([steady(20, 0.6), freeRide(30), steady(60, 0.6)])),
    );
    subject.start(seconds(0));
    const eased = subject.tick(seconds(10), { cadence: falling(70, 45, 10) });
    expect(eased.intent).toMatchObject({ eased: true });
    subject.acknowledge(watts(wroteWatts(eased.intent)));

    expect(subject.tick(seconds(30), { cadence: steadyCadence(23, 30) }).intent.kind).toBe(
      'release',
    );

    // The next ERG block, with a rested rider at 82 rpm: still the relief
    // target, for one whole trend window, and then the full one.
    const resumed = subject.tick(seconds(55), { cadence: steadyCadence(48, 55) });
    expect(resumed.intent).toMatchObject({ eased: true, share: 0.6 });
    expect(wroteWatts(resumed.intent)).toBe(Math.round(150 * RELIEF_SHARE));
    subject.acknowledge(watts(wroteWatts(resumed.intent)));
    const recovered = subject.tick(seconds(55 + TREND_WINDOW), {
      cadence: steadyCadence(56, 55 + TREND_WINDOW),
    });
    expect(recovered.intent).toMatchObject({ eased: false });
    expect(wroteWatts(recovered.intent)).toBe(150);
  });

  it('carries a rescue across a pause: the target that comes back on resume is eased — #441', () => {
    const subject = player(expandWorkout(workout([steady(600, 0.6)])));
    subject.start(seconds(0));
    const eased = subject.tick(seconds(10), { cadence: falling(70, 45, 10) });
    subject.acknowledge(watts(wroteWatts(eased.intent)));
    subject.pause(seconds(12));
    subject.resume(seconds(100));

    const resumed = subject.tick(seconds(100), { cadence: steadyCadence(93, 100) });
    expect(resumed.intent).toMatchObject({ eased: true });
    subject.acknowledge(watts(wroteWatts(resumed.intent)));
    expect(
      subject.tick(seconds(100 + TREND_WINDOW), { cadence: steadyCadence(101, 100 + TREND_WINDOW) })
        .intent,
    ).toMatchObject({ eased: false });
  });

  it('steps back up from a stall: floor, then relief, then the full target — #441', () => {
    const subject = player();
    subject.start(seconds(0));
    const stall = subject.tick(seconds(10), {
      cadence: [
        { at: seconds(4), cadence: revolutionsPerMinute(30) },
        { at: seconds(10), cadence: revolutionsPerMinute(4) },
      ],
    });
    // The caller writes the machine's own lowest target for this.
    expect(stall.intent.kind).toBe('release');

    // Pedalling again, at 35 rpm: the relief target, not the full one.
    const restarting = subject.tick(seconds(14), {
      cadence: [
        { at: seconds(10), cadence: revolutionsPerMinute(4) },
        { at: seconds(14), cadence: revolutionsPerMinute(35) },
      ],
    });
    expect(restarting.intent).toMatchObject({ eased: true });
    subject.acknowledge(watts(wroteWatts(restarting.intent)));

    // Steady at 80 rpm from 15 s: eased until a whole window has passed.
    const steady80 = (at: number): readonly CadenceReading[] => [
      { at: seconds(at - 1), cadence: revolutionsPerMinute(80) },
      { at: seconds(at), cadence: revolutionsPerMinute(80) },
    ];
    // The window still holds the 35 rpm reading at 15-21 s, so `spiralling`
    // (below 50) or `holding` — either way the latch keeps it eased.
    const stillEased = subject.tick(seconds(24), { cadence: steady80(24) });
    expect(leavesEased(stillEased.intent)).toBe(true);
    if (stillEased.intent.kind === 'write-target') {
      subject.acknowledge(stillEased.intent.watts);
    }
    expect(
      wroteWatts(
        subject.tick(seconds(24 + TREND_WINDOW), { cadence: steady80(24 + TREND_WINDOW) }).intent,
      ),
    ).toBe(150);
  });
});

describe('the rescue says why it is holding the target down, on every tick — #585', () => {
  const stalledAt = (at: number): readonly CadenceReading[] => [
    { at: seconds(at - 6), cadence: revolutionsPerMinute(30) },
    { at: seconds(at), cadence: revolutionsPerMinute(4) },
  ];

  it('carries no rescue while the workout’s own target stands', () => {
    const subject = player();
    subject.start(seconds(0));
    expect(subject.state().rescue).toBeUndefined();
    expect(subject.tick(seconds(1)).rescue).toBeUndefined();
  });

  it('keeps the relief’s reason on the ticks that write nothing — the `hold` ticks', () => {
    // The defect #585 is about: the intent is `write-target` for ONE tick and
    // `hold` afterwards, and `hold` has no reason in it.
    const subject = player();
    subject.start(seconds(0));
    const eased = subject.tick(seconds(10), { cadence: falling(70, 45, 10) });
    expect(eased.rescue).toMatchObject({ kind: 'relief' });
    const reason = eased.rescue?.reason;
    expect(reason).toBeDefined();
    subject.acknowledge(watts(wroteWatts(eased.intent)));
    const holding = subject.tick(seconds(11), { cadence: falling(70, 45, 11) });
    expect(holding.intent.kind).toBe('hold');
    expect(holding.rescue).toEqual(eased.rescue);
    // …and while a write is still outstanding, too.
    const other = player();
    other.start(seconds(0));
    other.tick(seconds(10), { cadence: falling(70, 45, 10) });
    const pending = other.tick(seconds(11), { cadence: falling(70, 45, 11) });
    expect(pending.pending).toBeDefined();
    expect(pending.rescue?.reason).toBe(reason);
  });

  it('says the stall at the floor, and the silent sensor once the cadence goes quiet', () => {
    const subject = player();
    subject.start(seconds(0));
    const stalled = subject.tick(seconds(10), { cadence: stalledAt(10) });
    expect(stalled.rescue).toMatchObject({ kind: 'floor' });
    expect(stalled.rescue?.reason).toBe(stalled.intent.kind === 'release' && stalled.intent.reason);
    // Every reading ages out of the window: the sensor has gone quiet.
    const silent = subject.tick(seconds(10 + TREND_WINDOW + 1), { cadence: stalledAt(10) });
    expect(silent.rescue).toEqual({ kind: 'floor', reason: CADENCE_SILENT_REASON });
  });

  it('says it is recovering, and then clears once cadence has held for a whole window', () => {
    const subject = player();
    subject.start(seconds(0));
    const eased = subject.tick(seconds(10), { cadence: falling(70, 45, 10) });
    subject.acknowledge(watts(wroteWatts(eased.intent)));
    const steady80 = (at: number): readonly CadenceReading[] => [
      { at: seconds(at - 1), cadence: revolutionsPerMinute(80) },
      { at: seconds(at), cadence: revolutionsPerMinute(80) },
    ];
    expect(subject.tick(seconds(20), { cadence: steady80(20) }).rescue).toEqual({
      kind: 'relief',
      share: RELIEF_SHARE,
      reason: RECOVERING_REASON,
    });
    const back = subject.tick(seconds(20 + TREND_WINDOW), { cadence: steady80(20 + TREND_WINDOW) });
    expect(back.intent).toMatchObject({ eased: false });
    expect(back.rescue).toBeUndefined();
  });

  it('is cleared by a pause, a lost link, a free-ride block, the end and a new start', () => {
    const eased = () => {
      const subject = player(expandWorkout(workout([steady(20, 0.6), freeRide(20)])));
      subject.start(seconds(0));
      expect(subject.tick(seconds(10), { cadence: stalledAt(10) }).rescue).toBeDefined();
      return subject;
    };
    expect(eased().pause(seconds(11)).rescue).toBeUndefined();
    expect(eased().linkLost(seconds(11)).rescue).toBeUndefined();
    expect(eased().stop().rescue).toBeUndefined();
    expect(eased().start(seconds(50)).rescue).toBeUndefined();
    expect(eased().tick(seconds(25), { cadence: stalledAt(25) }).rescue).toBeUndefined();
    expect(eased().tick(seconds(45), { cadence: stalledAt(45) }).rescue).toBeUndefined();
  });
});

describe('a target the trainer no longer holds is written again, though unchanged — #542', () => {
  // Since #542 an unchanged target is not rewritten. Each case here is one
  // where the target is unchanged from what was last ASKED but the trainer has
  // since been put somewhere else, so skipping it would leave the rider there.

  it('rewrites the relief after a stall, because the stall put the trainer at its floor', () => {
    const subject = player();
    subject.start(seconds(0));
    // A collapse: the relief target, written and acknowledged.
    const eased = subject.tick(seconds(10), { cadence: falling(70, 45, 10) });
    const relief = wroteWatts(eased.intent);
    subject.acknowledge(watts(relief));

    // A stall: the caller writes the machine's floor over the relief.
    const stall = subject.tick(seconds(20), {
      cadence: [
        { at: seconds(14), cadence: revolutionsPerMinute(30) },
        { at: seconds(20), cadence: revolutionsPerMinute(4) },
      ],
    });
    expect(stall.intent.kind).toBe('release');

    // Pedalling again: the SAME relief number, and it has to go back on.
    const restarting = subject.tick(seconds(24), {
      cadence: [
        { at: seconds(20), cadence: revolutionsPerMinute(4) },
        { at: seconds(24), cadence: revolutionsPerMinute(35) },
      ],
    });
    expect(wroteWatts(restarting.intent)).toBe(relief);
  });

  it('writes the first target of a restarted workout even when it is the last one asked', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(0));
    subject.acknowledge(watts(150));
    subject.start(seconds(100));
    expect(wroteWatts(subject.tick(seconds(100)).intent)).toBe(150);
  });
});

describe('a failed write is retried rather than forgotten', () => {
  it('asks again on the next tick, for the same unchanged target', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(0));
    subject.writeFailed();
    // Nothing has changed, so only the forgotten ask can explain a write.
    expect(wroteWatts(subject.tick(seconds(1)).intent)).toBe(150);
  });

  it('clears the pending target, so the player is not wedged', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(0));
    expect(subject.writeFailed().pending).toBeUndefined();
  });
});

describe('with no cadence heard, the spiral rule reads power — #3620', () => {
  /** The ride's stale limit, as `apps/web/src/ride/metrics.ts` has it. */
  const SILENT_AFTER = seconds(3);
  /** What the caller writes for a `release`: the machine's lowest target. */
  const FLOOR = 25;
  /** A wall clock, so nothing here passes for starting at zero. */
  const T0 = 1_700_000_000;

  interface Ridden {
    readonly at: number;
    readonly intent: PlayerIntent;
    readonly rescue: ReturnType<ReturnType<typeof player>['state']>['rescue'];
  }

  /**
   * Ride `subject` a second at a time from `from` to `to` (offsets from T0).
   * The trainer answers every write at once, and reports `measured(at,
   * holding)` — `undefined` for a second it sent nothing.
   */
  const ride = (
    subject: ReturnType<typeof player>,
    readings: PowerReading[],
    from: number,
    to: number,
    measured: (at: number, holding: number | undefined) => number | undefined,
    cadence?: (at: number) => readonly CadenceReading[],
  ): Ridden[] => {
    const ridden: Ridden[] = [];
    for (let at = from; at <= to; at += 1) {
      const value = measured(at, holding.get(subject));
      if (value !== undefined) {
        readings.push({ at: seconds(T0 + at), power: watts(value) });
      }
      // As the session hands it over: no power until some has been heard.
      const state = subject.tick(seconds(T0 + at), {
        ...(readings.length === 0 ? {} : { power: { readings, silentAfter: SILENT_AFTER } }),
        ...(cadence === undefined ? {} : { cadence: cadence(at) }),
      });
      if (state.intent.kind === 'write-target') {
        holding.set(subject, state.intent.watts);
        subject.acknowledge(state.intent.watts);
      } else if (state.intent.kind === 'release') {
        holding.set(subject, FLOOR);
      }
      ridden.push({ at, intent: state.intent, rescue: state.rescue });
    }
    return ridden;
  };
  const holding = new WeakMap<object, number>();

  const writes = (ridden: readonly Ridden[]) =>
    ridden.flatMap(({ at, intent }) => (intent.kind === 'write-target' ? [{ at, intent }] : []));

  /** One steady block of `share` × 250 W, ten minutes long. */
  const oneBlock = (share = 1.0) => player(expandWorkout(workout([steady(600, share)])));

  it('eases the target when power falls under half of it for five seconds', () => {
    const subject = oneBlock();
    subject.start(seconds(T0));
    const readings: PowerReading[] = [];
    // At the target for 20 s; then the rider cannot turn the pedals against it.
    const ridden = ride(subject, readings, 0, 40, (at, held) => (at <= 20 ? held : 100));
    const eased = writes(ridden).filter(({ intent }) => intent.eased);
    expect(eased.length).toBeGreaterThan(0);
    const first = eased[0];
    expect(first?.intent).toMatchObject({ watts: Math.round(250 * RELIEF_SHARE), share: 1.0 });
    // Not before the readings have been under the line for the whole five seconds.
    expect(first?.at).toBe(20 + 1 + LOW_POWER_SECONDS);
    expect(ridden.find(({ at }) => at === first?.at)?.rescue?.reason).toBe(LOW_POWER_REASON);
  });

  it('keeps the relief on while power stays under half of the block’s own target', () => {
    // 100 W under the 167 W relief is still a rider losing a 250 W block.
    // Judged against the relief, they would be handed the 250 W back.
    const subject = oneBlock();
    subject.start(seconds(T0));
    const ridden = ride(subject, [], 0, 80, (at, held) => (at <= 20 ? held : 100));
    const after = writes(ridden).filter(({ at }) => at > 20);
    expect(after.map(({ intent }) => intent.watts)).toStrictEqual([Math.round(250 * RELIEF_SHARE)]);
    expect(
      ridden.filter(({ at }) => at >= 26).every(({ rescue }) => rescue?.kind === 'relief'),
    ).toBe(true);
  });

  it('does not judge a target the caller keeps asking for again, as a ramp after a reconnect does', () => {
    // The session holds the trainer under the block's target for ten
    // seconds and tells the player each ask did not land (`writeFailed`), so
    // it asks again every tick. Power is low because the TRAINER is held low.
    const subject = oneBlock();
    subject.start(seconds(T0));
    const readings: PowerReading[] = [];
    for (let at = 0; at <= 12; at += 1) {
      readings.push({ at: seconds(T0 + at), power: watts(30) });
      const state = subject.tick(seconds(T0 + at), {
        power: { readings, silentAfter: SILENT_AFTER },
      });
      expect(state.rescue).toBeUndefined();
      subject.writeFailed();
    }
  });

  /** Each second at `low` W, and each ask withdrawn before the trainer had it. */
  const waiting = (subject: ReturnType<typeof player>, until: number, low: number) => {
    const readings: PowerReading[] = [];
    const states = [];
    for (let at = 0; at <= until; at += 1) {
      readings.push({ at: seconds(T0 + at), power: watts(low) });
      subject.notSent();
      states.push(
        subject.tick(seconds(T0 + at), { power: { readings, silentAfter: SILENT_AFTER } }),
      );
    }
    return states;
  };

  it('goes on judging a target that waits to be sent and is asked for afresh each second', () => {
    const subject = oneBlock();
    subject.start(seconds(T0));
    const states = waiting(subject, 12, 30);
    const first = states.findIndex(({ rescue }) => rescue !== undefined);
    expect(first).toBe(LOW_POWER_SECONDS);
    // Asked for every second, what it asks for now.
    expect(states.every(({ intent }) => intent.kind === 'write-target')).toBe(true);
    expect(states[first]?.intent).toMatchObject({ watts: Math.round(250 * RELIEF_SHARE) });
    expect(states.at(-1)?.intent).toMatchObject({ watts: Math.round(250 * RELIEF_SHARE) });
  });

  it('counts on over a target never sent for the next ask alone', () => {
    const subject = oneBlock();
    subject.start(seconds(T0));
    const readings: PowerReading[] = [];
    subject.notSent();
    for (let at = 0; at <= 12; at += 1) {
      readings.push({ at: seconds(T0 + at), power: watts(30) });
      const state = subject.tick(seconds(T0 + at), {
        power: { readings, silentAfter: SILENT_AFTER },
      });
      expect(state.rescue).toBeUndefined();
      // Withdrawn once; from then on the trainer itself does not take it.
      if (at === 0) subject.notSent();
      else subject.writeFailed();
    }
  });

  it('asks for the next block’s target where the one before it was never sent', () => {
    const subject = player(expandWorkout(workout([steady(5, 1), steady(600, 0.4)])));
    subject.start(seconds(T0));
    const states = waiting(subject, 6, 200);
    expect(states[4]?.intent).toMatchObject({ kind: 'write-target', watts: 250 });
    expect(states[5]?.intent).toMatchObject({ kind: 'write-target', watts: 100 });
  });

  it('eases to the floor when power falls to nothing', () => {
    const subject = oneBlock();
    subject.start(seconds(T0));
    const ridden = ride(subject, [], 0, 40, (at, held) => (at <= 20 ? held : 0));
    const released = ridden.find(({ intent }) => intent.kind === 'release');
    expect(released?.intent).toEqual({ kind: 'release', reason: NO_POWER_REASON });
    expect(released?.rescue).toEqual({ kind: 'floor', reason: NO_POWER_REASON });
  });

  it('changes nothing while cadence is heard', () => {
    const subject = oneBlock();
    subject.start(seconds(T0));
    const steady90 = (at: number): readonly CadenceReading[] => [
      { at: seconds(T0 + at - 1), cadence: revolutionsPerMinute(90) },
      { at: seconds(T0 + at), cadence: revolutionsPerMinute(90) },
    ];
    // Power reads nought for half a minute, and then stops altogether.
    const ridden = ride(subject, [], 0, 60, (at) => (at <= 30 ? 0 : undefined), steady90);
    expect(writes(ridden).map(({ intent }) => intent)).toEqual([
      { kind: 'write-target', watts: 250, share: 1.0, eased: false },
    ]);
    expect(ridden.every(({ rescue }) => rescue === undefined)).toBe(true);
  });

  it('eases to the floor and says why when the trainer goes quiet past the stale limit', () => {
    // No pause comes: the rider switched auto-pause off, or something else
    // is still reporting movement. The player eases on its own.
    const subject = oneBlock();
    subject.start(seconds(T0));
    const ridden = ride(subject, [], 0, 30, (at, held) => (at <= 10 ? held : undefined));
    const released = ridden.find(({ intent }) => intent.kind === 'release');
    expect(released?.at).toBe(10 + SILENT_AFTER + 1);
    expect(released?.intent).toEqual({ kind: 'release', reason: TRAINER_SILENT_REASON });
    // …and says so on every tick it lasts, writing nothing more.
    const after = ridden.filter(({ at }) => at > 10 + SILENT_AFTER);
    expect(after.every(({ rescue }) => rescue?.kind === 'floor')).toBe(true);
    expect(writes(after)).toEqual([]);
  });

  it('judges nothing in a free-ride block, nor what was pedalled there against the next target', () => {
    const subject = player(
      expandWorkout(workout([steady(30, 1.0), freeRide(30), steady(60, 1.0)])),
    );
    subject.start(seconds(T0));
    // Easy pedalling through the free ride, at the target either side of it.
    const ridden = ride(subject, [], 0, 70, (at, held) => (at > 30 && at <= 60 ? 40 : held));
    const free = ridden.filter(({ at }) => at >= 30 && at < 60);
    expect(free.every(({ intent }) => intent.kind === 'release')).toBe(true);
    expect(free.every(({ rescue }) => rescue === undefined)).toBe(true);
    const next = writes(ridden).filter(({ at }) => at >= 60);
    expect(next.map(({ intent }) => intent.eased)).toEqual([false]);
  });

  it('does not judge power pedalled while paused against the target on resume', () => {
    const subject = oneBlock();
    subject.start(seconds(T0));
    const readings: PowerReading[] = [];
    ride(subject, readings, 0, 10, (_at, held) => held);
    subject.pause(seconds(T0 + 10));
    // The trainer reports nought for the pause, which no tick judges.
    for (let at = 11; at <= 30; at += 1) {
      readings.push({ at: seconds(T0 + at), power: watts(0) });
    }
    subject.resume(seconds(T0 + 30));
    // The trainer takes three seconds to come back up from its floor.
    const ridden = ride(subject, readings, 31, 50, (at, held) => (at < 34 ? 0 : held));
    expect(writes(ridden).map(({ intent }) => intent)).toEqual([
      { kind: 'write-target', watts: 250, share: 1.0, eased: false },
    ]);
    expect(ridden.every(({ intent }) => intent.kind !== 'release')).toBe(true);
  });

  it('gives a trainer time to reach a target that more than doubles', () => {
    const subject = player(expandWorkout(workout([steady(30, 0.4), steady(60, 1.0)])));
    subject.start(seconds(T0));
    // 100 W, then 250 W at 30 s, which the trainer reaches three seconds later.
    let reached = 0;
    const ridden = ride(subject, [], 0, 60, (at, held) => {
      if (held === 250 && reached === 0) reached = at + 3;
      return held === 250 && at < reached ? 100 : held;
    });
    expect(writes(ridden).every(({ intent }) => !intent.eased)).toBe(true);
    expect(ridden.every(({ rescue }) => rescue === undefined)).toBe(true);
  });

  it('never writes a target above the one in force, through every rescue power can start', () => {
    // A rider who fades, stops, comes back, and fades again across two
    // blocks, with the trainer going quiet once: every write is at most the
    // block's own target, and the ride reaches a relief and the floor.
    const subject = player(expandWorkout(workout([steady(90, 0.8), steady(120, 1.0)])));
    subject.start(seconds(T0));
    const capacity = (at: number): number | undefined => {
      if (at > 20 && at <= 30) return 60; // fading
      if (at > 40 && at <= 50) return 0; // stopped
      if (at > 70 && at <= 75) return undefined; // the trainer goes quiet
      if (at > 120 && at <= 135) return 90; // fading in the harder block
      return 1000;
    };
    const ridden = ride(subject, [], 0, 200, (at, held) => {
      const can = capacity(at);
      return can === undefined ? undefined : Math.min(can, held ?? can);
    });
    const written = writes(ridden);
    expect(written.some(({ intent }) => intent.eased)).toBe(true);
    expect(ridden.some(({ intent }) => intent.kind === 'release')).toBe(true);
    for (const { intent } of written) {
      expect(intent.watts).toBeLessThanOrEqual(targetWattsOf(THRESHOLD, intent.share));
    }
    // And every block ends on its own target again once the rider holds it.
    expect(written.at(-1)?.intent).toMatchObject({ watts: 250, eased: false });
  });
});

describe('a trainer disconnect pauses the workout and preserves it', () => {
  it('keeps the elapsed time it had reached', () => {
    const subject = player();
    subject.start(seconds(100));
    subject.tick(seconds(130));
    const state = subject.linkLost(seconds(140));
    expect(state.status).toBe('paused');
    expect(state.elapsed).toBe(40);
  });

  it('says what happened, in words a rider can act on', () => {
    const subject = player();
    subject.start(seconds(0));
    const state = subject.linkLost(seconds(10));
    if (state.intent.kind !== 'release') throw new Error('expected a release');
    expect(state.intent.reason).toContain('paused');
    expect(state.intent.reason).toContain('Nothing has been lost');
  });

  it('does not advance while the link is down', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.linkLost(seconds(10));
    expect(subject.tick(seconds(600)).elapsed).toBe(10);
  });

  it('resumes from where it stopped rather than from the wall clock', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.linkLost(seconds(10));
    subject.resume(seconds(600));
    expect(subject.tick(seconds(605)).elapsed).toBe(15);
  });

  it('clears an outstanding write, so a reconnection is not waiting on a dead one', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(0));
    expect(subject.linkLost(seconds(10)).pending).toBeUndefined();
  });

  it('does not resurrect a finished workout', () => {
    const subject = player();
    subject.stop();
    expect(subject.linkLost(seconds(10)).status).toBe('finished');
  });
});

describe('pausing and resuming', () => {
  it('excludes the paused stretch from elapsed time', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.pause(seconds(20));
    subject.resume(seconds(300));
    expect(subject.tick(seconds(310)).elapsed).toBe(30);
  });

  it('writes the unchanged target again on resume, because the pause eased it', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(0));
    subject.acknowledge(watts(150));
    subject.pause(seconds(1));
    subject.resume(seconds(500));
    // A rider pressing resume should feel the trainer pick up; the target is
    // the one acknowledged before the pause, so only the cleared bookkeeping
    // can explain this write.
    expect(wroteWatts(subject.tick(seconds(500)).intent)).toBe(150);
  });

  it('releases the trainer while paused', () => {
    const subject = player();
    subject.start(seconds(0));
    expect(subject.pause(seconds(5)).intent.kind).toBe('release');
  });

  it('reports no segment while paused, because nothing is being ridden', () => {
    const subject = player();
    subject.start(seconds(0));
    expect(subject.pause(seconds(5)).segment).toBeUndefined();
  });

  it('ignores a pause when nothing is running', () => {
    const subject = player();
    expect(subject.pause(seconds(5)).status).toBe('idle');
  });

  it('ignores a resume of a workout that is already running', () => {
    // ⚠️ Asserted through the CLOCK rather than the status, because the status
    // is `running` either way and a test reading it cannot tell the guard from
    // its absence. A resume that fell through would rebase the offset onto the
    // instant it was called, so a stray resume — a double-tapped button, a
    // reconnection racing a resume — would quietly hand the rider back time
    // they had already ridden.
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(10));
    subject.resume(seconds(1000));
    expect(subject.tick(seconds(1010)).elapsed).toBe(1010);
  });

  it('does not restart a workout that has finished', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(10));
    subject.stop();
    expect(subject.resume(seconds(20)).status).toBe('finished');
  });
});

describe('a suspended app stops the clock and writes nothing — #3842', () => {
  // ⚠️ Trainer control (CLAUDE.md §6). Nothing ticked from `from` to `now`, so
  // the trainer held the last target; the clock must not run on through that.

  it('stops the clock for the gap, and runs it on from the end of the gap', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(30));
    subject.suspended(seconds(30), seconds(210));
    expect(subject.tick(seconds(210)).elapsed).toBe(30);
    expect(subject.tick(seconds(215)).elapsed).toBe(35);
  });

  it('asks for nothing on the first tick back: the trainer still holds the target', () => {
    const subject = player();
    subject.start(seconds(0));
    expect(wroteWatts(subject.tick(seconds(0)).intent)).toBe(150);
    subject.acknowledge(watts(150));
    subject.tick(seconds(30));
    subject.suspended(seconds(30), seconds(210));
    // The control is the clock that ran on: 210 s is in the 250 W block. And
    // unlike a resume, an unchanged target is not written again.
    const back = subject.tick(seconds(210));
    expect(back.intent.kind).toBe('hold');
    expect(back.segment?.block).toBe(0);
  });

  it('never winds the clock back across a resume inside the gap', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(10));
    subject.pause(seconds(10));
    subject.resume(seconds(100));
    // Running again from 100 s; only 100 s to 150 s is a gap it ran for.
    subject.suspended(seconds(10), seconds(150));
    expect(subject.tick(seconds(150)).elapsed).toBe(10);
    expect(subject.tick(seconds(160)).elapsed).toBe(20);
  });

  it('does nothing to a paused workout, whose clock is already stopped', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.pause(seconds(20));
    subject.suspended(seconds(20), seconds(200));
    subject.resume(seconds(300));
    expect(subject.tick(seconds(310)).elapsed).toBe(30);
  });
});

describe('the end of the workout', () => {
  it('finishes at the total length, not one tick after it', () => {
    const subject = player();
    subject.start(seconds(0));
    const state = subject.tick(seconds(120));
    expect(state.status).toBe('finished');
    expect(state.intent).toEqual({ kind: 'finished' });
  });

  it('drops an outstanding target when it finishes', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(119));
    const state = subject.tick(seconds(120));
    expect(state.pending).toBeUndefined();
  });

  it('stays finished however long the ticks keep coming', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(200));
    const state = subject.tick(seconds(400));
    expect(state.status).toBe('finished');
    expect(state.elapsed).toBe(200);
  });

  it('can be ended deliberately mid-ride', () => {
    const subject = player();
    subject.start(seconds(0));
    subject.tick(seconds(10));
    const state = subject.stop();
    expect(state.status).toBe('finished');
    expect(state.pending).toBeUndefined();
    expect(state.intent).toEqual({ kind: 'finished' });
  });
});

describe('the target does not depend on how the rider got there', () => {
  it('writes the same number after a pause as it would have without one', () => {
    // The bug a timeline exists to make impossible, asserted through the player
    // that would exhibit it: `targetAt` takes no state, so a scrubbed or
    // interrupted workout cannot drift from a clean one.
    const timeline = expandWorkout(
      workout([
        { kind: 'ramp', seconds: seconds(100), from: thresholdShare(0.5), to: thresholdShare(1.5) },
      ]),
    );

    const clean = player(timeline);
    clean.start(seconds(0));
    const straight = wroteWatts(clean.tick(seconds(40)).intent);

    const interrupted = player(timeline);
    interrupted.start(seconds(0));
    interrupted.tick(seconds(10));
    interrupted.acknowledge(watts(1));
    interrupted.pause(seconds(20));
    interrupted.resume(seconds(900));
    const afterPause = wroteWatts(interrupted.tick(seconds(920)).intent);

    expect(afterPause).toBe(straight);
  });
});

describe('the elapsed clock is reported in seconds', () => {
  it('hands back a Seconds, not a bare number', () => {
    const subject = player();
    subject.start(seconds(0));
    const elapsed: Seconds = subject.tick(seconds(7)).elapsed;
    expect(elapsed).toBe(7);
  });
});

describe('a plan revision is read at the next block boundary — #1244, ADR 0048 D-2', () => {
  /** Three blocks: the one ridden, the one a revision changes, and a last one. */
  const three = (middle: WorkoutBlock = steady(60, 1.0)) =>
    expandWorkout(workout([steady(60, 0.6), middle, steady(60, 0.5)]));

  /** A player twenty seconds into the first block, its target acknowledged. */
  const riding = () => {
    const p = player(three());
    p.start(seconds(0));
    p.acknowledge(watts(wroteWatts(p.tick(seconds(1)).intent)));
    p.tick(seconds(20));
    return p;
  };

  it('writes nothing, and changes nothing, in the block being ridden', () => {
    const p = riding();
    expect(p.revise(three(steady(60, 0.8)))).toBe(true);
    // Every tick to the last second of the block: no ask at all.
    for (let at = 21; at < 60; at += 1) {
      expect(p.tick(seconds(at)).intent.kind).toBe('hold');
    }
    expect(p.plan().riding.segments[1]?.from).toBe(1.0);
    expect(p.plan().waiting?.segments[1]?.from).toBe(0.8);
  });

  it('asks for the revised target at the boundary, and the revision is then the plan', () => {
    const p = riding();
    p.revise(three(steady(60, 0.8)));
    expect(wroteWatts(p.tick(seconds(60)).intent)).toBe(200);
    expect(p.plan().riding.segments[1]?.from).toBe(0.8);
    expect(p.plan().waiting).toBeUndefined();
  });

  it('rides the plan it had when the revision is dropped before the boundary', () => {
    const p = riding();
    p.revise(three(steady(60, 0.8)));
    expect(p.keepPlan()).toBe(true);
    expect(p.plan().waiting).toBeUndefined();
    expect(wroteWatts(p.tick(seconds(60)).intent)).toBe(250);
    // And there is nothing left to drop.
    expect(p.keepPlan()).toBe(false);
  });

  it('refuses a revision that changes the block being ridden', () => {
    const p = riding();
    const changed = expandWorkout(workout([steady(60, 0.9), steady(60, 1.0), steady(60, 0.5)]));
    expect(p.revise(changed)).toBe(false);
    expect(p.plan().waiting).toBeUndefined();
    for (let at = 21; at < 60; at += 1) {
      expect(p.tick(seconds(at)).intent.kind).toBe('hold');
    }
    expect(wroteWatts(p.tick(seconds(60)).intent)).toBe(250);
  });

  it('refuses a revision that moves the end of the block being ridden', () => {
    const p = riding();
    const shorter = expandWorkout(workout([steady(30, 0.6), steady(60, 1.0), steady(60, 0.5)]));
    const longer = expandWorkout(workout([steady(90, 0.6), steady(60, 1.0), steady(60, 0.5)]));
    expect(p.revise(shorter)).toBe(false);
    expect(p.revise(longer)).toBe(false);
  });

  it('refuses a revision that changes a block already ridden', () => {
    const p = player(three());
    p.start(seconds(0));
    p.tick(seconds(70));
    const changed = expandWorkout(workout([steady(60, 0.7), steady(60, 1.0), steady(60, 0.5)]));
    expect(p.revise(changed)).toBe(false);
  });

  it('waits for the end of an intervals block, not of the interval being ridden', () => {
    const intervals: WorkoutBlock = {
      kind: 'intervals',
      repeats: 2,
      hardSeconds: seconds(30),
      hardTarget: thresholdShare(1.0),
      easySeconds: seconds(30),
      easyTarget: thresholdShare(0.5),
    };
    const plan = (last: number) => expandWorkout(workout([intervals, steady(60, last)]));
    const p = player(plan(0.6));
    p.start(seconds(0));
    p.tick(seconds(10));
    expect(p.revise(plan(0.8))).toBe(true);
    // The interval being ridden ends at 30 s; the block ends at 120 s.
    p.tick(seconds(31));
    expect(p.plan().waiting).toBeDefined();
    p.tick(seconds(119));
    expect(p.plan().waiting).toBeDefined();
    p.acknowledge(watts(125));
    expect(wroteWatts(p.tick(seconds(120)).intent)).toBe(200);
  });

  describe('a hold block being ridden', () => {
    const hold = (low: number, high: number, ceiling = 0.8): WorkoutBlock => ({
      kind: 'heart-rate-hold',
      seconds: seconds(600),
      range: { low: beatsPerMinute(low), high: beatsPerMinute(high) },
      startShare: thresholdShare(0.5),
      ceilingShare: thresholdShare(ceiling),
    });
    const plan = (first: WorkoutBlock) => expandWorkout(workout([first, steady(60, 0.5)]));
    const ridingHold = () => {
      const p = player(plan(hold(130, 140)));
      p.start(seconds(0));
      p.tick(seconds(10));
      return p;
    };

    it.each([
      ['the bottom of its range', hold(128, 140)],
      ['the top of its range', hold(130, 142)],
      ['its ceiling', hold(130, 140, 0.85)],
    ])('is not revised by a plan that moves %s', (_, revised) => {
      expect(ridingHold().revise(plan(revised))).toBe(false);
    });

    it('is not swapped for a steady block at its start share', () => {
      expect(ridingHold().revise(plan(steady(600, 0.5)))).toBe(false);
    });

    it('takes a plan in which it is the same hold', () => {
      expect(ridingHold().revise(plan(hold(130, 140)))).toBe(true);
    });
  });

  it('refuses a revision that changes where a ramp being ridden starts or ends up', () => {
    const ramp = (from: number, to: number): WorkoutBlock => ({
      kind: 'ramp',
      seconds: seconds(60),
      from: thresholdShare(from),
      to: thresholdShare(to),
    });
    const plan = (from: number, to: number) =>
      expandWorkout(workout([ramp(from, to), steady(60, 0.5)]));
    const p = player(plan(0.5, 0.8));
    p.start(seconds(0));
    p.tick(seconds(10));
    expect(p.revise(plan(0.5, 0.9))).toBe(false);
    expect(p.revise(plan(0.6, 0.8))).toBe(false);
    expect(p.revise(plan(0.5, 0.8))).toBe(true);
  });

  it('refuses a revision that cuts the block being ridden into blocks of its own', () => {
    // The same stretches at the same targets, as four blocks instead of one:
    // the block being ridden would end at 30 s instead of 120 s.
    const intervals: WorkoutBlock = {
      kind: 'intervals',
      repeats: 2,
      hardSeconds: seconds(30),
      hardTarget: thresholdShare(1.0),
      easySeconds: seconds(30),
      easyTarget: thresholdShare(0.5),
    };
    const one = expandWorkout(workout([intervals, steady(60, 0.6)]));
    const four = expandWorkout(
      workout([
        steady(30, 1.0),
        steady(30, 0.5),
        steady(30, 1.0),
        steady(30, 0.5),
        steady(60, 0.6),
      ]),
    );
    expect(four.segments.slice(0, 4).map((each) => [each.endsAt, each.from])).toEqual(
      one.segments.slice(0, 4).map((each) => [each.endsAt, each.from]),
    );
    const p = player(one);
    p.start(seconds(0));
    p.tick(seconds(10));
    expect(p.revise(four)).toBe(false);
  });

  it('refuses a revision that adds repeats to the intervals block being ridden', () => {
    const intervals = (repeats: number): WorkoutBlock => ({
      kind: 'intervals',
      repeats,
      hardSeconds: seconds(30),
      hardTarget: thresholdShare(1.2),
      easySeconds: seconds(30),
      easyTarget: thresholdShare(0.5),
    });
    const plan = (repeats: number) => expandWorkout(workout([intervals(repeats), steady(60, 0.5)]));
    const p = player(plan(2));
    p.start(seconds(0));
    p.acknowledge(watts(wroteWatts(p.tick(seconds(1)).intent)));
    p.tick(seconds(20));
    expect(p.revise(plan(4))).toBe(false);
    expect(p.plan().waiting).toBeUndefined();
  });

  it('refuses a revision that has lost the block being ridden', () => {
    const p = player(three());
    p.start(seconds(0));
    p.tick(seconds(70));
    // The first block as it was, and nothing after it.
    expect(p.revise(expandWorkout(workout([steady(60, 0.6)])))).toBe(false);
    expect(p.plan().waiting).toBeUndefined();
  });

  it('takes no revision while idle, paused or finished', () => {
    const idle = player(three());
    expect(idle.revise(three(steady(60, 0.8)))).toBe(false);

    const paused = riding();
    paused.pause(seconds(25));
    expect(paused.revise(three(steady(60, 0.8)))).toBe(false);

    const finished = riding();
    finished.stop();
    expect(finished.revise(three(steady(60, 0.8)))).toBe(false);
  });

  it.each([
    ['a pause', (p: ReturnType<typeof riding>) => p.pause(seconds(25))],
    ['a lost link', (p: ReturnType<typeof riding>) => p.linkLost(seconds(25))],
    ['a stop', (p: ReturnType<typeof riding>) => p.stop()],
    ['a new start', (p: ReturnType<typeof riding>) => p.start(seconds(25))],
  ])('drops a waiting revision on %s', (_, act) => {
    const p = riding();
    p.revise(three(steady(60, 0.8)));
    act(p);
    expect(p.plan().waiting).toBeUndefined();
    expect(p.plan().riding.segments[1]?.from).toBe(1.0);
  });

  it('replaces a waiting revision with a newer one', () => {
    const p = riding();
    p.revise(three(steady(60, 0.8)));
    expect(p.revise(three(steady(60, 0.7)))).toBe(true);
    expect(wroteWatts(p.tick(seconds(60)).intent)).toBe(175);
  });

  it('ends the workout at the revised length', () => {
    const p = riding();
    p.revise(expandWorkout(workout([steady(60, 0.6), steady(30, 1.0), steady(60, 0.5)])));
    expect(p.tick(seconds(149)).status).toBe('running');
    expect(p.tick(seconds(150)).status).toBe('finished');
  });
});
