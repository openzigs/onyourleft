// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3421, from the tablet (combo-1128c): on a soft drop's climb the group rode
 * at about the dropped rider's own pace, and the gap to it once closed while
 * the rider was still dropped. The `weak` rider rides {@link CLIMB_COURSE} on
 * a soft drop: dropped on the climb, the line rides its plan to the crest and
 * never holds for them on the way up, an easing half way included; and over
 * the crest it regroups for them, and they are back on.
 */

import { describe, expect, it } from 'vitest';

import { courseOf } from '@onyourleft/domain/group-ride-testing';

import { CLIMB_COURSE } from './courses';
import { rideScripted } from './ride';

/** The owner's ride: an average of 14 mph chosen, in km/h. */
const TABLET_TARGET_KMH = 22.5;

describe('a soft drop on the climb course — #3421', () => {
  const ride = rideScripted({
    rider: 'weak',
    course: { name: 'climb', profile: courseOf(CLIMB_COURSE) },
    kind: 'soft-drop',
    targetKmh: TABLET_TARGET_KMH,
  });
  const { windows } = ride;
  const firstDropped = windows.findIndex((each) => each.role === 'dropped');
  const regroup = windows.findIndex((each) => each.phase === 'regrouping');

  it('drops the weak rider on the climb, and regroups for them over its crest', () => {
    expect(firstDropped).toBeGreaterThanOrEqual(0);
    expect(regroup).toBeGreaterThan(firstDropped);
    const back = windows.findIndex((each, index) => index > regroup && each.role !== 'dropped');
    expect(back).toBeGreaterThan(regroup);
  });

  it('never holds for the dropped rider on the way up: the line rides its plan to the crest', () => {
    const upTheClimb = windows.slice(firstDropped, regroup);
    expect(upTheClimb.length).toBeGreaterThan(60);
    const held = upTheClimb.filter(
      (each) => each.phase === 'waiting' || each.phase === 'regrouping',
    );
    expect(held.map((each) => `${String(each.seconds)} s ${each.phase}`)).toEqual([]);
    // Never stood still, nor down at the rider's own pace: the plan's climbing speed or more.
    const slowest = Math.min(...upTheClimb.map((each) => each.groupSpeedMps));
    expect(slowest).toBeGreaterThan(3.5);
  });
});
