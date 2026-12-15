// SPDX-License-Identifier: Apache-2.0

/**
 * #14's first epic acceptance criterion:
 *
 * > *A test using the #44 simulator proves the player detects a cadence
 * > collapse and disengages or reduces target rather than continuing to raise
 * > resistance.*
 *
 * ⚠️ The simulator is `packages/sensors`, which this package cannot import —
 * `packages/domain` depends on no other workspace package and the dependency
 * points the other way. What is asserted here is the **decision**, fed the
 * cadence history a collapsing rider produces; the wiring of a real simulated
 * device into it belongs with the player, in the package that may name one.
 */

import { describe, expect, it } from 'vitest';

import { revolutionsPerMinute, seconds, watts } from '../quantities';

import {
  assessErgCadence,
  assessErgPower,
  COLLAPSE_RPM,
  CADENCE_SILENT_REASON,
  createErgRescue,
  ERG_CEILING_SHARE,
  ergCeiling,
  LOW_POWER_REASON,
  LOW_POWER_SECONDS,
  LOW_POWER_SHARE,
  NO_POWER_REASON,
  POWER_RECOVERING_REASON,
  RECOVERING_REASON,
  RELIEF_SHARE,
  STALLING_CADENCE,
  STOPPED_CADENCE,
  STOPPED_POWER,
  TRAINER_SILENT_REASON,
  TREND_WINDOW,
  type CadenceReading,
  type PowerEvidence,
  type PowerReading,
} from './erg-safety';

/** A cadence history, one reading per second, ending at `at`. */
const history = (at: number, cadences: readonly number[]): CadenceReading[] =>
  cadences.map((cadence, index) => ({
    at: seconds(at - (cadences.length - 1 - index)),
    cadence: revolutionsPerMinute(cadence),
  }));

describe('an ordinary rider is left alone', () => {
  it('holds while cadence is steady', () => {
    expect(assessErgCadence(history(10, [90, 90, 91, 89, 90]), seconds(10)).kind).toBe('holding');
  });

  it('holds a rider grinding at 60 rpm on purpose', () => {
    // Low cadence is not the signature. A rider who chooses to grind must not
    // have their interval eased out from under them.
    expect(assessErgCadence(history(10, [60, 61, 60, 59, 60]), seconds(10)).kind).toBe('holding');
  });

  it('holds a rider coming DOWN from a fast start', () => {
    // The false positive that would otherwise fire every interval: 120 → 100 is
    // a 20 rpm loss, more than COLLAPSE_RPM, and nowhere near trouble. The
    // second clause — that the rider ends up near the stalling cadence — is
    // what makes this hold.
    expect(assessErgCadence(history(10, [120, 115, 110, 105, 100]), seconds(10)).kind).toBe(
      'holding',
    );
  });

  it('holds when there is only one reading, because one reading is not a trend', () => {
    expect(assessErgCadence(history(10, [45]), seconds(10)).kind).toBe('holding');
  });

  it('holds when the sensor has said nothing at all', () => {
    // Silence is a cadence sensor dropping out, not a spiral. Treating it as a
    // fault would ease the target every time a sensor blipped.
    expect(assessErgCadence([], seconds(10)).kind).toBe('holding');
  });
});

describe('a spiral is caught and the target eased', () => {
  it('detects cadence collapsing toward a stall', () => {
    const verdict = assessErgCadence(history(10, [80, 75, 70, 65, 58]), seconds(10));
    expect(verdict.kind).toBe('spiralling');
    if (verdict.kind !== 'spiralling') throw new Error('unreachable');
    expect(verdict.relief).toBe(RELIEF_SHARE);
    expect(verdict.reason).toContain('spin back up');
  });

  it('eases rather than releasing, so the interval is still the interval', () => {
    // Releasing ERG drops all resistance at once, which throws somebody pushing
    // hard onto a suddenly weightless pedal — and it ends the interval, which
    // is the workout deciding the rider failed.
    const verdict = assessErgCadence(history(10, [80, 74, 68, 62, 56]), seconds(10));
    if (verdict.kind !== 'spiralling') throw new Error('expected a spiral');
    expect(verdict.relief).toBeGreaterThan(0);
    expect(verdict.relief).toBeLessThan(1);
  });

  it('catches a rider already low when the player starts looking', () => {
    // The backstop, for a spiral that began before anybody was watching — which
    // is what a mid-workout reconnection looks like. No trend needed.
    const verdict = assessErgCadence(history(10, [48, 47, 48, 47]), seconds(10));
    expect(verdict.kind).toBe('spiralling');
  });

  it('fires at the collapse threshold and not one rpm below it', () => {
    const ending = STALLING_CADENCE + 5;
    const justUnder = history(10, [ending + COLLAPSE_RPM - 1, ending]);
    const justOver = history(10, [ending + COLLAPSE_RPM, ending]);
    expect(assessErgCadence(justUnder, seconds(10)).kind).toBe('holding');
    expect(assessErgCadence(justOver, seconds(10)).kind).toBe('spiralling');
  });
});

describe('a rider who has stopped is a different answer', () => {
  it('reports stalled rather than easing a target nobody is riding', () => {
    // There is no target low enough to ride at eight rpm, so reducing one would
    // only make the trainer quieter about the same problem.
    const verdict = assessErgCadence(history(10, [30, 20, 12, 8]), seconds(10));
    expect(verdict.kind).toBe('stalled');
    if (verdict.kind !== 'stalled') throw new Error('unreachable');
    // #441: eased to the trainer's lowest target, not "released" — a Stop did
    // not release the trainer it was measured on.
    expect(verdict.reason).toContain('lowest');
  });

  it('draws the line at STOPPED_CADENCE, which is not derived from STALLING_CADENCE', () => {
    expect(assessErgCadence(history(10, [30, 20, STOPPED_CADENCE]), seconds(10)).kind).toBe(
      'stalled',
    );
    expect(assessErgCadence(history(10, [30, 25, STOPPED_CADENCE + 1]), seconds(10)).kind).toBe(
      'spiralling',
    );
  });
});

describe('the window', () => {
  it('ignores readings older than the trend window', () => {
    // A collapse that happened a minute ago and recovered is not happening now.
    // ⚠️ Chosen so that IGNORING the window would flip the answer. An earlier
    // version of this case used readings that held either way, so it passed
    // whether or not the filter existed — a test that cannot fail for the
    // reason its name gives. Here the old 95 rpm against the current 58 is a
    // 37 rpm loss ending near the stalling cadence, which is a spiral if the
    // stale reading is counted and nothing at all if it is not.
    const stale: CadenceReading[] = [
      { at: seconds(0), cadence: revolutionsPerMinute(95) },
      { at: seconds(59), cadence: revolutionsPerMinute(58) },
      { at: seconds(60), cadence: revolutionsPerMinute(58) },
    ];
    expect(assessErgCadence(stale, seconds(60)).kind).toBe('holding');
  });

  it('ignores readings from the future', () => {
    const ahead: CadenceReading[] = [
      { at: seconds(10), cadence: revolutionsPerMinute(90) },
      { at: seconds(99), cadence: revolutionsPerMinute(20) },
    ];
    expect(assessErgCadence(ahead, seconds(10)).kind).toBe('holding');
  });

  it('does not need its input sorted', () => {
    // A caller keeping a ring buffer should not have to sort it to ask.
    const ordered = history(10, [80, 74, 68, 62, 56]);
    const shuffled = [ordered[2], ordered[0], ordered[4], ordered[1], ordered[3]].filter(
      (reading): reading is CadenceReading => reading !== undefined,
    );
    expect(assessErgCadence(shuffled, seconds(10))).toEqual(assessErgCadence(ordered, seconds(10)));
  });

  it('reads no clock of its own', () => {
    // `packages/domain` may not read one — the recording engine may not either.
    // The same history judged at two instants gives two answers, which is only
    // possible because `now` is a parameter.
    const readings = history(10, [80, 74, 68, 62, 56]);
    expect(assessErgCadence(readings, seconds(10)).kind).toBe('spiralling');
    expect(assessErgCadence(readings, seconds(10 + TREND_WINDOW + 1)).kind).toBe('holding');
  });
});

/**
 * #567: the rescue latch, shared by the workout player and the Ride screen's
 * manual ERG. What the player's own tests say about the latch still holds
 * through the player; these pin the object on its own, and the one rule it
 * adds.
 */
describe('the rescue latch — #567', () => {
  /** One reading per second from `from` to `to` inclusive, at `cadence`. */
  const steady = (from: number, to: number, cadence: number): CadenceReading[] =>
    Array.from({ length: to - from + 1 }, (_, index) => ({
      at: seconds(from + index),
      cadence: revolutionsPerMinute(cadence),
    }));

  it('holds the full target for a rider who never spiralled', () => {
    const rescue = createErgRescue();
    expect(rescue.judge(steady(0, 10, 90), seconds(10))).toEqual({ kind: 'full' });
  });

  it('eases a spiralling rider to the relief share, with the verdict’s reason', () => {
    const rescue = createErgRescue();
    const step = rescue.judge(history(10, [80, 74, 68, 62, 56]), seconds(10));
    expect(step.kind).toBe('relief');
    expect(step.kind === 'relief' ? step.share : undefined).toBe(RELIEF_SHARE);
  });

  it('asks for the floor when the rider has stopped', () => {
    const rescue = createErgRescue();
    expect(rescue.judge(history(10, [30, 20, 8]), seconds(10)).kind).toBe('floor');
  });

  it('keeps the relief on until a whole window has held steady, then lets the full target back', () => {
    const rescue = createErgRescue();
    const readings = history(10, [80, 74, 68, 62, 56]);
    expect(rescue.judge(readings, seconds(10)).kind).toBe('relief');
    // Cadence back up and steady from 11: the verdict holds from the moment the
    // collapse leaves the eight-second window, and the latch counts from there.
    const recovering = [...readings, ...steady(11, 40, 85)];
    const steps: string[] = [];
    for (let at = 11; at <= 40; at += 1) {
      steps.push(rescue.judge(recovering, seconds(at)).kind);
    }
    // Holding from 11, so released a whole window later — at 19, index 8.
    const firstFull = steps.indexOf('full');
    expect(firstFull).toBe(TREND_WINDOW);
    expect(steps.slice(0, firstFull).every((kind) => kind === 'relief')).toBe(true);
    expect(steps.slice(firstFull).every((kind) => kind === 'full')).toBe(true);
  });

  it('says why the relief is still on once cadence is back', () => {
    const rescue = createErgRescue();
    const readings = history(10, [80, 74, 68, 62, 56]);
    rescue.judge(readings, seconds(10));
    const later = [...readings, ...steady(11, 30, 85)];
    expect(rescue.judge(later, seconds(19))).toEqual({
      kind: 'relief',
      share: RELIEF_SHARE,
      reason: RECOVERING_REASON,
    });
  });

  it('does not count a silent sensor as recovery, and does not step a stopped rider UP on it', () => {
    // A rider stalls, and their cadence sensor then says nothing. Eight seconds
    // of nothing used to put the full target back on them; until PR #582's
    // review it still stepped them from the floor up to relief and left them
    // there. Silence holds the floor now, for as long as it lasts.
    const rescue = createErgRescue();
    const stalled = history(10, [30, 20, 8]);
    expect(rescue.judge(stalled, seconds(10)).kind).toBe('floor');
    for (let at = 11; at <= 70; at += 1) {
      const step = rescue.judge(stalled, seconds(at));
      expect(step.kind).toBe('floor');
      if (at >= 10 + TREND_WINDOW) {
        // The stall has left the window: nothing is heard, and the panel must
        // not call that recovery.
        expect(step.kind === 'floor' ? step.reason : undefined).toBe(CADENCE_SILENT_REASON);
      }
    }
  });

  it('holds the floor through the review’s probe — a stall at 3 s, then nothing, to 100 s', () => {
    // PR #582's review, verbatim: 60, 60, 5, 5 rpm at t = 0–3 and nothing
    // after gave `floor` for t = 3–10 and `relief` from t = 11 onward.
    const rescue = createErgRescue();
    const probe = history(3, [60, 60, 5, 5]);
    for (let at = 3; at <= 100; at += 1) {
      expect(rescue.judge(probe, seconds(at)).kind).toBe('floor');
    }
  });

  it('holds the floor when the trainer stops reporting cadence at all after a stall', () => {
    const rescue = createErgRescue();
    expect(rescue.judge(history(10, [30, 20, 8]), seconds(10)).kind).toBe('floor');
    for (let at = 11; at <= 100; at += 1) {
      expect(rescue.judge(undefined, seconds(at)).kind).toBe('floor');
    }
  });

  it('after a silent stall, steps back up only on HEARD cadence — relief, then full a whole window later', () => {
    const rescue = createErgRescue();
    const stalled = history(10, [30, 20, 8]);
    rescue.judge(stalled, seconds(10));
    for (let at = 11; at <= 70; at += 1) {
      rescue.judge(stalled, seconds(at));
    }
    // The rider pedals again from 71, and the sensor hears it.
    const back = [...stalled, ...steady(71, 100, 85)];
    const steps: string[] = [];
    for (let at = 71; at <= 100; at += 1) {
      steps.push(rescue.judge(back, seconds(at)).kind);
    }
    // One reading at 71 is not a window: still the floor. Two readings from 72
    // are heard and holding: relief, the steady clock starting there.
    expect(steps[0]).toBe('floor');
    const firstFull = steps.indexOf('full');
    expect(steps.slice(1, firstFull).every((kind) => kind === 'relief')).toBe(true);
    expect(firstFull).toBe(1 + TREND_WINDOW);
    expect(steps.slice(firstFull).every((kind) => kind === 'full')).toBe(true);
  });

  it('keeps a spiralling rider’s relief through silence, without calling it recovery', () => {
    const rescue = createErgRescue();
    const readings = history(10, [80, 74, 68, 62, 56]);
    expect(rescue.judge(readings, seconds(10)).kind).toBe('relief');
    for (let at = 11; at <= 60; at += 1) {
      const step = rescue.judge(readings, seconds(at));
      expect(step.kind).toBe('relief');
      expect(step.kind === 'relief' ? step.share : undefined).toBe(RELIEF_SHARE);
      if (at >= 10 + TREND_WINDOW) {
        expect(step.kind === 'relief' ? step.reason : undefined).toBe(CADENCE_SILENT_REASON);
      }
    }
  });

  it('forgets a rescue on reset', () => {
    const rescue = createErgRescue();
    rescue.judge(history(10, [80, 74, 68, 62, 56]), seconds(10));
    rescue.reset();
    expect(rescue.judge(steady(20, 30, 90), seconds(30))).toEqual({ kind: 'full' });
  });

  it('does not end a rescue on a trainer that has stopped reporting cadence at all', () => {
    const rescue = createErgRescue();
    rescue.judge(history(10, [80, 74, 68, 62, 56]), seconds(10));
    for (let at = 11; at <= 40; at += 1) {
      expect(rescue.judge(undefined, seconds(at)).kind).toBe('relief');
    }
  });

  it('never rescues a trainer that reports no cadence', () => {
    const rescue = createErgRescue();
    expect(rescue.judge(undefined, seconds(10))).toEqual({ kind: 'full' });
  });
});

describe('the power fallback, when no cadence is heard — #3620', () => {
  const TARGET = watts(250);
  /** The ride's stale limit, as `apps/web/src/ride/metrics.ts` has it. */
  const SILENT_AFTER = seconds(3);

  /** One power reading per second, ending at `at`. */
  const powers = (at: number, values: readonly number[]): PowerReading[] =>
    values.map((power, index) => ({
      at: seconds(at - (values.length - 1 - index)),
      power: watts(power),
    }));

  const evidence = (
    readings: readonly PowerReading[],
    changes: Partial<PowerEvidence> = {},
  ): PowerEvidence => ({
    readings,
    target: TARGET,
    since: seconds(0),
    silentAfter: SILENT_AFTER,
    ...changes,
  });

  describe('the verdict', () => {
    it('holds a rider whose power is at the target', () => {
      const readings = powers(20, [250, 248, 251, 250, 249, 250]);
      expect(assessErgPower(evidence(readings), seconds(20))).toEqual({ kind: 'holding' });
    });

    it('eases when power falls under the line and stays there for the time named', () => {
      // 250 W target: the line is 125 W. Six readings over five seconds, every
      // one under it, the last well above nought.
      const readings = powers(20, [120, 110, 100, 90, 80, 70]);
      expect(assessErgPower(evidence(readings), seconds(20))).toEqual({
        kind: 'spiralling',
        relief: RELIEF_SHARE,
        reason: LOW_POWER_REASON,
      });
    });

    it('drops to the floor when power has fallen to nothing', () => {
      const readings = powers(20, [100, 60, 30, 12, 4, 0]);
      expect(assessErgPower(evidence(readings), seconds(20))).toEqual({
        kind: 'stalled',
        reason: NO_POWER_REASON,
      });
    });

    it('holds when one reading of the run is at the line', () => {
      const line = TARGET * LOW_POWER_SHARE;
      const readings = powers(20, [100, 100, line, 100, 100, 100]);
      expect(assessErgPower(evidence(readings), seconds(20)).kind).toBe('holding');
    });

    it('holds a dip shorter than the time named', () => {
      // Four seconds under the line, after a stretch at the target.
      const readings = powers(20, [250, 250, 90, 90, 90, 90]);
      expect(assessErgPower(evidence(readings), seconds(20)).kind).toBe('holding');
    });

    it('does not judge readings from before `since` against the target', () => {
      // The trainer was asked for 250 W at 18 s, from 100 W: what it reported
      // before then is not low against a target it had not been asked for.
      const readings = powers(20, [100, 100, 100, 100, 100, 100]);
      expect(assessErgPower(evidence(readings, { since: seconds(18) }), seconds(20)).kind).toBe(
        'holding',
      );
      expect(assessErgPower(evidence(readings, { since: seconds(15) }), seconds(20)).kind).toBe(
        'spiralling',
      );
    });

    it('judges nothing but silence with no `since`', () => {
      const low = powers(20, [0, 0, 0, 0, 0, 0]);
      expect(assessErgPower(evidence(low, { since: undefined }), seconds(20)).kind).toBe('holding');
    });

    it('reads a trainer gone quiet past the stale limit as stalled, and says so', () => {
      const readings = powers(10, [250, 250, 250]);
      expect(assessErgPower(evidence(readings), seconds(10 + SILENT_AFTER)).kind).toBe('holding');
      expect(assessErgPower(evidence(readings), seconds(10 + SILENT_AFTER + 1))).toEqual({
        kind: 'stalled',
        reason: TRAINER_SILENT_REASON,
      });
      // Before anything has been written, too: silence needs no target.
      const nothing = evidence([], { since: undefined });
      expect(assessErgPower(nothing, seconds(10)).kind).toBe('stalled');
    });

    it('reads the readings on the clock it was given', () => {
      const startedAt = 1_700_000_000;
      const readings = powers(startedAt + 20, [120, 110, 100, 90, 80, 70]);
      const verdict = assessErgPower(
        evidence(readings, { since: seconds(startedAt) }),
        seconds(startedAt + 20),
      );
      expect(verdict.kind).toBe('spiralling');
    });

    it('names its picks', () => {
      // A change to any of these is a change to a judgement #137 re-measures.
      expect(LOW_POWER_SHARE).toBe(0.5);
      expect(LOW_POWER_SECONDS).toBe(5);
      expect(STOPPED_POWER).toBe(10);
      expect(LOW_POWER_SECONDS).toBeLessThan(TREND_WINDOW);
    });
  });

  describe('in the latch', () => {
    it('with no cadence, power falling to a share of the target over the window gives a relief', () => {
      const rescue = createErgRescue();
      const readings = powers(20, [120, 110, 100, 90, 80, 70]);
      expect(rescue.judge(undefined, seconds(20), evidence(readings))).toEqual({
        kind: 'relief',
        share: RELIEF_SHARE,
        reason: LOW_POWER_REASON,
      });
    });

    it('with no cadence, power near zero gives the floor', () => {
      const rescue = createErgRescue();
      const readings = powers(20, [100, 60, 30, 12, 4, 0]);
      expect(rescue.judge([], seconds(20), evidence(readings))).toEqual({
        kind: 'floor',
        reason: NO_POWER_REASON,
      });
    });

    it('with cadence heard, power changes nothing', () => {
      // A steady 90 rpm while power reads nought: the cadence rule wins
      // whenever cadence is heard.
      const rescue = createErgRescue();
      const cadence = history(20, [90, 90, 90, 90, 90, 90]);
      const low = evidence(powers(20, [0, 0, 0, 0, 0, 0]));
      expect(rescue.judge(cadence, seconds(20), low)).toEqual({ kind: 'full' });
      // And a trainer gone quiet beside a cadence sensor that has not.
      expect(rescue.judge(cadence, seconds(20), evidence([]))).toEqual({ kind: 'full' });
      // The same rider spiralling is eased for the cadence's reason, not power's.
      const collapsing = history(30, [80, 74, 68, 62, 56]);
      const step = rescue.judge(collapsing, seconds(30), evidence(powers(30, [250, 250])));
      expect(step.kind).toBe('relief');
      expect(step.kind === 'relief' ? step.reason : undefined).not.toBe(LOW_POWER_REASON);
    });

    it('ends a rescue power started on a whole window of power back over the line', () => {
      const rescue = createErgRescue();
      const readings = powers(20, [120, 110, 100, 90, 80, 70]);
      expect(rescue.judge(undefined, seconds(20), evidence(readings)).kind).toBe('relief');
      // The relief is on: the trainer holds 167 W and the rider holds it.
      const eased = watts(Math.round(TARGET * RELIEF_SHARE));
      for (let at = 21; at < 21 + TREND_WINDOW; at += 1) {
        readings.push({ at: seconds(at), power: eased });
        const step = rescue.judge(
          undefined,
          seconds(at),
          evidence(readings, { since: seconds(21) }),
        );
        expect(step).toEqual({
          kind: 'relief',
          share: RELIEF_SHARE,
          reason: POWER_RECOVERING_REASON,
        });
      }
      const end = 21 + TREND_WINDOW;
      readings.push({ at: seconds(end), power: eased });
      expect(rescue.judge(undefined, seconds(end), evidence(readings))).toEqual({ kind: 'full' });
    });

    it('keeps the relief on for a rider still under the line drawn from the full target', () => {
      // 100 W under a 167 W relief of a 250 W block: still losing. Judged
      // against the relief they would be handed the 250 W back.
      const rescue = createErgRescue();
      const readings = powers(20, [120, 110, 100, 90, 80, 70]);
      expect(rescue.judge(undefined, seconds(20), evidence(readings)).kind).toBe('relief');
      for (let at = 21; at <= 60; at += 1) {
        readings.push({ at: seconds(at), power: watts(100) });
        expect(rescue.judge(undefined, seconds(at), evidence(readings)).kind).toBe('relief');
      }
    });

    it('does not end a rescue cadence started on power alone (#567 holds)', () => {
      const rescue = createErgRescue();
      expect(rescue.judge(history(10, [80, 74, 68, 62, 56]), seconds(10)).kind).toBe('relief');
      // The cadence sensor goes quiet; power reads the target for half a minute.
      const readings = powers(10, [250]);
      for (let at = 11; at <= 40; at += 1) {
        readings.push({ at: seconds(at), power: TARGET });
        const step = rescue.judge(undefined, seconds(at), evidence(readings));
        expect(step.kind).toBe('relief');
        expect(step.kind === 'relief' ? step.reason : undefined).toBe(CADENCE_SILENT_REASON);
      }
    });

    it('drops to the floor when the trainer goes quiet, and steps back up through a relief', () => {
      const rescue = createErgRescue();
      const readings = powers(10, [250, 250, 250]);
      expect(rescue.judge(undefined, seconds(10), evidence(readings))).toEqual({ kind: 'full' });
      expect(rescue.judge(undefined, seconds(14), evidence(readings))).toEqual({
        kind: 'floor',
        reason: TRAINER_SILENT_REASON,
      });
      // Readings again: a relief first, never straight back to the full target.
      readings.push({ at: seconds(15), power: TARGET });
      expect(rescue.judge(undefined, seconds(15), evidence(readings)).kind).toBe('relief');
    });

    it('never answers a step above the full target, whatever power does', () => {
      // A long, rough ride on power alone: every step is full, a relief of
      // under one, or the floor. Nothing this fallback answers raises.
      const rescue = createErgRescue();
      const readings: PowerReading[] = [];
      // Seconds of each power, in turn; `undefined` is the trainer gone quiet.
      const stretches: ReadonlyArray<readonly [number, number | undefined]> = [
        [20, 250],
        [8, 80],
        [12, 170],
        [8, 0],
        [6, undefined],
        [10, 300],
        [7, 40],
        [20, 250],
      ];
      const pattern = stretches.flatMap(([length, power]) => Array.from({ length }, () => power));
      const kinds = new Set<string>();
      for (let at = 1; at <= 3 * pattern.length; at += 1) {
        const power = pattern[at % pattern.length];
        if (power !== undefined) {
          readings.push({ at: seconds(at), power: watts(power) });
        }
        const step = rescue.judge(undefined, seconds(at), evidence(readings));
        kinds.add(step.kind);
        if (step.kind === 'relief') {
          expect(step.share).toBeLessThan(1);
        }
      }
      // The pattern reaches every step, so this is not a ride nothing judged.
      expect(kinds).toEqual(new Set(['full', 'relief', 'floor']));
    });
  });
});

describe('ergCeiling — the per-ride bound on an ERG target', () => {
  it("is the workout format's largest share of the threshold", () => {
    expect(ERG_CEILING_SHARE).toBe(3);
    expect(ergCeiling(watts(200), watts(25))).toBe(600);
    expect(ergCeiling(watts(251), watts(25))).toBe(753);
  });

  it('takes a threshold above the maximum at the maximum', () => {
    // A threshold that should never have been saved still gives a ceiling
    // under the device's 2000 W cap.
    expect(ergCeiling(watts(2000), watts(25))).toBe(1800);
    expect(ergCeiling(watts(601), watts(25))).toBe(1800);
  });

  it('is never under the floor, so an ease to the floor is still written', () => {
    expect(ergCeiling(watts(20), watts(100))).toBe(100);
  });
});
