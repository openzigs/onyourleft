// SPDX-License-Identifier: Apache-2.0

/**
 * #3420: a drop ride on the real physics. Whole scripted rides
 * (`group-ride-testing.ts`) through `@onyourleft/domain` §`stepGroupRide` on
 * `groupRidePhysics`, with `kind: 'drop'`, one `describe` for each criterion
 * of the issue that a ride answers. The warning's own table, a window at a
 * time, is `packages/domain/src/group-ride/drop.test.ts`.
 *
 * No case sets its own timeout (#1688): each ride is ridden once, in a hook.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import {
  GROUP_DROP_WARNING_MS,
  GROUP_LEDGER_BAND,
  gradeAt,
  ROTATION_RIDER_WHEEL_BAND_METRES,
  startCues,
  stepCues,
  type CueKind,
  type MemberView,
} from '@onyourleft/domain';
import { courseOf, FLAT_COURSE } from '@onyourleft/domain/group-ride-testing';

import { groupRidePhysics } from './group-ride';
import {
  bot,
  RIDER,
  RIDER_MASS_KILOGRAMS,
  rideGroup,
  TICK_SECONDS,
  windowsOf,
  YOU,
  type Frame,
  type GroupRide,
} from './group-ride-testing';

const FLAT = courseOf(FLAT_COURSE);
const TARGET_KMH = 30;
/** Five bots and the rider last: the usual place to lose a wheel. */
const RIDER_LAST = [bot('b1'), bot('b2'), bot('b3'), bot('b4'), bot('b5'), RIDER];

const at = (frame: Frame, id: string): MemberView => frame.at[id] as MemberView;
const role = (frame: Frame) => frame.tick.rotation.roles[YOU];
const front = (frame: Frame): string => frame.order[0] as string;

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

/** Holds the wheel for a minute, then fades to half the group's power for the rest of the ride. */
const FADES = (seconds: number): number | undefined => (seconds < 60 ? undefined : 0.5);

/** Holds the wheel, fades to a quarter of the group's power from 30 s to 60 s, then holds the wheel again. */
const FADES_AND_COMES_BACK = (seconds: number): number | undefined =>
  seconds >= 30 && seconds < 60 ? 0.25 : undefined;

/** The cue kinds a ride's ticks select, in order, through the selector the game runs. */
function cuesOf(ride: GroupRide): readonly { readonly atMs: number; readonly kind: CueKind }[] {
  let state = startCues(0);
  const said: { atMs: number; kind: CueKind }[] = [];
  for (const frame of ride.frames) {
    const step = stepCues(state, {
      rotation: frame.tick.rotation,
      line: frame.tick.line,
      powerWatts: frame.riderWatts,
      thresholdWatts: null,
      warningEndsAtMs: frame.tick.warningEndsAtMs,
    });
    state = step.state;
    if (step.cue !== null) said.push({ atMs: frame.atMs, kind: step.cue.kind });
  }
  return said;
}

describe('a rider who fades to half the group’s power on a drop ride (criterion 1)', () => {
  const drop = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      kind: 'drop',
      rider: { share: FADES },
    }),
  );
  const noDrop = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      seconds: 400,
      rider: { share: FADES },
    }),
  );

  it('is dropped, and the line never waits or regroups, at any tick', () => {
    expect(drop().frames.some((frame) => role(frame) === 'dropped')).toBe(true);
    for (const frame of drop().frames) {
      expect(['waiting', 'regrouping']).not.toContain(frame.phase);
      expect(frame.tick.state.noDrop.sweep).toBeNull();
      expect(frame.tick.state.noDrop.easedSpeedMps).toBeNull();
    }
  });

  it('has the line’s front at the plan’s speed, within the ledger’s band, for the whole ride', () => {
    const plan = drop().plan;
    let worst = 0;
    // From the line's first steady window on: it forms up at the rider's speed first.
    const formed = drop().frames.findIndex((frame) => frame.phase !== 'forming');
    expect(formed).toBeGreaterThan(-1);
    for (const frame of windowsOf(drop().frames.slice(formed))) {
      const id = front(frame);
      const asked: number = plan.speedNowAt(at(frame, id).distanceM);
      worst = Math.max(worst, Math.abs(at(frame, id).speedMps / asked - 1));
    }
    expect(worst).toBeLessThanOrEqual(GROUP_LEDGER_BAND);
    // And the group makes its stated average: the plan's time for the course, to within 1 %.
    const planned = (FLAT.totalDistance as number) / (TARGET_KMH / 3.6);
    expect(drop().finishSeconds).not.toBeNull();
    expect(Math.abs((drop().finishSeconds as number) / planned - 1)).toBeLessThan(0.01);
  });

  it('waits for the same rider on a no-drop ride: the kind reaches the rules, not the course', () => {
    expect(noDrop().frames.some((frame) => frame.phase === 'waiting')).toBe(true);
    expect(noDrop().frames.every((frame) => role(frame) !== 'dropped')).toBe(true);
  });
});

describe('the warning, once a departure, before the rider is dropped (criterion 2)', () => {
  const drop = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      kind: 'drop',
      seconds: 240,
      rider: { share: FADES_AND_COMES_BACK },
    }),
  );

  it('is selected once for the departure, and dropped follows it after the warning’s length beyond the reach', () => {
    const said = cuesOf(drop());
    const warnings = said.filter((each) => each.kind === 'drop-warning');
    const dropped = said.filter((each) => each.kind === 'dropped');
    expect(warnings).toHaveLength(1);
    expect(dropped).toHaveLength(1);
    const first = drop().frames.find((frame) => role(frame) === 'dropped') as Frame;
    expect(first.atMs - (warnings[0]?.atMs as number)).toBe(GROUP_DROP_WARNING_MS);
    expect(dropped[0]?.atMs).toBe(first.atMs);
    // Off the back for the whole countdown.
    for (const frame of drop().frames) {
      if (frame.atMs >= (warnings[0]?.atMs as number) && frame.atMs < first.atMs) {
        expect(role(frame)).toBe('off-the-back');
      }
    }
  });
});

describe('a dropped rider who rides back onto the last wheel (criterion 3)', () => {
  const drop = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      kind: 'drop',
      seconds: 240,
      rider: { share: FADES_AND_COMES_BACK },
    }),
  );

  it('holds last-wheel again through stepGroupRide, inside the rider’s wheel band of the line’s last bot', () => {
    const frames = drop().frames;
    const droppedAt = frames.findIndex((frame) => role(frame) === 'dropped');
    expect(droppedAt).toBeGreaterThan(0);
    const back = frames.findIndex((frame, index) => index > droppedAt && role(frame) !== 'dropped');
    expect(back).toBeGreaterThan(droppedAt);
    const rejoined = frames[back] as Frame;
    expect(role(rejoined)).toBe('last-wheel');
    expect(rejoined.order.at(-1)).toBe(YOU);
    const last = rejoined.tick.state.rotation.order.at(-2) as string;
    expect(at(rejoined, last).distanceM - at(rejoined, YOU).distanceM).toBeLessThanOrEqual(
      ROTATION_RIDER_WHEEL_BAND_METRES,
    );
    // Not dropped again for the rest of the ride: they hold the wheel.
    expect(frames.slice(back).every((frame) => role(frame) !== 'dropped')).toBe(true);
  });

  it('hears back-in-line once, as they take the wheel, and nothing else while dropped', () => {
    const said = cuesOf(drop());
    const droppedAt = drop().frames.find((frame) => role(frame) === 'dropped')?.atMs as number;
    const backAt = drop().frames.find(
      (frame) => frame.atMs > droppedAt && role(frame) !== 'dropped',
    )?.atMs as number;
    // The first cue after the drop's own is the re-join, in the window they took the wheel.
    expect(said.find((each) => each.atMs > droppedAt)).toEqual({
      atMs: backAt,
      kind: 'back-in-line',
    });
    expect(
      said.filter((each) => each.atMs >= droppedAt && each.atMs < backAt).map((each) => each.kind),
    ).toEqual(['dropped']);
  });
});

// At half the group's power throughout: a power that is always the rider's
// own, where holding a wheel would use the script's brake (a rider on a
// trainer has none), so the solo ride below is the same power to the watt.
describe('the rider’s physics is never tethered on a drop ride (criterion 4)', () => {
  const drop = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      kind: 'drop',
      seconds: 120,
      rider: { share: 0.5 },
    }),
  );
  const own = groupRidePhysics(RIDER_MASS_KILOGRAMS);

  it('gives the speed of the same power trace at the same draft factors ridden solo, at every tick', () => {
    const frames = drop().frames;
    expect(frames.some((frame) => role(frame) === 'dropped')).toBe(true);
    expect(frames.some((frame) => (frame.draft[YOU] as number) < 1)).toBe(true);
    let solo = at(frames[0] as Frame, YOU);
    for (const frame of frames) {
      expect(at(frame, YOU).speedMps).toBe(solo.speedMps);
      expect(at(frame, YOU).distanceM).toBe(solo.distanceM);
      solo = own.advance(
        solo,
        frame.riderWatts,
        gradeAt(FLAT, solo.distanceM),
        TICK_SECONDS,
        frame.draft[YOU] as number,
      );
    }
  });
});
