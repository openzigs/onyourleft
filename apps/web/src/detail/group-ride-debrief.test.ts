// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a group ride's debrief counts** — #3310, ADR 0101 D-5.8. The pure
 * half: a scripted log whose answers are worked by hand in the fixture, read
 * by `group-ride-debrief.ts` §`groupRideDebrief`. The page's half, through the
 * real store, is `GroupRideDebriefSection.test.tsx`.
 */

import { metres, seconds } from '@onyourleft/domain';
import type { GroupRideFact } from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import { groupRideDebrief } from './group-ride-debrief';
import { GROUP_RIDE_WAITED as WAITED, GROUP_RIDE_WAITED_RIDE as WAITED_RIDE } from './testing';

describe('the group ride debrief — #3310', () => {
  it('counts the pulls and the times the scripted ride produced', () => {
    const debrief = groupRideDebrief(WAITED, WAITED_RIDE);
    expect(debrief).toStrictEqual({
      pulls: 2,
      frontSeconds: 180,
      averagePullSeconds: 90,
      draftSeconds: 330,
      withGroupSeconds: 540,
      gapsOpened: 1,
      gapsClosed: 1,
      targetSpeed: 30 / 3.6,
      riddenSpeed: 7.5,
      riddenOver: 'group',
      logCut: false,
      corrections: { count: 4, quiet: 1 },
    });
  });

  it('counts every correction, quiet marks included, and none as none — #3383', () => {
    const said: GroupRideFact = {
      ...WAITED,
      corrections: [{ at: 70, kind: 'close-gap', quiet: false }],
    };
    expect(groupRideDebrief(said, WAITED_RIDE).corrections).toStrictEqual({ count: 1, quiet: 0 });
    const quiet: GroupRideFact = {
      ...WAITED,
      corrections: [
        { at: 110, kind: 'close-gap', quiet: true },
        { at: 130, kind: 'close-gap', quiet: true },
      ],
    };
    expect(groupRideDebrief(quiet, WAITED_RIDE).corrections).toStrictEqual({ count: 2, quiet: 2 });
    expect(groupRideDebrief({ ...WAITED, corrections: [] }, WAITED_RIDE).corrections).toStrictEqual(
      { count: 0, quiet: 0 },
    );
  });

  it('counts no corrections for a fact kept before they were, rather than a nought — #3383', () => {
    const { corrections, ...before } = WAITED;
    void corrections;
    expect(groupRideDebrief(before, WAITED_RIDE).corrections).toBeUndefined();
  });

  it('counts one pull for a turn on the front logged twice, as the phase changed under it', () => {
    const fact: GroupRideFact = {
      ...WAITED,
      ridden: 100,
      log: [
        { at: 0, phase: 'steady', role: 'on-front', groupSpeed: 8 },
        { at: 30, phase: 'changing', role: 'on-front', groupSpeed: 8 },
        { at: 50, phase: 'changing', role: 'drifting-back', groupSpeed: 8 },
      ],
    };
    const debrief = groupRideDebrief(fact, WAITED_RIDE);
    expect(debrief.pulls).toBe(1);
    expect(debrief.frontSeconds).toBe(50);
    expect(debrief.averagePullSeconds).toBe(50);
    // Drifting back is with the group and not on a wheel.
    expect(debrief.withGroupSeconds).toBe(100);
    expect(debrief.draftSeconds).toBe(0);
  });

  it('ends the last entry on the group’s clock, not the recording’s — PR #3364’s delta review', () => {
    // A recording twice as long as the group ride: a HUD pause, or a ride on alone past the finish.
    const longer = { ...WAITED_RIDE, elapsedTime: seconds(1_200) };
    expect(groupRideDebrief(WAITED, longer).draftSeconds).toBe(330);
    expect(groupRideDebrief(WAITED, longer).withGroupSeconds).toBe(540);
  });

  it('reads a fact kept before #3310 to the recording’s end, from where the group began on it', () => {
    const { ridden, ...before } = WAITED;
    void ridden;
    // Begun 10 s into the recording: the group's 600 s end at the recording's 610.
    const kept: GroupRideFact = { ...before, startedAt: 10 };
    const debrief = groupRideDebrief(kept, { ...WAITED_RIDE, elapsedTime: seconds(610) });
    expect(debrief.draftSeconds).toBe(330);
    expect(debrief.withGroupSeconds).toBe(540);
    // Never before the last entry began.
    const short = groupRideDebrief(kept, { ...WAITED_RIDE, elapsedTime: seconds(1) });
    expect(short.draftSeconds).toBe(270);
  });

  it('counts the last kept entry of a cut log as nothing: what came after it is not known', () => {
    const debrief = groupRideDebrief({ ...WAITED, logCut: true }, WAITED_RIDE);
    expect(debrief.logCut).toBe(true);
    // The sitting-in entry at 540 s is the last kept: its 60 s are not counted.
    expect(debrief.draftSeconds).toBe(270);
    expect(debrief.withGroupSeconds).toBe(480);
  });

  it('has no average pull with no pull, and no average ridden with no distance', () => {
    const fact: GroupRideFact = {
      ...WAITED,
      riddenDistance: 0,
      log: [{ at: 0, phase: 'steady', role: 'in-line', groupSpeed: 8 }],
    };
    const debrief = groupRideDebrief(fact, WAITED_RIDE);
    expect(debrief.pulls).toBe(0);
    expect(debrief.averagePullSeconds).toBeUndefined();
    expect(debrief.riddenSpeed).toBeUndefined();
    expect(debrief.draftSeconds).toBe(600);
    // Nor with no time on the group's clock.
    const still = { ...fact, ridden: 0 };
    expect(groupRideDebrief(still, WAITED_RIDE).riddenSpeed).toBeUndefined();
    // A fact kept before #3449, on a ride with no distance.
    const { riddenDistance, ...before } = fact;
    void riddenDistance;
    const none = groupRideDebrief(before, { ...WAITED_RIDE, distance: metres(0) });
    expect(none.riddenSpeed).toBeUndefined();
  });

  it('averages the group’s own metres over its own clock, not the solo riding after its finish — #3449', () => {
    // The group's 4,500 m in 600 s ended at the finish; the rider kept
    // riding, alone, 6,000 m more in 600 s more, so the recording's whole
    // average is 10,500 m in 1,200 s: 31.5 km/h, not the group's 27.
    const onAlone = {
      distance: metres(10_500),
      movingTime: seconds(1_200),
      elapsedTime: seconds(1_200),
    };
    const debrief = groupRideDebrief(WAITED, onAlone);
    expect(debrief.riddenSpeed).toBe(7.5);
    expect(debrief.riddenOver).toBe('group');
    // The group's clock, not the moving time: a group that waited counts its wait.
    const waitedLonger = groupRideDebrief({ ...WAITED, ridden: 750 }, onAlone);
    expect(waitedLonger.riddenSpeed).toBe(6);
  });

  it('reads a fact kept before #3449 from the whole ride, and says so', () => {
    const { riddenDistance, ...before } = WAITED;
    void riddenDistance;
    const onAlone = { ...WAITED_RIDE, distance: metres(10_500), movingTime: seconds(1_200) };
    const debrief = groupRideDebrief(before, onAlone);
    expect(debrief.riddenSpeed).toBe(8.75);
    expect(debrief.riddenOver).toBe('ride');
    // And a fact from before #3310, with no clock of its own either.
    const { ridden, ...older } = before;
    void ridden;
    expect(groupRideDebrief(older, onAlone)).toMatchObject({
      riddenSpeed: 8.75,
      riddenOver: 'ride',
    });
  });
});
