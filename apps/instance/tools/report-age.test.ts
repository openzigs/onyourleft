// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The report-age model's own code (#3751): that the age it reports is the
 * age of the report the ROOM simulated a rider at, that a rider's distance
 * changes a race the way spike 0047 says, and that the modelled input delay
 * is the proposal and admits what a room would admit.
 *
 * Every race here is on a course of a couple of minutes: a case costs its
 * ticks, and nothing below needs twenty minutes of them. The figures of the
 * write-up come from `report-age.ts`, not from this suite.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_REPORT_SLACK } from '../src/room/core/settings.ts';
import {
  createInputDelay,
  DEFAULT_FAIRNESS_INPUTS,
  fairnessArguments,
  fairnessRun,
  modelRace,
  pairSummary,
  spreadOf,
  steadyDistanceMetres,
  type ModelRider,
  type RaceInputs,
  type RaceResult,
} from './report-age-run.ts';

/** A short race with no jitter, no draft and a sprint for the line. */
function race(riders: readonly ModelRider[], over: Partial<RaceInputs> = {}): RaceResult {
  return modelRace({
    riders,
    seed: 7,
    courseLengthMetres: 1500,
    massKilograms: 75,
    steadyWatts: 250,
    sprintWatts: 800,
    sprintMetres: 200,
    sprintOn: 'clock',
    jitterMs: 0,
    drafting: false,
    ...over,
  });
}

const rider = (result: RaceResult, index: number) => {
  const found = result.riders[index];
  if (found === undefined) throw new Error('no such rider');
  return found;
};

describe('report age at the tick', () => {
  it('is the tick’s time less when the report the room simulated was SENT', () => {
    // Sent at 200, 700, 1 200 …: 50 ms each way arrives at 250 and 750, so the
    // tick at 1 000 rides the report sent at 700. 350 ms each way arrives at
    // 550 and 1 050, so the same tick rides the one sent at 200.
    const result = race([
      { roundTripMs: 100, phaseMs: 200 },
      { roundTripMs: 700, phaseMs: 200 },
    ]);
    expect(new Set(rider(result, 0).ageMs)).toEqual(new Set([300]));
    expect(new Set(rider(result, 1).ageMs)).toEqual(new Set([800]));
    expect(rider(result, 0).ageMs.length).toBeGreaterThan(100);
    expect(rider(result, 0).coastedTicks).toBe(0);
  });

  it('counts a tick the room had no report for as coasted, and gives it no age', () => {
    // 1 200 ms each way: nothing has arrived by the first tick.
    const result = race([{ roundTripMs: 2400, phaseMs: 0 }]);
    expect(rider(result, 0).coastedTicks).toBe(1);
    // The tick at 2 000 has the reports sent at 0 and 500 (arriving 1 200 and 1 700).
    expect(rider(result, 0).ageMs[0]).toBe(1500);
    expect(rider(result, 0).ageMs).toHaveLength(result.ticks - 1);
  });

  it('is the same on every run, and another race from another seed', () => {
    const field = [{ roundTripMs: 10 }, { roundTripMs: 250 }];
    expect(race(field, { jitterMs: 10 })).toEqual(race(field, { jitterMs: 10 }));
    expect(race(field, { seed: 8 })).not.toEqual(race(field));
  });
});

describe('identical riders', () => {
  it('finish level from the same distance and the same phase', () => {
    const result = race([
      { roundTripMs: 100, phaseMs: 120 },
      { roundTripMs: 100, phaseMs: 120 },
    ]);
    expect(rider(result, 0).finishSeconds).not.toBeNull();
    expect(rider(result, 1).finishSeconds).toBe(rider(result, 0).finishSeconds);
    expect(pairSummary([result], 0, 1).level).toBe(1);
  });

  it('finish later, on average, from further away', () => {
    const races = Array.from({ length: 40 }, (_, seed) =>
      // The same phase, so that only the distance differs.
      race(
        [
          { roundTripMs: 10, phaseMs: (seed * 37) % 500 },
          { roundTripMs: 250, phaseMs: (seed * 37) % 500 },
        ],
        { seed },
      ),
    );
    const summary = pairSummary(races, 0, 1);
    expect(summary.races).toBe(40);
    expect(summary.gapSeconds.mean).toBeGreaterThan(0);
    // A sprint taken up a whole tick later is more than a published tenth.
    expect(summary.gapSeconds.maximum).toBeGreaterThan(0.1);
    expect(summary.nearFirst).toBeGreaterThan(summary.farFirst);
  });

  it('start a sprint cued by a frame later by their own way down', () => {
    const field = [{ roundTripMs: 10 }, { roundTripMs: 250 }];
    const clock = race(field);
    const frame = race(field, { sprintOn: 'frame' });
    const cue = rider(clock, 0).sprintFromSeconds as number;
    expect(rider(clock, 1).sprintFromSeconds).toBe(cue);
    expect(rider(frame, 0).sprintFromSeconds).toBeCloseTo(cue + 5 / 1000, 6);
    expect(rider(frame, 1).sprintFromSeconds).toBeCloseTo(cue + 125 / 1000, 6);
  });
});

describe('the modelled uniform input delay', () => {
  const field = [
    { roundTripMs: 10, phaseMs: 100 },
    { roundTripMs: 250, phaseMs: 100 },
  ];

  it('is the room as it is when the delay is 0', () => {
    const plain = race(field, { jitterMs: 10 });
    const delayed = race(field, { jitterMs: 10, inputDelay: { delayMs: 0, on: 'mapped' } });
    expect(delayed).toEqual(plain);
  });

  it('by mapped time leaves the far rider behind: the mapping is by arrival', () => {
    // Sent at 100 and 600. Mapped, the near rider's are 105 and 605 and the
    // far rider's 225 and 725: at the tick at 1 000 only the near rider's
    // second report is 300 ms old.
    const result = race(field, { inputDelay: { delayMs: 300, on: 'mapped' } });
    expect(new Set(rider(result, 0).ageMs)).toEqual(new Set([400]));
    expect(new Set(rider(result, 1).ageMs)).toEqual(new Set([900]));
  });

  it('by the instant sent treats both alike', () => {
    const result = race(field, { inputDelay: { delayMs: 300, on: 'sent' } });
    expect(new Set(rider(result, 0).ageMs)).toEqual(new Set([400]));
    expect(rider(result, 1).ageMs).toEqual(rider(result, 0).ageMs);
    expect(rider(result, 1).finishSeconds).toBe(rider(result, 0).finishSeconds);
  });

  it('by mapped time is escaped by a client that backdates its reports', () => {
    const result = race(
      [
        { roundTripMs: 250, phaseMs: 100 },
        { roundTripMs: 250, phaseMs: 100, backdateMs: 300 },
      ],
      { inputDelay: { delayMs: 300, on: 'mapped' } },
    );
    expect(new Set(rider(result, 0).ageMs)).toEqual(new Set([900]));
    expect(new Set(rider(result, 1).ageMs)).toEqual(new Set([400]));
  });

  it('holds reports in order, spends what a tick takes, and refuses what a room would', () => {
    const delay = createInputDelay({ delayMs: 300, on: 'mapped' }, 1);
    const report = (sequence: number, atMs: number) => ({
      sequence,
      atMs,
      sentMs: atMs,
      powerWatts: 200,
    });
    delay.arrive(0, report(1, 0), 50);
    delay.arrive(0, report(2, 500), 550);
    delay.arrive(0, report(3, 1000), 1050);
    // Mapped: 50, 550 and 1 050. Nothing is 300 ms old at 300.
    expect(delay.take(0, 300)).toBeUndefined();
    expect(delay.take(0, 900)?.sequence).toBe(2);
    // The first went with the second: it is not handed out afterwards.
    expect(delay.take(0, 900)).toBeUndefined();
    expect(delay.take(0, 1350)?.sequence).toBe(3);

    // A sequence that does not rise, and a time outside the room's window.
    delay.arrive(0, report(3, 1500), 1550);
    delay.arrive(0, report(4, 2000 - DEFAULT_REPORT_SLACK.lateMs - 1), 2050);
    expect(delay.take(0, 10_000)).toBeUndefined();
    delay.arrive(0, report(5, 2500), 2550);
    expect(delay.take(0, 10_000)?.sequence).toBe(5);
  });

  it('by mapped time is still escaped whole with `lateMs` brought down to the delay', () => {
    // One rider, 50 ms each way. A report sent at 400 sets the clock; the next
    // is sent at 900, stamped `backdateMs` older, and arrives at 950. How long
    // after arriving is it held before a tick may ride it? `undefined` when
    // the room's window refuses it.
    const heldMs = (backdateMs: number, lateMs: number): number | undefined => {
      for (let waited = 0; waited <= 400; waited += 10) {
        const delay = createInputDelay({ delayMs: 300, on: 'mapped' }, 1, {
          lateMs,
          earlyMs: DEFAULT_REPORT_SLACK.earlyMs,
        });
        delay.arrive(0, { sequence: 1, atMs: 400, sentMs: 400, powerWatts: 200 }, 450);
        delay.arrive(0, { sequence: 2, atMs: 900 - backdateMs, sentMs: 900, powerWatts: 200 }, 950);
        if (delay.take(0, 950 + waited)?.sequence === 2) return waited;
      }
      return undefined;
    };
    // An honest report waits out the whole delay, whatever `lateMs` is.
    expect(heldMs(0, DEFAULT_REPORT_SLACK.lateMs)).toBe(300);
    expect(heldMs(0, 300)).toBe(300);
    // Backdated by the delay, it waits for nothing: and `lateMs` at the delay
    // admits it just the same, so that does not close the escape.
    expect(heldMs(300, DEFAULT_REPORT_SLACK.lateMs)).toBe(0);
    expect(heldMs(300, 300)).toBe(0);
    // A backdate past the delay buys nothing more, and one past `lateMs` is refused.
    expect(heldMs(1000, DEFAULT_REPORT_SLACK.lateMs)).toBe(0);
    expect(heldMs(301, 300)).toBeUndefined();
    // Only a `lateMs` under the delay takes any of it back, and then only the
    // difference: the gain is the least of the backdate, the delay and `lateMs`.
    expect(heldMs(100, 100)).toBe(200);
    expect(heldMs(100, 300)).toBe(200);
  });
});

describe('a modified client’s timestamps, in the room as it is', () => {
  it('gain nothing inside the slack', () => {
    const result = race([
      { roundTripMs: 100, phaseMs: 100 },
      { roundTripMs: 100, phaseMs: 100, backdateMs: 300 },
    ]);
    expect(rider(result, 1)).toEqual(rider(result, 0));
  });

  it('are refused outside it, and the rider is coasted', () => {
    const result = race([
      { roundTripMs: 100, phaseMs: 100, backdateMs: DEFAULT_REPORT_SLACK.lateMs + 1000 },
    ]);
    // Only the first report, which sets the clock, was ever ridden.
    expect(rider(result, 0).ageMs).toEqual([900]);
    expect(rider(result, 0).coastedTicks).toBe(result.ticks - 1);
    expect(rider(result, 0).finishSeconds).toBeNull();
  });
});

describe('the arithmetic', () => {
  it('sizes a course to a race’s length at the steady power', () => {
    const inputs = { seconds: 120, massKilograms: 75, steadyWatts: 250 };
    const metres = steadyDistanceMetres(inputs);
    expect(metres).toBeGreaterThan(steadyDistanceMetres({ ...inputs, seconds: 60 }));
    const result = race([{ roundTripMs: 10 }], {
      courseLengthMetres: metres,
      sprintWatts: 250,
    });
    const finish = rider(result, 0).finishSeconds as number;
    expect(finish).toBeGreaterThan(114);
    expect(finish).toBeLessThan(126);
  });

  it('gives the mean and the sample standard deviation', () => {
    expect(spreadOf([])).toEqual({ mean: 0, standardDeviation: 0, minimum: 0, maximum: 0 });
    expect(spreadOf([3])).toEqual({ mean: 3, standardDeviation: 0, minimum: 3, maximum: 3 });
    const spread = spreadOf([1, 2, 3, 6]);
    expect(spread.mean).toBe(3);
    expect(spread.standardDeviation).toBeCloseTo(Math.sqrt(14 / 3), 12);
    expect(spread.minimum).toBe(1);
    expect(spread.maximum).toBe(6);
  });

  it('summarises a pair’s gaps: far less near, in seconds and at the later rider’s speed', () => {
    const one = (near: number | null, far: number | null): RaceResult => ({
      ticks: 0,
      riders: [near, far].map((finishSeconds, i) => ({
        finishSeconds,
        finishSpeed: i === 0 ? 10 : 20,
        ageMs: [],
        coastedTicks: 0,
        sprintFromSeconds: null,
      })),
    });
    const summary = pairSummary(
      [one(100, 100.25), one(100, 99.95), one(100, 100), one(100, null)],
      0,
      1,
    );
    expect(summary.races).toBe(3);
    expect(summary.gapSeconds.mean).toBeCloseTo(0.2 / 3, 12);
    expect(summary.gapSeconds.minimum).toBeCloseTo(-0.05, 12);
    // 0.25 s at the far rider's 20 m/s, and 0.05 s the other way at the near rider's 10.
    expect(summary.gapMetres.maximum).toBeCloseTo(5, 9);
    expect(summary.gapMetres.minimum).toBeCloseTo(-0.5, 9);
    expect(summary.nearFirst).toBeCloseTo(1 / 3, 12);
    expect(summary.farFirst).toBeCloseTo(1 / 3, 12);
    expect(summary.level).toBeCloseTo(1 / 3, 12);
    expect(summary.atLeastATenth).toBeCloseTo(1 / 3, 12);
    // The sizes are 0, 0.05 and 0.25, whoever was ahead.
    expect(summary.sizeSeconds.p50).toBeCloseTo(0.05, 12);
    expect(summary.sizeSeconds.p99).toBeCloseTo(0.25, 12);
    expect(pairSummary([], 0, 1).sizeSeconds).toEqual({ p50: null, p95: null, p99: null });
  });

  it('runs a field over several races and reports every rider and every pair', () => {
    const report = fairnessRun({
      ...DEFAULT_FAIRNESS_INPUTS,
      riders: [{ roundTripMs: 10 }, { roundTripMs: 100 }, { roundTripMs: 250, backdateMs: 40 }],
      races: 3,
      raceSeconds: 90,
      jitterMs: 0,
      drafting: false,
    });
    expect(report.courseLengthMetres).toBe(
      steadyDistanceMetres({ seconds: 90, massKilograms: 75, steadyWatts: 250 }),
    );
    expect(report.riders.map((each) => each.roundTripMs)).toEqual([10, 100, 250]);
    expect(report.riders.map((each) => each.backdateMs)).toEqual([0, 0, 40]);
    expect(report.pairs.map((pair) => [pair.near, pair.far])).toEqual([
      [0, 1],
      [0, 2],
      [1, 2],
    ]);
    for (const each of report.riders) {
      expect(each.finished).toBe(3);
      expect(each.coastedTicks).toBe(0);
      // No jitter: half the round trip up, and up to a report interval of waiting.
      expect(each.ageMs.minimum).toBeGreaterThanOrEqual(each.roundTripMs / 2);
      expect(each.ageMs.maximum).toBeLessThanOrEqual(each.roundTripMs / 2 + 500);
      expect(each.ageMs.p50).toBeLessThanOrEqual(each.ageMs.p99 as number);
      expect(each.meanFinishSeconds).toBeGreaterThan(80);
      expect(each.meanFinishSpeed).toBeGreaterThan(10);
    }
    expect(report.pairs.every((pair) => pair.races === 3)).toBe(true);
  });

  it('gives each race the next seed, and pools every race’s ages', () => {
    const inputs = {
      ...DEFAULT_FAIRNESS_INPUTS,
      riders: [{ roundTripMs: 10 }],
      races: 2,
      seed: 5,
      raceSeconds: 90,
    };
    const report = fairnessRun(inputs);
    const ages = [5, 6].flatMap(
      (seed) =>
        rider(modelRace({ ...inputs, seed, courseLengthMetres: report.courseLengthMetres }), 0)
          .ageMs,
    );
    // Two races, two phases: the pooled ages are not one race's.
    expect(new Set(ages.map((age) => Math.round(age / 50))).size).toBeGreaterThan(1);
    expect(report.riders[0]?.ageMs.minimum).toBe(Math.min(...ages));
    expect(report.riders[0]?.ageMs.maximum).toBe(Math.max(...ages));
  });
});

describe('the command’s arguments', () => {
  it('are the defaults when none is given', () => {
    expect(fairnessArguments([])).toEqual(DEFAULT_FAIRNESS_INPUTS);
  });

  it('are read into a run’s inputs', () => {
    const inputs = fairnessArguments(
      '--rtt 10,10,250 --backdate 0,0,300 --races 200 --seed 5 --race-seconds 600 --sprint-on frame --jitter 0 --no-drafting --delay 300 --delay-on sent'.split(
        ' ',
      ),
    );
    expect(inputs).toEqual({
      ...DEFAULT_FAIRNESS_INPUTS,
      riders: [{ roundTripMs: 10 }, { roundTripMs: 10 }, { roundTripMs: 250, backdateMs: 300 }],
      races: 200,
      seed: 5,
      raceSeconds: 600,
      sprintOn: 'frame',
      jitterMs: 0,
      drafting: false,
      inputDelay: { delayMs: 300, on: 'sent' },
    });
  });

  it.each([
    [['--races'], '--races needs a value'],
    [['--races', '0'], '--races must be a whole number of at least 1'],
    [['--race-seconds', '59'], '--race-seconds must be a whole number of at least 60'],
    [['--jitter', '1.5'], '--jitter must be a whole number of at least 0'],
    [['--jitter', '500'], '--jitter must be under the 500 ms between reports'],
    [['--seed', '-1'], '--seed must be a whole number of at least 0'],
    [['--rtt', '10,x'], '--rtt must be a list of numbers'],
    [['--rtt', '10,-5'], '--rtt must be a list of numbers'],
    [['--backdate', '300'], '--backdate needs one figure for each rider of --rtt'],
    [['--sprint-on', 'sight'], '--sprint-on is clock or frame'],
    [['--delay-on', 'received'], '--delay-on is mapped or sent'],
    [['--delay', '300'], '--delay and --delay-on are given together'],
    [['--delay-on', 'sent'], '--delay and --delay-on are given together'],
    [['--url', 'x'], '--url is not an argument of this command'],
  ])('refuse %j', (argv, message) => {
    expect(() => fairnessArguments(argv)).toThrow(message);
  });
});
