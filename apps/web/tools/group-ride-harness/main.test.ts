// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3309: the command, and the file it writes. The rides here are short
 * (`SHORT`, a 1.5 km course of this file's own) so a whole run fits in a
 * case, and the case that runs twice rides `BRIEF`, a fifth of it (#3755);
 * a stop and the start again after it are ridden twice on `STOP_CLIMB` (#3760);
 * the fixture courses are ridden by `marks.*.test.ts`.
 */

import { GROUP_RIDE_CODE_VERSION } from '@onyourleft/domain';
import { courseOf } from '@onyourleft/domain/group-ride-testing';
import { describe, expect, it } from 'vitest';

import type { HarnessCourse } from './courses';
import { main, readCommand, runHarness } from './main';
import {
  BEHIND_FLICKER_ISSUE,
  FULL_PULL_SECONDS,
  marksFor,
  PASS_MARKS,
  WRITTEN_RED,
} from './marks';
import { assertNumbersOnly, resultFileText } from './results';
import {
  HARNESS_SEED,
  recordOf,
  rideOn,
  rideScripted,
  startRide,
  type RideAsked,
  type RideRecord,
} from './ride';
import {
  ABSENT_FROM_SECONDS,
  BRIEF_STOP_FROM_SECONDS,
  BRIEF_STOP_TO_SECONDS,
  SCRIPTED_RIDERS,
} from './riders';
import { rejoinsOf, scoreRide } from './score';

/**
 * 1.5 km: level, a short climb and its descent, level. Synthetic, as every
 * course here; short because a ride is at the game's tick with its drawing (#3502).
 */
const SHORT: HarnessCourse = {
  name: 'hilly',
  profile: courseOf([
    [500, 0],
    [300, 6],
    [300, -6],
    [400, 0],
  ]),
};

/**
 * `SHORT` at a fifth of its length, 300 m, for the case that runs the harness
 * twice (#3755): two runs of `SHORT` are over 5 s on a loaded runner, and a
 * case's time is not raised (#1688). The same four stretches, so the rides
 * still climb, descend and finish.
 */
const BRIEF: HarnessCourse = {
  name: 'hilly',
  profile: courseOf([
    [100, 0],
    [60, 6],
    [60, -6],
    [80, 0],
  ]),
};

/** How far the stopped rider's ride is ridden twice, seconds: half a minute into their stop. */
const STOPPED_UNTIL_SECONDS = 90;

/**
 * 600 m that climb from 100 m, for the rider whose stop is ridden twice with
 * their start again (#3760): the `brief-stop` rider stops on the climb, where
 * a rider who has stopped pedalling is at a standstill and off the wheel
 * within seconds. On level road they would coast beside the line, and there
 * would be no rejoin to compare.
 */
const STOP_CLIMB: HarnessCourse = {
  name: 'climb',
  profile: courseOf([
    [100, 0],
    [300, 6],
    [200, 0],
  ]),
};

/** How far the `brief-stop` rider's ride is ridden twice, seconds: 45 s past their start again. */
const REJOINED_UNTIL_SECONDS = 75;

const shortRide = (asked: RideAsked): RideRecord => rideScripted({ ...asked, course: SHORT });

/** A run of `args` with the short ride, what it printed and what it wrote. */
async function run(
  args: readonly string[],
  ride: (asked: RideAsked) => RideRecord = shortRide,
): Promise<{ code: number; lines: string[]; files: Map<string, string> }> {
  const lines: string[] = [];
  const files = new Map<string, string>();
  const code = await main(args, {
    print: (line) => lines.push(line),
    ride,
    write: async (file, text) => {
      files.set(file, text);
      await Promise.resolve();
    },
  });
  return { code, lines, files };
}

describe('the group-ride harness', () => {
  it('two runs give byte-identical scores', () => {
    // #3755: the screen rider changes role and is cued eight times in these
    // 300 m, so what is compared carries the rules' own choices and not only
    // a steady line.
    const records: RideRecord[] = [];
    const kept = (asked: RideAsked): RideRecord => {
      const record = rideScripted(asked);
      records.push(record);
      return record;
    };
    const first = runHarness(['screen'], [BRIEF], kept);
    const second = runHarness(['screen'], [BRIEF], kept);
    expect(resultFileText(second)).toBe(resultFileText(first));
    expect(resultFileText(first)).toContain('"seed": 3309');
    // The file's scores are rounded to three places, which over 40 s hides a
    // small difference between two rides. A record's numbers are not rounded.
    expect(records).toHaveLength(2);
    expect(records[1]).toEqual(records[0]);
    // And the ride carries its seed: on another seed the scores are others,
    // so two runs alike are not two runs of a ride no seed reaches.
    const other = runHarness(['screen'], [BRIEF], (asked) =>
      rideScripted({ ...asked, seed: HARNESS_SEED + 1 }),
    );
    expect(other.rides.map((each) => each.score)).not.toEqual(
      first.rides.map((each) => each.score),
    );
  });

  it('a rider who stops is the same ride twice, to half a minute into their stop', () => {
    // #3755: no ride over `BRIEF` lasts to the absent rider's stop, so their
    // first 90 s over `SHORT` are ridden twice here: the stop, and the group's
    // wait for them. Their start again is at 240 s, past what two rides in
    // one case can reach; `marks.*.test.ts` ride it once.
    expect(ABSENT_FROM_SECONDS).toBeLessThan(STOPPED_UNTIL_SECONDS - 20);
    const ridden = (): RideRecord => {
      const ride = startRide({ rider: 'absent', course: SHORT });
      expect(rideOn(ride, STOPPED_UNTIL_SECONDS)).toBe(false);
      return recordOf(ride);
    };
    const first = ridden();
    expect(first.windows).toHaveLength(STOPPED_UNTIL_SECONDS);
    expect(ridden()).toEqual(first);
  });

  it('a rider who stops and starts again is the same ride twice, past their rejoin', () => {
    // #3760: the stop, the wait, the start again and the rejoin, all in 75 s,
    // so both rides fit one case. What is compared is the record, unrounded.
    expect(BRIEF_STOP_TO_SECONDS).toBeLessThan(REJOINED_UNTIL_SECONDS - 30);
    const ridden = (): RideRecord => {
      const ride = startRide({ rider: 'brief-stop', course: STOP_CLIMB });
      expect(rideOn(ride, REJOINED_UNTIL_SECONDS)).toBe(false);
      return recordOf(ride);
    };
    const first = ridden();
    expect(first.windows).toHaveLength(REJOINED_UNTIL_SECONDS);
    // The ride reaches what the rejoin scores are made of: dropped off the
    // wheel in the stop, back on it once after the start again, with windows
    // watched after it; and the group at a crawl while it waited.
    const [rejoin, ...others] = rejoinsOf(first.windows);
    expect(others).toEqual([]);
    expect(rejoin).toBeGreaterThan(BRIEF_STOP_TO_SECONDS);
    expect(rejoin).toBeLessThanOrEqual(REJOINED_UNTIL_SECONDS - 15);
    const adrift = first.windows.filter((each) => each.role === 'gapped');
    expect(adrift.length).toBeGreaterThan(0);
    expect(adrift.every((each) => each.seconds > BRIEF_STOP_FROM_SECONDS)).toBe(true);
    const score = scoreRide(first);
    expect(score.rejoins).toBe(1);
    expect(score.afterRejoinMostBehindM).toBeGreaterThan(0);
    expect(score.crawlSeconds).toBeGreaterThan(0);
    expect(score.crawlCohesion).not.toBeNull();
    const second = ridden();
    expect(second).toEqual(first);
    // The scores too, though the record's equality already says so: these
    // are the names a difference after a rejoin would show under.
    expect(scoreRide(second)).toEqual(score);
  });

  it('prints a table of numbers and the marks with their reasons, and exits 0 at every mark but the two a full pull holds', async () => {
    const { code, lines, files } = await run([
      '--rider',
      'steady',
      '--course',
      'flat',
      '--results',
      'out',
    ]);
    // 1.5 km with seven bots ahead is too short for the rider to reach the front for a whole
    // pull, which `pulls-on-time` and `presses-pull-off` hold since #3410: those two are below,
    // and so the exit code is 1. `marks.*.test.ts` hold them on the fixture courses.
    const fullPull = ['pulls-on-time', 'presses-pull-off'];
    expect(code).toBe(1);
    const [head, row] = lines;
    expect(head?.trim().split(/\s+/u).slice(0, 3)).toEqual(['rider', 'course', 'cohesion']);
    // Every cell after the rider and the course is a number, or '-' or 'yes'/'no'.
    const cells = row?.trim().split(/\s+/u) ?? [];
    expect(cells.slice(0, 2)).toEqual(['steady', 'flat']);
    for (const each of cells.slice(2)) expect(each).toMatch(/^(-?\d+(\.\d+)?|-|yes|no)$/u);
    const asked = marksFor('steady', 'flat').map((each) => each.mark);
    const markLines = lines.filter((line) => /^(pass |BELOW steady|AWAITS)/u.test(line));
    expect(lines).toContain(`BELOW THE PASS MARK: 2 of ${String(asked.length)} gated marks`);
    // Held or written red (#3502), never below a gate but for those two.
    expect(
      markLines.map((line) => line.split(':')[0]?.replace(/^(pass |AWAITS #\d+|BELOW) /u, '')),
    ).toEqual(asked.map((mark) => `steady flat ${mark}`));
    expect(
      markLines.filter((line) => line.startsWith('BELOW')).map((line) => line.split(':')[0]),
    ).toEqual(fullPull.map((mark) => `BELOW steady flat ${mark}`));
    for (const line of markLines)
      if (!line.startsWith('BELOW')) expect(line).toMatch(/^(pass |AWAITS #\d+) /u);
    // Each mark's reason is written beside it: the marks' own words, after the score.
    expect(markLines.map((line) => line.split(' -- ')[1])).toEqual(
      asked.map((mark) => PASS_MARKS.find((each) => each.mark === mark)?.reason),
    );
    // Named for the rules the rides were ridden under (#3421 raised them to 5).
    expect([...files.keys()]).toEqual([
      `out/group-ride-v${String(GROUP_RIDE_CODE_VERSION)}-seed-3309.json`,
    ]);
  });

  it('exits 0 at every pass mark: the same ride with the full pull it is too short for (#4053)', async () => {
    // The case above, with the two marks a full pull holds given one: the
    // rider on the front for the pull's length from the start, then pull off
    // pressed. Every gated mark held is the only way to exit 0.
    const fullPull = (asked: RideAsked): RideRecord => {
      const record = shortRide(asked);
      return {
        ...record,
        presses: Math.max(1, record.presses),
        windows: record.windows.map((each, at) =>
          at < FULL_PULL_SECONDS ? { ...each, role: 'on-front' } : each,
        ),
      };
    };
    const { code, lines } = await run(['--rider', 'steady', '--course', 'flat'], fullPull);
    const gates = marksFor('steady', 'flat').length;
    expect(lines).toContain(`pass: ${String(gates)} of ${String(gates)} gated marks held`);
    expect(lines.some((line) => line.startsWith('BELOW'))).toBe(false);
    expect(code).toBe(0);
  });

  it('exits 1 below a pass mark, and says which and why', async () => {
    // The weak rider's ride with the group gone at the finish: the no-drop mark is broken.
    const dropped = (asked: RideAsked): RideRecord => ({ ...shortRide(asked), finishBehindM: 400 });
    const { code, lines } = await run(['--rider', 'weak', '--course', 'flat'], dropped);
    expect(code).toBe(1);
    expect(lines).toContain('BELOW THE PASS MARK: 1 of 2 gated marks');
    expect(lines.find((line) => line.startsWith('BELOW weak flat finishes-with-group'))).toMatch(
      /: 400 \(most 30\) -- owner ruling 3/u,
    );
  });

  it('prints a ride written red as awaiting its issue, and does not exit 1 for it (#3502)', async () => {
    // The screen rider's ride with a bot through them: no-pass-through is written red for it on the rolling course.
    // One ride, scored twice: a ride is deterministic (see 'two runs give
    // byte-identical scores'), and a second would double this case's cost.
    const asks: RideAsked[] = [];
    let rode: RideRecord | undefined;
    const once = (asked: RideAsked): RideRecord => {
      asks.push(asked);
      rode ??= shortRide(asked);
      return rode;
    };
    const passed = (asked: RideAsked): RideRecord => ({ ...once(asked), passesThrough: 1 });
    const { code, lines } = await run(['--rider', 'screen', '--course', 'rolling'], passed);
    expect(WRITTEN_RED['no-pass-through']?.screen?.rolling).toBe(BEHIND_FLICKER_ISSUE);
    // The same exit code and the same count below the gates as the ride without the bot through them.
    const plain = await run(['--rider', 'screen', '--course', 'rolling'], once);
    // The one ride stands for both only if both asked for the same one ride.
    expect(asks).toHaveLength(2);
    expect(asks[1]).toEqual(asks[0]);
    expect(code).toBe(plain.code);
    const summary = (each: readonly string[]) => each.find((line) => /gated marks/u.test(line));
    expect(summary(lines)).toBe(summary(plain.lines));
    expect(lines.find((line) => line.includes(' screen rolling no-pass-through:'))).toMatch(
      /^AWAITS #3536 screen rolling no-pass-through: 1 \(most 0\) -- #3498/u,
    );
    expect(lines.some((line) => /^awaiting a fix: \d+ marks written red$/u.test(line))).toBe(true);
  });

  it('exits 1 below a mark that is a gate on that course though written red on another', async () => {
    // no-pass-through is written red for the screen rider on the rolling course: on the flat one it is a gate.
    expect(WRITTEN_RED['no-pass-through']?.screen?.rolling).toBe(BEHIND_FLICKER_ISSUE);
    expect(WRITTEN_RED['no-pass-through']?.screen?.flat).toBeUndefined();
    const passed = (asked: RideAsked): RideRecord => ({ ...shortRide(asked), passesThrough: 1 });
    const { code, lines } = await run(['--rider', 'screen', '--course', 'flat'], passed);
    expect(code).toBe(1);
    expect(lines.find((line) => line.includes(' screen flat no-pass-through:'))).toMatch(
      /^BELOW /u,
    );
  });

  it('exits 2 for a command it cannot read', async () => {
    for (const args of [
      ['--rider', 'nobody'],
      ['--course'],
      ['--seed', '1'],
      ['--course', 'flat,moon'],
    ]) {
      expect((await run(args)).code).toBe(2);
    }
    expect(readCommand([])?.riders).toEqual(SCRIPTED_RIDERS);
    expect(readCommand(['--course', 'hilly,flat'])?.courses.map((each) => each.name)).toEqual([
      'flat',
      'hilly',
    ]);
  });
});

describe('the results file', () => {
  it('holds numbers, seeds and closed-list words only: no place, no coordinate', () => {
    const text = resultFileText(runHarness(['weak'], [SHORT]));
    const parsed = JSON.parse(text) as unknown;
    expect(() => {
      assertNumbersOnly(parsed);
    }).not.toThrow();
    // The course's positions and heights never reach the file.
    expect(text).not.toMatch(
      /"(?:lat|lng|lon|latitude|longitude|positions?|elevations?|altitude)"/iu,
    );
    // And nothing in it is a fraction of a degree beside another: every number is a score or a seed.
    expect(Object.keys(parsed as object)).toEqual([
      'rulesVersion',
      'seed',
      'targetKmh',
      'passed',
      'rides',
    ]);
  });

  it('refuses a sentence, a value that is not finite, and a key that is not a word, naming where and never the value', () => {
    expect(() => {
      assertNumbersOnly({ rides: [{ rider: 'a rider at 12 Some Street' }] });
    }).toThrow('result.rides[0].rider is text that is not one short word');
    expect(() => {
      assertNumbersOnly({ score: Number.POSITIVE_INFINITY });
    }).toThrow('result.score is not a finite number');
    expect(() => {
      assertNumbersOnly({ 'two words': 1 });
    }).toThrow('result has a key that is not one word');
    expect(() => {
      assertNumbersOnly({ rides: [{ rider: 'a rider at 12 Some Street' }] });
    }).not.toThrow(/Some Street/u);
  });

  it('is refused before it is written when anything in it is not a number or a word', () => {
    const result = runHarness(['steady'], [SHORT]);
    const tainted = { ...result, rides: [{ ...result.rides[0], course: 'Somewhere Real' }] };
    expect(() => resultFileText(tainted as typeof result)).toThrow('not one short word');
  });
});
