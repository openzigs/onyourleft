// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4749: what `scene:profile` is asked and what it prints. The report's
 * first line is the point of it: #4709's profile rode the made-up town due
 * north and said so nowhere, and its figure was a third of what the same
 * cost came to on a road turned 20°.
 */

import { describe, expect, it } from 'vitest';

import {
  askedOf,
  DEFAULT_ASKED,
  frameDistances,
  headingText,
  reportLines,
  selfTimes,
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
  ])('cannot read %j', (args) => {
    expect(askedOf(args)).toBeUndefined();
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

/** A profile of three functions, one of them in two files and one with no name. */
const PROFILE: CpuProfile = {
  nodes: [
    { id: 1, callFrame: { functionName: 'groundTop', url: 'file:///a/src/game/landform.ts' } },
    { id: 2, callFrame: { functionName: 'topOfRowPair', url: 'file:///a/src/game/landform.ts' } },
    { id: 3, callFrame: { functionName: '', url: 'file:///a/src/game/scene.ts' } },
    { id: 4, callFrame: { functionName: 'groundTop', url: 'file:///a/src/game/other.ts' } },
    // The same function reached by another path is another node.
    { id: 5, callFrame: { functionName: 'groundTop', url: 'file:///a/src/game/landform.ts' } },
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
        { id: 1, callFrame: { functionName: 'on', url: 'b.ts' } },
        { id: 2, callFrame: { functionName: 'consider', url: 'a.ts' } },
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
