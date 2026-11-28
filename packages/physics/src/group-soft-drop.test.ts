// SPDX-License-Identifier: Apache-2.0

/**
 * #3421: a soft drop on the real physics. Whole scripted rides
 * (`group-ride-testing.ts`) through `@onyourleft/domain` §`stepGroupRide` on
 * `groupRidePhysics`, with `kind: 'soft-drop'`: the drop rules from a climb's
 * start to its crest, and the no-drop rules everywhere else. One `describe`
 * for each criterion of the issue; the rule's own windows are in
 * `packages/domain/src/group-ride/drop.test.ts`.
 *
 * **On the climb** is read here as the line's own view read it: the tick's
 * `line.climbAheadM`, which is `lineClimbAheadM` at the front, 0 from a
 * climb's start to its crest.
 *
 * No case sets its own timeout (#1688): each ride is ridden once, in a hook.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { ROTATION_WINDOW_MS, type MemberView } from '@onyourleft/domain';
import { courseOf, FLAT_COURSE, HILLY_COURSE } from '@onyourleft/domain/group-ride-testing';

import {
  bot,
  RIDER,
  rideGroup,
  windowsOf,
  YOU,
  type Frame,
  type GroupRide,
} from './group-ride-testing';

const FLAT = courseOf(FLAT_COURSE);
const HILLY = courseOf(HILLY_COURSE);
/** 2.4 km with one short climb: 400 m at 6 % from 500 m. */
const SHORT_CLIMB = courseOf([
  [500, 0],
  [400, 6],
  [1_500, 0],
]);
const TARGET_KMH = 30;
/** Five bots and the rider last. */
const RIDER_LAST = [bot('b1'), bot('b2'), bot('b3'), bot('b4'), bot('b5'), RIDER];

const role = (frame: Frame) => frame.tick.rotation.roles[YOU];
const onTheClimb = (frame: Frame): boolean => frame.tick.line.climbAheadM === 0;
const at = (frame: Frame, id: string): MemberView => frame.at[id] as MemberView;

/** A ride ridden once, in a hook, and read by the cases of its `describe`. */
function ridden(script: () => GroupRide): () => GroupRide {
  let ride: GroupRide | undefined;
  beforeAll(() => {
    ride = script();
  });
  return () => {
    if (ride === undefined) throw new Error('the ride is ridden in beforeAll');
    return ride;
  };
}

/** The index of the first frame over the crest: off the climb, after a frame on it. */
function crestOf(frames: readonly Frame[]): number {
  return frames.findIndex(
    (frame, index) => index > 0 && onTheClimb(frames[index - 1] as Frame) && !onTheClimb(frame),
  );
}

describe('a rider at 70 % of the group’s power on the hilly course (criteria 1 and 2)', () => {
  const script = {
    course: HILLY,
    targetKmh: TARGET_KMH,
    line: RIDER_LAST,
    rider: { share: 0.7 },
  } as const;
  const soft = ridden(() => rideGroup({ ...script, kind: 'soft-drop' }));
  const noDrop = ridden(() => rideGroup(script));

  it('is dropped on the climb, and the line never waits on it, at any window', () => {
    const frames = soft().frames;
    const dropped = frames.find((frame) => role(frame) === 'dropped');
    expect(dropped).toBeDefined();
    expect(onTheClimb(dropped as Frame)).toBe(true);
    const climbing = windowsOf(frames).filter(onTheClimb);
    expect(climbing.length).toBeGreaterThan(60);
    for (const frame of climbing) expect(frame.phase).not.toBe('waiting');
  });

  it('regroups within one window of the crest, and has the rider back on the last wheel by the end', () => {
    const frames = soft().frames;
    const crest = crestOf(frames);
    expect(crest).toBeGreaterThan(0);
    const regrouped = frames.findIndex(
      (frame, index) => index >= crest && frame.phase === 'regrouping',
    );
    expect(regrouped).toBeGreaterThanOrEqual(crest);
    expect((frames[regrouped] as Frame).atMs - (frames[crest] as Frame).atMs).toBeLessThanOrEqual(
      ROTATION_WINDOW_MS,
    );
    // Dropped as the crest was crossed, and back in the line after it.
    expect(role(frames[crest] as Frame)).toBe('dropped');
    const back = frames.findIndex((frame, index) => index > crest && role(frame) === 'last-wheel');
    expect(back).toBeGreaterThan(crest);
    expect(soft().finishSeconds).not.toBeNull();
  });

  it('has the same rider waited for on the climb under no-drop: the rule makes the difference, not the course', () => {
    const climbing = windowsOf(noDrop().frames).filter(onTheClimb);
    expect(climbing.some((frame) => frame.phase === 'waiting')).toBe(true);
    expect(noDrop().frames.every((frame) => role(frame) !== 'dropped')).toBe(true);
  });
});

describe('on the flat a soft drop is a no-drop ride (criterion 3)', () => {
  // A rider who fades to half the group's power after a minute, so the no-drop rules have work to do.
  const script = {
    course: FLAT,
    targetKmh: TARGET_KMH,
    line: RIDER_LAST,
    seconds: 400,
    seed: 11,
    rider: { share: (seconds: number) => (seconds < 60 ? undefined : 0.5) },
  } as const;
  const soft = ridden(() => rideGroup({ ...script, kind: 'soft-drop' }));
  const noDrop = ridden(() => rideGroup(script));

  it('gives identical line states, tick for tick, for the same seed and rider', () => {
    expect(soft().frames.length).toBe(noDrop().frames.length);
    soft().frames.forEach((frame, index) => {
      const other = noDrop().frames[index] as Frame;
      expect(frame.tick.state, `tick ${String(index)}`).toStrictEqual(other.tick.state);
      expect(frame.tick.rotation.roles).toStrictEqual(other.tick.rotation.roles);
    });
    // And the no-drop rules did act: the line waited for the rider.
    expect(soft().frames.some((frame) => frame.phase === 'waiting')).toBe(true);
  });
});

describe('the regroup over the crest has no floor (criterion 4)', () => {
  // A rider at a quarter of the group's power: dropped on the climb, at a crawl over its top.
  const soft = ridden(() =>
    rideGroup({
      course: SHORT_CLIMB,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      kind: 'soft-drop',
      rider: { share: 0.25 },
    }),
  );

  it('rides a regrouping line under the speed of a rider crawling over the crest', () => {
    const frames = soft().frames;
    expect(frames.some((frame) => role(frame) === 'dropped')).toBe(true);
    const regrouping = windowsOf(frames).filter(
      (frame) => frame.phase === 'regrouping' && at(frame, YOU).speedMps > 0,
    );
    expect(regrouping.length).toBeGreaterThan(5);
    // A crawl: under half the plan's speed as the regroup began.
    const first = regrouping[0] as Frame;
    expect(at(first, YOU).speedMps).toBeLessThan(TARGET_KMH / 3.6 / 2);
    for (const frame of regrouping) {
      expect(frame.groupSpeedMps).toBeLessThan(at(frame, YOU).speedMps);
    }
  });
});
