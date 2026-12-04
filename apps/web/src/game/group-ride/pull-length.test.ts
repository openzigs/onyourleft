// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3631, the owner's request of 2026-12-02: *"should be able to dynamically
 * set pull length while riding"*. The game's own session
 * (`line-testing.ts`: three bots, the rider on the last wheel at a live
 * power, holding the group's speed on the front and never pressing pull off)
 * with the rider's presses made through `ride-group.ts`
 * §`changeGroupPullLength`, read back through the strip the HUD draws and the
 * cue the selector says.
 */

import { describe, expect, it } from 'vitest';

import {
  GROUP_RIDE_CODE_VERSION,
  ROTATION_RIDER_GRACE_MS,
  ROTATION_RIDER_PULL_MS,
  ROTATION_RIDER_THROUGH_MS,
} from '@onyourleft/domain';

import { GROUP_WALKTHROUGH_RIDER_PULL_MS } from './choice';
import { rideLine, type LineFrame, type LineScript } from './line-testing';
import {
  changeGroupPullLength,
  GROUP_RIDE_RIDER_ID,
  groupRideFact,
  groupRideStrip,
  groupRideTimed,
  type GroupRideSession,
} from './ride-group';
import {
  GROUP_PULL_SECONDS_LEAST,
  GROUP_PULL_SECONDS_MOST,
  GROUP_PULL_SECONDS_STEP,
  type GroupPullChange,
} from './rider-input';

/** A rider who holds the front at the group's speed for as long as they are left there. */
const HOLDS = { bots: 3, powerWatts: 180, pullSeconds: 600 } as const;

const started = (script: Partial<LineScript> = {}): GroupRideSession =>
  (rideLine({ ...HOLDS, seconds: 0, ...script })[0] as LineFrame).session;

/** `session` after `presses` presses of `change`. */
function pressed(
  session: GroupRideSession,
  change: GroupPullChange,
  presses: number,
): GroupRideSession {
  let now = session;
  for (let press = 0; press < presses; press += 1) now = changeGroupPullLength(now, change);
  return now;
}

/** The rider's pull running in `session`, or `undefined` off the front. */
const riderPull = (session: GroupRideSession): { fromMs: number; endsAtMs: number } | undefined => {
  const { pull } = session.state.rotation;
  return pull !== null && pull.by === GROUP_RIDE_RIDER_ID ? pull : undefined;
};

/**
 * A ride on which the rider presses `change` `presses` times, once, `afterSeconds` into their
 * first pull; `afterSeconds` `undefined`, five seconds into the ride, on a wheel.
 */
function ridden(
  change: GroupPullChange,
  presses: number,
  afterSeconds: number | undefined,
  seconds = 260,
): { readonly frames: readonly LineFrame[]; readonly pressedAt: number } {
  let pressedAt: number | undefined;
  const frames = rideLine({
    ...HOLDS,
    seconds,
    told: (session, at) => {
      if (pressedAt !== undefined) return session;
      const pull = riderPull(session);
      const due =
        afterSeconds === undefined
          ? at >= 5
          : pull !== undefined && session.state.atMs - pull.fromMs >= afterSeconds * 1_000;
      if (!due) return session;
      pressedAt = session.state.atMs / 1_000;
      return pressed(session, change, presses);
    },
  });
  if (pressedAt === undefined) throw new Error('the scripted rider never pressed');
  return { frames, pressedAt };
}

/** The ride time each new cue of `kind` was selected at, seconds. */
function cuedAt(frames: readonly LineFrame[], kind: string): number[] {
  return frames.flatMap(({ session }, index) =>
    session.cue?.kind === kind && session.cue !== frames[index - 1]?.session.cue
      ? [session.cue.atSeconds]
      : [],
  );
}

/** When the rider's first pull began, seconds. */
function firstPullFrom(frames: readonly LineFrame[]): number {
  const frame = frames.find(({ session }) => riderPull(session) !== undefined) as LineFrame;
  return (riderPull(frame.session)?.fromMs as number) / 1_000;
}

describe('the pull’s length the session holds — #3631', () => {
  it('begins at the rotation’s 30 s, and at the first ride’s 15 s', () => {
    expect(started().riderPullSeconds).toBe(ROTATION_RIDER_PULL_MS / 1_000);
    expect(started({ walkthrough: true }).riderPullSeconds).toBe(
      GROUP_WALKTHROUGH_RIDER_PULL_MS / 1_000,
    );
  });

  it('a press is a step of 10 s, from 10 s to 2 min, and at either end changes nothing', () => {
    const from = started();
    expect(changeGroupPullLength(from, 'longer').riderPullSeconds).toBe(40);
    expect(changeGroupPullLength(from, 'shorter').riderPullSeconds).toBe(20);
    const longest = pressed(from, 'longer', 30);
    expect(longest.riderPullSeconds).toBe(GROUP_PULL_SECONDS_MOST);
    // At the end: the same session, so nothing more is kept and nothing is drawn again.
    expect(changeGroupPullLength(longest, 'longer')).toBe(longest);
    const shortest = pressed(from, 'shorter', 30);
    expect(shortest.riderPullSeconds).toBe(GROUP_PULL_SECONDS_LEAST);
    expect(changeGroupPullLength(shortest, 'shorter')).toBe(shortest);
    // Every length on the way is a whole step.
    let session = shortest;
    const seen: number[] = [];
    while (session.riderPullSeconds < GROUP_PULL_SECONDS_MOST) {
      session = changeGroupPullLength(session, 'longer');
      seen.push(session.riderPullSeconds);
    }
    expect(seen).toStrictEqual(
      Array.from({ length: 11 }, (_, index) => 20 + index * GROUP_PULL_SECONDS_STEP),
    );
    // The first ride's 15 s goes to the step either side of it.
    const walking = started({ walkthrough: true });
    expect(changeGroupPullLength(walking, 'longer').riderPullSeconds).toBe(20);
    expect(changeGroupPullLength(walking, 'shorter').riderPullSeconds).toBe(10);
  });

  it('keeps each length chosen with its ride time, and none for a press that changed nothing', () => {
    const { frames, pressedAt } = ridden('longer', 12, undefined, 20);
    const end = (frames.at(-1) as LineFrame).session;
    // Twelve presses from 30 s: nine reach 2 min, and three more change nothing.
    expect(end.riderPullSeconds).toBe(GROUP_PULL_SECONDS_MOST);
    const fact = groupRideFact(groupRideTimed(end, 0));
    expect(fact?.presses).toStrictEqual(
      Array.from({ length: 9 }, (_, index) => ({
        at: pressedAt,
        press: 'pull-length',
        seconds: 40 + index * GROUP_PULL_SECONDS_STEP,
      })),
    );
    // Kept under the rules that take the length: a replay hands the line these.
    expect(fact?.version).toBe(GROUP_RIDE_CODE_VERSION);
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(16);
    // A ride on which nothing is pressed keeps no presses at all.
    const plain = (rideLine({ ...HOLDS, seconds: 20 }).at(-1) as LineFrame).session;
    expect('presses' in (groupRideFact(groupRideTimed(plain, 0)) ?? {})).toBe(false);
  });
});

describe('on the front, the pull running moves with it — #3631', () => {
  const GRACE = ROTATION_RIDER_GRACE_MS / 1_000;
  const THROUGH = (ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS) / 1_000;

  it('longer: the countdown gains the step, and the pull-off ask is at the new end', () => {
    // Ten seconds into a 30 s pull, two presses: 50 s.
    const { frames, pressedAt } = ridden('longer', 2, 10);
    const from = firstPullFrom(frames);
    expect(pressedAt - from).toBeCloseTo(10, 1);
    const at = frames.findIndex(({ session }) => session.state.atMs / 1_000 >= pressedAt);
    const before = groupRideStrip((frames[at] as LineFrame).session, true).pullLeftSeconds;
    expect(before).toBe(20);
    // The rotation takes it at its next window, within a second: 40 s left of 50.
    const after = frames
      .slice(at, at + 25)
      .map(({ session }) => groupRideStrip(session, true).pullLeftSeconds);
    expect(Math.max(...(after as number[]))).toBe(40);
    expect(after.at(-1)).toBeGreaterThanOrEqual(39);
    // Asked at the new end, not at 30 s; then the grace and the come-through follow it.
    const asks = cuedAt(frames, 'pull-off');
    expect(asks[0]).toBeCloseTo(from + 50, 0);
    expect(asks[1]).toBeCloseTo(from + 50 + GRACE, 0);
    expect(cuedAt(frames, 'coming-through')[0]).toBeCloseTo(from + 50 + THROUGH, 0);
    // And the strip counts the new pull down to nought, never up again.
    const off = frames.findIndex(({ session }, index) => index > at && session.role !== 'on-front');
    const counted = frames
      .slice(at + 25, off)
      .map(({ session }) => groupRideStrip(session, true).pullLeftSeconds)
      .filter((left): left is number => left !== undefined);
    expect(counted).toContain(0);
    expect(
      counted.every((left, index) => index === 0 || left <= (counted[index - 1] as number)),
    ).toBe(true);
  });

  it('shorter, to an end still to come: the countdown loses the step, and the ask is there', () => {
    // Five seconds into a 30 s pull, one press: 20 s.
    const { frames, pressedAt } = ridden('shorter', 1, 5);
    const from = firstPullFrom(frames);
    const at = frames.findIndex(({ session }) => session.state.atMs / 1_000 >= pressedAt);
    expect(groupRideStrip((frames[at] as LineFrame).session, true).pullLeftSeconds).toBe(25);
    expect(groupRideStrip((frames[at + 25] as LineFrame).session, true).pullLeftSeconds).toBe(14);
    const asks = cuedAt(frames, 'pull-off');
    expect(asks[0]).toBeCloseTo(from + 20, 0);
    expect(asks[1]).toBeCloseTo(from + 20 + GRACE, 0);
    expect(cuedAt(frames, 'coming-through')[0]).toBeCloseTo(from + 20 + THROUGH, 0);
  });

  it('shorter than the time already ridden: asked at once, and the rider keeps the grace and the come-through from then', () => {
    // Twenty-five seconds into a 30 s pull, two presses: 10 s, which is past.
    const { frames, pressedAt } = ridden('shorter', 2, 25);
    const asks = cuedAt(frames, 'pull-off');
    expect(asks[0]).toBeGreaterThanOrEqual(pressedAt);
    expect((asks[0] as number) - pressedAt).toBeLessThanOrEqual(1.05);
    // The countdown reads nought from the ask.
    const asked = frames.find(({ session }) => session.cue?.kind === 'pull-off');
    expect(groupRideStrip((asked as LineFrame).session, true).pullLeftSeconds).toBe(0);
    // Not brought round the second after: the repeat and the come-through are counted from the ask.
    expect((asks[1] as number) - (asks[0] as number)).toBeCloseTo(GRACE, 0);
    const through = cuedAt(frames, 'coming-through')[0] as number;
    expect(through - (asks[0] as number)).toBeCloseTo(THROUGH, 0);
    const onFrontUntil = frames.find(
      ({ session, at }) => at > pressedAt && session.role !== 'on-front',
    ) as LineFrame;
    expect(onFrontUntil.at - pressedAt).toBeGreaterThan(THROUGH - 1.5);
  });
});

describe('off the front, it is the next pull’s, and the bots’ pulls are unchanged — #3631', () => {
  it('the rider’s next pull is the length chosen, and every bot before it rode the plain ride', () => {
    const plain = rideLine({ ...HOLDS, seconds: 200 });
    // Five seconds in, on the last wheel, three presses: 60 s.
    const { frames, pressedAt } = ridden('longer', 3, undefined, 200);
    expect(pressedAt).toBeCloseTo(5, 1);
    const turn = frames.findIndex(({ session }) => riderPull(session) !== undefined);
    const plainTurn = plain.findIndex(({ session }) => riderPull(session) !== undefined);
    // Their turn comes on the same step, and to that step every bot is where the plain ride has it.
    expect(turn).toBe(plainTurn);
    expect(turn).toBeGreaterThan(500);
    for (const index of [turn - 1, Math.floor(turn / 2), 200]) {
      const chosen = (frames[index] as LineFrame).session;
      const same = (plain[index] as LineFrame).session;
      expect(chosen.state.bots).toStrictEqual(same.state.bots);
      expect(chosen.state.rotation.pull).toStrictEqual(same.state.rotation.pull);
      expect(chosen.state.rotation.order).toStrictEqual(same.state.rotation.order);
    }
    // The pull is 60 s where the plain ride's is 30 s, and the strip counts it from there.
    const pull = riderPull((frames[turn] as LineFrame).session);
    expect(((pull?.endsAtMs ?? 0) - (pull?.fromMs ?? 0)) / 1_000).toBe(60);
    const plainPull = riderPull((plain[plainTurn] as LineFrame).session);
    expect(((plainPull?.endsAtMs ?? 0) - (plainPull?.fromMs ?? 0)) / 1_000).toBe(30);
    const onFront = frames.find(({ session }) => session.role === 'on-front') as LineFrame;
    expect(groupRideStrip(onFront.session, true).pullLeftSeconds).toBeGreaterThanOrEqual(59);
    expect(cuedAt(frames, 'pull-off')[0]).toBeCloseTo((pull?.fromMs ?? 0) / 1_000 + 60, 0);
  });
});
