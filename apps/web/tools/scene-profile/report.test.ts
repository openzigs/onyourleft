// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4749: what `scene:profile` is asked and what it prints. The report's
 * first line is the point of it: #4709's profile rode the made-up town due
 * north and said so nowhere, and its figure was a third of what the same
 * cost came to on a road turned 20°.
 *
 * #4768, from #4763's review: a road too short for the town is refused, a
 * function is one line whichever of its nodes V8 named the file on, the
 * profiler's own calls are in no share, and two rides on one heading are two
 * files.
 */

import { describe, expect, it } from 'vitest';

import {
  askedOf,
  DEFAULT_ASKED,
  frameDistances,
  headingText,
  OWN_TIME_LINE,
  profileFileName,
  reportLines,
  selfTimes,
  SHORTEST_ROAD_METRES,
  USAGE,
  type CpuProfile,
  type Measured,
} from './report';

describe('what the profile is asked — #4749', () => {
  it('rides #4709’s ride when asked for nothing: the middle of the town, due north', () => {
    expect(askedOf([])).toEqual(DEFAULT_ASKED);
    expect(DEFAULT_ASKED.headings).toEqual([0]);
    // 1 501 frames 0.36 m apart, as #4709 and #4748 measured.
    expect(frameDistances(DEFAULT_ASKED)).toHaveLength(1_501);
  });

  it('takes a heading, or several, a ride each', () => {
    expect(askedOf(['--heading', '20'])?.headings).toEqual([20]);
    expect(askedOf(['--heading', '0,20,45'])?.headings).toEqual([0, 20, 45]);
    expect(askedOf(['--heading', '-30.5'])?.headings).toEqual([-30.5]);
  });

  it('rides to the road’s end, whatever length the road is asked to be', () => {
    expect(askedOf(['--from', '2460', '--to', 'end'])).toMatchObject({ from: 2_460, to: 3_000 });
    const short = askedOf(['--to', 'end', '--from', '1660', '--length', '2200']);
    expect(short).toMatchObject({ length: 2_200, from: 1_660, to: 2_200 });
    // A later `--to` is the one that is meant.
    expect(askedOf(['--to', 'end', '--to', '1200'])?.to).toBe(1_200);
  });

  it('takes the rest: a step, how many rides, how many lines, and where the profiles go', () => {
    expect(
      askedOf(['--step', '1.5', '--rides', '5', '--top', '30', '--out', 'profiles']),
    ).toMatchObject({ step: 1.5, rides: 5, top: 30, out: 'profiles' });
  });

  it.each([
    [['--heading']],
    [['--heading', 'north']],
    [['--heading', '20,']],
    [['--heading', '360']],
    [['--heading', '-360']],
    [['--direction', '20']],
    [['--from', '2000', '--to', '1000']],
    [['--to', '3001']],
    [['--from', '-1']],
    [['--length', '0']],
    [['--step', '0']],
    [['--rides', '0']],
    [['--rides', '1.5']],
    [['--top', '0']],
    [['--to', 'start']],
    [['--step', '']],
    // #4768: the example `main.ts` gave, which threw, and a road a metre too short.
    [['--length', '2150', '--from', '1610', '--to', 'end']],
    [['--length', '2199']],
    [['--length', '1000', '--from', '0', '--to', '500']],
  ])('cannot read %j', (args) => {
    expect(askedOf(args)).toBeUndefined();
  });

  it('takes the shortest road that holds the town, and its usage says how short that is — #4768', () => {
    expect(SHORTEST_ROAD_METRES).toBe(2_200);
    expect(askedOf(['--length', '2200'])?.length).toBe(2_200);
    expect(askedOf(['--length', '2200', '--from', '1660', '--to', 'end'])).toMatchObject({
      from: 1_660,
      to: 2_200,
    });
    expect(USAGE).toContain('[--length <metres, 2200 or more>]');
  });

  it('builds a frame at `from`, every step after it, and none past `to`', () => {
    expect(frameDistances({ from: 10, to: 11, step: 0.25 })).toEqual([10, 10.25, 10.5, 10.75, 11]);
    expect(frameDistances({ from: 10, to: 10.6, step: 0.25 })).toEqual([10, 10.25, 10.5]);
    // A ride has a frame at its end, though three steps of 0.1 are a rounding past 0.3.
    expect(frameDistances({ from: 0, to: 0.3, step: 0.1 })).toHaveLength(4);
    const toTheEnd = frameDistances({ from: 2_995, to: 3_000, step: 0.1 });
    expect(toTheEnd).toHaveLength(51);
    expect(toTheEnd.at(-1)).toBeCloseTo(3_000, 9);
  });
});

/** A node's frame: `name` in script `scriptId`, starting at `line`, with the file name V8 gave that node. */
const frame = (
  functionName: string,
  scriptId: string,
  line: number,
  url: string,
): CpuProfile['nodes'][number]['callFrame'] => ({
  functionName,
  scriptId,
  url,
  lineNumber: line,
  columnNumber: 9,
});

/** A profile of three functions, one of them in two files and one with no name. */
const PROFILE: CpuProfile = {
  nodes: [
    { id: 1, callFrame: frame('groundTop', '7', 2853, 'file:///a/src/game/landform.ts') },
    { id: 2, callFrame: frame('topOfRowPair', '7', 2967, 'file:///a/src/game/landform.ts') },
    { id: 3, callFrame: frame('', '8', 40, 'file:///a/src/game/scene.ts') },
    { id: 4, callFrame: frame('groundTop', '9', 12, 'file:///a/src/game/other.ts') },
    // The same function reached by another path is another node.
    { id: 5, callFrame: frame('groundTop', '7', 2853, 'file:///a/src/game/landform.ts') },
  ],
  samples: [1, 2, 2, 3, 4, 5, 99],
  timeDeltas: [100, 300, 200, 50, 150, 200, 1_000],
};

describe('a function’s own time in a profile — #4749', () => {
  it('is the time of its samples, whichever way it was reached, the most first', () => {
    const { total, times } = selfTimes(PROFILE);
    expect(times).toEqual([
      { name: 'topOfRowPair', file: 'landform.ts', microseconds: 500 },
      { name: 'groundTop', file: 'landform.ts', microseconds: 300 },
      { name: 'groundTop', file: 'other.ts', microseconds: 150 },
      { name: '(anonymous)', file: 'scene.ts', microseconds: 50 },
    ]);
    // A sample of a node the profile does not have is no function's, and not the whole's.
    expect(total).toBe(1_000);
  });

  it('puts two that are level in the order of their names, so a report is the same text twice', () => {
    const level: CpuProfile = {
      nodes: [
        { id: 1, callFrame: frame('on', '2', 1, 'b.ts') },
        { id: 2, callFrame: frame('consider', '1', 1, 'a.ts') },
      ],
      samples: [1, 2],
      timeDeltas: [70, 70],
    };
    expect(selfTimes(level).times.map((each) => each.name)).toEqual(['consider', 'on']);
    const turned = { ...level, samples: [2, 1] };
    expect(selfTimes(turned).times.map((each) => each.name)).toEqual(['consider', 'on']);
  });

  it('is nothing in a profile with no samples', () => {
    expect(selfTimes({ nodes: PROFILE.nodes })).toEqual({ total: 0, times: [] });
  });
});

describe('a function is its script, line and column — #4768', () => {
  it('is one line though V8 left the file name off some of its nodes, and has its script’s file', () => {
    // As a profile this command wrote had `rowLimits`: three nodes, one with no file name.
    const split: CpuProfile = {
      nodes: [
        { id: 1, callFrame: frame('rowLimits', '7', 2687, 'file:///a/src/game/landform.ts') },
        { id: 2, callFrame: frame('rowLimits', '7', 2687, '') },
        { id: 3, callFrame: frame('rowLimits', '7', 2687, 'file:///a/src/game/landform.ts') },
        // And one V8 named on no node of its own: its file is its script's, from `rowLimits`.
        { id: 4, callFrame: frame('heightIn', '7', 3041, '') },
      ],
      samples: [1, 2, 3, 4, 2],
      timeDeltas: [100, 200, 300, 250, 50],
    };
    expect(selfTimes(split)).toEqual({
      total: 900,
      times: [
        { name: 'rowLimits', file: 'landform.ts', microseconds: 650 },
        { name: 'heightIn', file: 'landform.ts', microseconds: 250 },
      ],
    });
  });

  it('keeps two functions of one name apart, with no file name on either', () => {
    const twins: CpuProfile = {
      nodes: [
        { id: 1, callFrame: frame('consider', '7', 10, '') },
        { id: 2, callFrame: frame('consider', '9', 10, '') },
        // Two of one name in one script are two as well, by where each starts.
        { id: 3, callFrame: frame('consider', '9', 80, '') },
        { id: 4, callFrame: { ...frame('consider', '9', 80, ''), columnNumber: 30 } },
        { id: 5, callFrame: frame('on', '9', 200, 'file:///a/src/game/cross-streets.ts') },
      ],
      samples: [1, 2, 3, 4, 5],
      timeDeltas: [400, 300, 200, 100, 50],
    };
    expect(selfTimes(twins).times).toEqual([
      // No node of script 7 has a file name, so this one has none.
      { name: 'consider', file: '', microseconds: 400 },
      { name: 'consider', file: 'cross-streets.ts', microseconds: 300 },
      { name: 'consider', file: 'cross-streets.ts', microseconds: 200 },
      { name: 'consider', file: 'cross-streets.ts', microseconds: 100 },
      { name: 'on', file: 'cross-streets.ts', microseconds: 50 },
    ]);
  });

  it('keeps V8’s own entries apart, which share a script and have no place in it', () => {
    const own: CpuProfile = {
      nodes: [
        { id: 1, callFrame: { ...frame('(root)', '0', -1, ''), columnNumber: -1 } },
        { id: 2, callFrame: { ...frame('(program)', '0', -1, ''), columnNumber: -1 } },
        { id: 3, callFrame: { ...frame('(garbage collector)', '0', -1, ''), columnNumber: -1 } },
      ],
      samples: [2, 3, 3],
      timeDeltas: [40, 25, 35],
    };
    expect(selfTimes(own)).toEqual({
      total: 100,
      times: [
        { name: '(garbage collector)', file: '', microseconds: 60 },
        { name: '(program)', file: '', microseconds: 40 },
      ],
    });
  });
});

describe('the profiler’s own calls are in no share — #4768', () => {
  /** A ride of `ride` µs in `groundTop`, in a profile that took `start` µs to start and idled for 80. */
  const profiled = (ride: number, start: number): CpuProfile => ({
    nodes: [
      { id: 1, callFrame: frame('post', '40', 120, 'node:inspector') },
      // V8 leaves the file name off this script's nodes as it does off any other's.
      { id: 2, callFrame: frame('post', '40', 120, '') },
      { id: 3, callFrame: { ...frame('(idle)', '0', -1, ''), columnNumber: -1 } },
      { id: 4, callFrame: frame('groundTop', '7', 2853, 'file:///a/src/game/landform.ts') },
      { id: 5, callFrame: frame('topOfRowPair', '7', 2967, 'file:///a/src/game/landform.ts') },
      { id: 6, callFrame: { ...frame('(program)', '0', -1, ''), columnNumber: -1 } },
    ],
    samples: [1, 4, 5, 3, 6, 2],
    timeDeltas: [start / 2, ride * 0.6, ride * 0.3, 80, ride * 0.1, start / 2],
  });

  it('leaves starting and stopping the profiler, and idle time, out of the whole and out of the list', () => {
    const { total, times } = selfTimes(profiled(1_000, 200));
    expect(total).toBe(1_000);
    expect(times.map((each) => each.name)).toEqual(['groundTop', 'topOfRowPair', '(program)']);
  });

  it('so a function’s share of a short ride and of a long one are the same share', () => {
    // The start is a sixth of the short ride's profile and a fiftieth of the long one's.
    const share = (profile: CpuProfile): string | undefined =>
      reportLines(DEFAULT_ASKED, { heading: 0, frames: 10, cpuMillisecondsAFrame: [1], profile })
        .find((line) => line.includes('groundTop'))
        ?.slice(10, 17);
    expect(share(profiled(1_000, 200))).toBe(' 60.0 %');
    expect(share(profiled(10_000, 200))).toBe(' 60.0 %');
  });

  it('and the line above the list says what the shares are of', () => {
    expect(
      reportLines(DEFAULT_ASKED, {
        heading: 0,
        frames: 10,
        cpuMillisecondsAFrame: [1],
        profile: profiled(1_000, 200),
      })[2],
    ).toBe(OWN_TIME_LINE);
    expect(OWN_TIME_LINE).toContain("without the profiler's own calls and idle time");
  });
});

describe('a profile’s file is named by the heading ridden — #4768', () => {
  it('and by which ride on that heading it is, after the first', () => {
    expect(profileFileName(20, 1)).toBe('scene-heading-20.cpuprofile');
    expect(profileFileName(20, 2)).toBe('scene-heading-20-2.cpuprofile');
    expect(profileFileName(20, 3)).toBe('scene-heading-20-3.cpuprofile');
    expect(profileFileName(0, 1)).toBe('scene-heading-0.cpuprofile');
    expect(profileFileName(-30.5, 1)).toBe('scene-heading--30.5.cpuprofile');
  });
});

describe('the report says which way the road ran — #4749', () => {
  const measured = (heading: number): Measured => ({
    heading,
    frames: 10,
    cpuMillisecondsAFrame: [2.5, 2.25],
    profile: PROFILE,
  });

  it.each([
    [0, 'due north'],
    [20, '20° east of north'],
    [45, '45° east of north'],
    [-30, '30° west of north'],
  ])('a road at %d° is “%s”', (heading, text) => {
    expect(headingText(heading)).toBe(text);
    const [first] = reportLines({ ...DEFAULT_ASKED, rides: 2 }, measured(heading));
    expect(first).toBe(
      `road ${text}, 3000 m long; ridden from 950 m to 1490 m, 10 frames 0.36 m apart, ` +
        '2 rides after one to warm up',
    );
  });

  it('and says when the ride was to the road’s end', () => {
    const asked = askedOf(['--length', '2200', '--from', '1660', '--to', 'end']);
    if (asked === undefined) throw new Error('the command was not read');
    expect(reportLines(asked, measured(20))[0]).toContain(
      "road 20° east of north, 2200 m long; ridden from 1660 m to 2200 m, the road's end, ",
    );
    const short = { ...asked, to: 2_199 };
    expect(reportLines(short, measured(20))[0]).not.toContain('end');
    // One ride is a ride.
    expect(reportLines({ ...asked, rides: 1 }, measured(20))[0]).toContain(
      ', 1 ride after one to warm up',
    );
  });

  it('gives each ride’s scene time, the least first, and each function’s own time a frame', () => {
    const lines = reportLines({ ...DEFAULT_ASKED, rides: 2, top: 3 }, measured(20));
    expect(lines[1]).toBe('scene, CPU ms a frame, each ride: 2.250 2.500');
    // 500 µs over 2 rides of 10 frames is 0.025 ms a frame, and half of the profile.
    expect(lines.slice(3)).toEqual([
      '   0.0250  50.0 %  topOfRowPair  landform.ts',
      '   0.0150  30.0 %  groundTop  landform.ts',
      '   0.0075  15.0 %  groundTop  other.ts',
    ]);
  });
});
