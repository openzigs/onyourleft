// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The first-ride walkthrough** — #3425: one slow rotation, each step said
 * on the cue line **before** the change it names, through the real session
 * (`ride-group.ts`) on the real physics, with a rider placed where a clean
 * rider would be frame by frame (the rider is read and never written, so a
 * test may place them).
 *
 * The line's own log (`GroupRideSession.log`, what the ride keeps) is the
 * clock the sentences are held to: a sentence's frame is earlier than the
 * frame the change it names first appears in the log.
 */

import { describe, expect, it } from 'vitest';

import { ROTATION_WINDOW_MS, type RiderRole } from '@onyourleft/domain';

import { northRoute } from '../route-fixtures-testing';
import { SIMULATION_STEP_SECONDS } from '../simulation';
import {
  GROUP_RIDE_CUE_SHOWN_SECONDS,
  GROUP_RIDE_CUE_TEXT,
  GROUP_RIDE_WALKTHROUGH_TEXT,
  groupRideCueShowing,
} from '../hud/group-ride-hud';

import {
  GROUP_WALKTHROUGH_FALLBACK_SPEED,
  GROUP_WALKTHROUGH_RIDER_PULL_MS,
  groupWalkthroughChoice,
} from './choice';
import { solveGroupPlanAnswer, type GroupPlanWant } from './plan-solve';
import {
  GROUP_RIDE_RIDER_ID,
  groupRetargetWant,
  groupRideFact,
  groupRideLineOf,
  groupRideTimed,
  pressGroupPullOff,
  setGroupSitIn,
  startGroupRideSession,
  stepGroupRideSession,
  takeGroupRetarget,
  type GroupRideSession,
} from './ride-group';
import { WALKTHROUGH_STEPS, type WalkthroughStep } from './walkthrough';

const FLAT = northRoute(20_000, () => 0);
const FRAME_MS = 250;

/** The walkthrough on the flat with no suggestion: three bots at 22 km/h. */
function walkthroughStart(): GroupRideSession {
  const choice = groupWalkthroughChoice(FLAT, undefined);
  if (choice === undefined) throw new Error('no walkthrough on the flat');
  const session = startGroupRideSession({
    choice,
    profile: FLAT,
    riderDistance: 0,
    riderSpeed: choice.targetSpeed,
    seed: 7,
  });
  if (session === undefined) throw new Error('the walkthrough did not start');
  return session;
}

/** What one frame left: the session, and the sentence on the cue line as the HUD shows it. */
interface Frame {
  readonly session: GroupRideSession;
  readonly line: string | undefined;
}

const lineOn = (session: GroupRideSession): string | undefined =>
  groupRideCueShowing(groupRideLineOf(session), session.state.atMs / 1_000);

/** How the scripted rider ends their pull. */
type Ending = 'press-at-target' | 'never-press' | 'overstay';

/**
 * A rider who holds the wheel: on the wheel ahead while in the line; at the
 * group's speed on the front, until the pull's target, where they press pull
 * off (`press-at-target`, on the frame after *Pull off now* is shown) or
 * ease under the group's speed and never press (`never-press`, so the fade
 * rule brings the line round), or hold the group's speed and never press
 * (`overstay`, so the next rider comes through, #3499); easing while drifting
 * back; on the last wheel after. `sitIn` turns sitting in on, then off, at those seconds.
 *
 * A press, and a sit-in choice, is a frame of its own: the HUD redraws for it
 * before the next steps run.
 */
function holdTheWheel(
  from: GroupRideSession,
  seconds: number,
  ending: Ending,
  sitIn?: { readonly from: number; readonly to: number },
): readonly Frame[] {
  let session = from;
  const frames: Frame[] = [{ session, line: lineOn(session) }];
  const last = (ids: readonly string[]): string => ids[ids.length - 1] as string;
  const gap = (session.state.bots[last(session.botIds)]?.distanceM ?? 0) - session.rider.distanceM;
  const frame = FRAME_MS / 1_000;
  for (let at = FRAME_MS; at <= seconds * 1_000; at += FRAME_MS) {
    const { order, pull } = session.state.rotation;
    const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
    const pastTarget =
      seat === 0 && pull !== null && session.state.atMs >= pull.endsAtMs && !session.sittingIn;
    // At the target: the frame after the walkthrough's *Pull off now* is shown.
    const toldToPullOff = session.walkthrough?.step === 'pull-off';
    if (ending === 'press-at-target' && toldToPullOff && session.role === 'on-front') {
      const pressed = pressGroupPullOff(session);
      if (pressed !== session) {
        session = pressed;
        frames.push({ session, line: lineOn(session) });
      }
    }
    if (sitIn !== undefined && (at === sitIn.from * 1_000 || at === sitIn.to * 1_000)) {
      session = setGroupSitIn(session, at === sitIn.from * 1_000);
      frames.push({ session, line: lineOn(session) });
    }
    const wheel = seat > 0 ? order[seat - 1] : seat < 0 ? last(order) : undefined;
    const ahead = wheel === undefined ? undefined : session.state.bots[wheel];
    let rider = session.rider;
    if (seat === 0) {
      const fade = pastTarget && ending === 'never-press';
      const speedMps = fade ? Math.max(0, session.groupSpeedMps - 1) : session.groupSpeedMps;
      rider = { distanceM: rider.distanceM + speedMps * frame, speedMps };
    } else if (seat < 0 && session.role === 'drifting-back') {
      const speedMps = 0.85 * session.groupSpeedMps;
      rider = { distanceM: rider.distanceM + speedMps * frame, speedMps };
    } else if (ahead !== undefined) {
      rider = {
        distanceM: ahead.distanceM + ahead.speedMps * frame - gap,
        speedMps: ahead.speedMps,
      };
    }
    session = stepGroupRideSession(session, {
      ticks: Math.round(frame / SIMULATION_STEP_SECONDS),
      rider,
      riderStopped: false,
      powerWatts: 150,
      thresholdWatts: null,
    });
    frames.push({ session, line: lineOn(session) });
  }
  return frames;
}

/** Each sentence the cue line showed, once, in order, with the frame it first showed in. */
function sentencesOf(
  frames: readonly Frame[],
): { readonly text: string; readonly frame: number }[] {
  const said: { text: string; frame: number }[] = [];
  frames.forEach(({ line }, frame) => {
    if (line !== undefined && line !== frames[frame - 1]?.line) said.push({ text: line, frame });
  });
  return said;
}

/** The frame a log entry matching `match` first appears in, after `after`. */
function logFrame(
  frames: readonly Frame[],
  match: (entry: { readonly phase: string; readonly role: RiderRole }) => boolean,
  after = -1,
): number {
  return frames.findIndex(
    ({ session }, frame) =>
      frame > after &&
      session.log.length > (frames[frame - 1]?.session.log.length ?? 0) &&
      session.log.slice(frames[frame - 1]?.session.log.length ?? 0).some(match),
  );
}

const STEP_TEXT = WALKTHROUGH_STEPS.map((step) => GROUP_RIDE_WALKTHROUGH_TEXT[step]);
const textOf = (step: WalkthroughStep): string => GROUP_RIDE_WALKTHROUGH_TEXT[step];

describe('the walkthrough’s ride — #3425', () => {
  it('is three bots at its slow speed, the rider on the last wheel, with a 15 s pull of their own', () => {
    const session = walkthroughStart();
    expect(session.botIds).toHaveLength(3);
    expect(session.choice.targetSpeed).toBe(GROUP_WALKTHROUGH_FALLBACK_SPEED);
    expect(session.role).toBe('last-wheel');
    expect(session.state.rotation.riderPullMs).toBe(GROUP_WALKTHROUGH_RIDER_PULL_MS);
    expect(session.walkthrough).toStrictEqual({ step: 'hold-wheel', ended: undefined });
    // Every other ride names no pull of its own and has no walkthrough.
    const group = startGroupRideSession({
      choice: { targetSpeed: 30 / 3.6, bots: 3 },
      profile: FLAT,
      riderDistance: 0,
      riderSpeed: 0,
      seed: 7,
    });
    expect(group?.state.rotation).not.toHaveProperty('riderPullMs');
    expect(group?.walkthrough).toBeUndefined();
    expect(group === undefined ? 'none' : groupRideLineOf(group)).toBeUndefined();
  });

  it('keeps that it was the walkthrough with the ride, and no other ride says so', () => {
    const timed = groupRideTimed(walkthroughStart(), 0);
    expect(groupRideFact(timed)?.walkthrough).toBe(true);
    const group = startGroupRideSession({
      choice: { targetSpeed: 30 / 3.6, bots: 3 },
      profile: FLAT,
      riderDistance: 0,
      riderSpeed: 0,
      seed: 7,
    });
    expect(
      group === undefined ? undefined : groupRideFact(groupRideTimed(group, 0)),
    ).not.toHaveProperty('walkthrough');
  });
});

describe('a rider who holds the wheel and presses pull off at the target — #3425', () => {
  const frames = holdTheWheel(walkthroughStart(), 200, 'press-at-target');
  const said = sentencesOf(frames);
  const frameOf = (step: WalkthroughStep): number =>
    said.find(({ text }) => text === textOf(step))?.frame ?? Number.NaN;

  it('shows the seven step sentences, in order, and nothing else while the walkthrough runs', () => {
    const steps = said.map(({ text }) => text).filter((text) => STEP_TEXT.includes(text));
    expect(steps).toStrictEqual(STEP_TEXT);
    const doneAt = frameOf('done');
    expect(said.filter(({ frame }) => frame <= doneAt).map(({ text }) => text)).toStrictEqual(
      STEP_TEXT,
    );
    expect(frames.at(-1)?.session.walkthrough?.ended).toBe('completed');
  });

  it('shows each before the change it names, in the line’s own log', () => {
    const steady = logFrame(frames, ({ phase }) => phase === 'steady');
    const second = logFrame(frames, ({ role }) => role === 'second-wheel');
    const front = logFrame(frames, ({ role }) => role === 'on-front');
    const aside = logFrame(frames, ({ role }) => role === 'drifting-back');
    const latching = logFrame(frames, ({ role }) => role === 'latching');
    const back = logFrame(frames, ({ role }) => role === 'last-wheel', latching);
    for (const change of [steady, second, front, aside, latching, back]) {
      expect(change).toBeGreaterThan(0);
    }
    expect(frameOf('hold-wheel')).toBe(0);
    expect(frameOf('hold-wheel')).toBeLessThan(steady);
    expect(frameOf('turn-coming')).toBeLessThan(second);
    expect(frameOf('on-front')).toBeLessThan(front);
    expect(frameOf('pull-off')).toBeLessThan(aside);
    expect(frameOf('ease')).toBeLessThan(latching);
    expect(frameOf('last-wheel')).toBeLessThan(back);
    // Each is shown after the change before it: the walkthrough follows the line.
    expect(frameOf('on-front')).toBeGreaterThanOrEqual(second);
    expect(frameOf('pull-off')).toBeGreaterThan(front);
    expect(frameOf('ease')).toBeLessThan(aside);
    // *You did it* is said as the rider is back on the last wheel: the end, which names nothing after it.
    expect(frameOf('done')).toBe(back);
  });

  it('asks for the pull-off at the 15 s target, or once the change that gave them the front has ended, which the press answered', () => {
    const front = logFrame(frames, ({ role }) => role === 'on-front');
    // A pull-off is asked of a steady line (`rotation.ts`): #3633's line at its real length
    // takes the bot that pulled off longer than the rider's 15 s to come back past it.
    const changed = logFrame(frames, ({ phase }) => phase === 'steady', front);
    const asked = frames[frameOf('pull-off')]?.session.state.atMs ?? Number.NaN;
    const reached = frames[front]?.session.state.atMs ?? Number.NaN;
    const due = Math.max(
      reached + GROUP_WALKTHROUGH_RIDER_PULL_MS,
      frames[changed]?.session.state.atMs ?? Number.NaN,
    );
    // At the next decision window of the line, a second apart.
    expect(asked - due).toBeGreaterThanOrEqual(-FRAME_MS);
    expect(asked - due).toBeLessThanOrEqual(ROTATION_WINDOW_MS + FRAME_MS);
    expect(frames.at(-1)?.session.presses.map(({ press }) => press)).toStrictEqual(['pull-off']);
  });

  it('after the last sentence’s shown time, carries on with the ordinary cues', () => {
    const doneAt = frames[frameOf('done')]?.session.state.atMs ?? Number.NaN;
    const after = said.filter(({ frame }) => frame > frameOf('done'));
    expect(after.length).toBeGreaterThan(0);
    const cues = Object.values(GROUP_RIDE_CUE_TEXT);
    for (const { text, frame } of after) {
      expect(cues, text).toContain(text);
      expect((frames[frame]?.session.state.atMs ?? 0) - doneAt).toBeGreaterThanOrEqual(
        GROUP_RIDE_CUE_SHOWN_SECONDS * 1_000,
      );
    }
    // The next turn is said as any group ride says it.
    expect(after.map(({ text }) => text)).toContain(GROUP_RIDE_CUE_TEXT['next-up']);
  });
});

describe('a rider who never presses — #3425', () => {
  const frames = holdTheWheel(walkthroughStart(), 200, 'never-press');
  const said = sentencesOf(frames);

  it('still gets through: the fade rule brings the line round and the steps follow it', () => {
    expect(frames.at(-1)?.session.presses).toStrictEqual([]);
    expect(said.map(({ text }) => text).filter((text) => STEP_TEXT.includes(text))).toStrictEqual(
      STEP_TEXT,
    );
    expect(frames.at(-1)?.session.walkthrough?.ended).toBe('completed');
  });

  it('waits for nothing: the line rides exactly as the same ride with no walkthrough on it', () => {
    // The same session with its script taken off: the rules, the line and the pull are the same.
    const bare: GroupRideSession = {
      ...walkthroughStart(),
      walkthrough: undefined,
      walkthroughLine: undefined,
    };
    const without = holdTheWheel(bare, 200, 'never-press');
    expect(without.at(-1)?.session.walkthrough).toBeUndefined();
    expect(frames.at(-1)?.session.log).toStrictEqual(without.at(-1)?.session.log);
    expect(frames.at(-1)?.session.state).toStrictEqual(without.at(-1)?.session.state);
  });
});

describe('a rider who overstays the front and is brought round — #3542', () => {
  const frames = holdTheWheel(walkthroughStart(), 200, 'overstay');
  const said = sentencesOf(frames);
  // The frame the next rider came through: the rider on the front in the frame before, second wheel in it.
  const handedOver = frames.findIndex(
    ({ session }, frame) =>
      frame > 0 &&
      frames[frame - 1]?.session.role === 'on-front' &&
      session.role === 'second-wheel' &&
      session.presses.length === 0,
  );

  it('is brought round with no press: the next rider comes through', () => {
    expect(handedOver).toBeGreaterThan(0);
    expect(frames.at(-1)?.session.presses).toStrictEqual([]);
    expect(frames[handedOver - 1]?.line).toBe(textOf('pull-off'));
  });

  it('no longer shows "Pull off now" once the rider is on second wheel', () => {
    for (const { line, session } of frames.slice(handedOver)) {
      if (session.role !== 'on-front') expect(line).not.toBe(textOf('pull-off'));
    }
    expect(frames[handedOver]?.line).not.toBe(textOf('pull-off'));
  });

  it('reaches its end, there and then, and the ordinary cues follow', () => {
    expect(frames[handedOver]?.session.walkthrough).toStrictEqual({
      step: 'done',
      ended: 'completed',
    });
    expect(frames[handedOver]?.line).toBe(textOf('done'));
    const doneAt = said.findIndex(({ text }) => text === textOf('done'));
    // Every step up to the pull-off, then the end: nothing of a drift back that never happened.
    expect(said.slice(0, doneAt + 1).map(({ text }) => text)).toStrictEqual([
      textOf('hold-wheel'),
      textOf('turn-coming'),
      textOf('on-front'),
      textOf('pull-off'),
      textOf('done'),
    ]);
    const cues = Object.values(GROUP_RIDE_CUE_TEXT);
    const after = said.slice(doneAt + 1);
    expect(after.length).toBeGreaterThan(0);
    for (const { text } of after) expect(cues, text).toContain(text);
  });

  it('waits for nothing: the line rides exactly as the same ride with no walkthrough on it', () => {
    const bare: GroupRideSession = {
      ...walkthroughStart(),
      walkthrough: undefined,
      walkthroughLine: undefined,
    };
    const without = holdTheWheel(bare, 200, 'overstay');
    expect(frames.at(-1)?.session.log).toStrictEqual(without.at(-1)?.session.log);
    expect(frames.at(-1)?.session.state).toStrictEqual(without.at(-1)?.session.state);
  });
});

describe('a rider who sits in during the walkthrough — #3425', () => {
  // Sitting in at 10 s, before their turn; taking turns again at 40 s.
  const frames = holdTheWheel(walkthroughStart(), 200, 'press-at-target', { from: 10, to: 40 });
  const said = sentencesOf(frames);
  const satIn = said.findIndex(({ text }) => text === GROUP_RIDE_WALKTHROUGH_TEXT['sat-in']);

  it('ends it, with one sentence', () => {
    expect(satIn).toBeGreaterThan(0);
    expect(frames.at(-1)?.session.walkthrough?.ended).toBe('sat-in');
    const walkthroughLines = Object.values(GROUP_RIDE_WALKTHROUGH_TEXT);
    // Before it, the steps it had reached; after it, no walkthrough sentence at all.
    expect(said.slice(0, satIn).map(({ text }) => text)).toStrictEqual([textOf('hold-wheel')]);
    for (const { text } of said.slice(satIn + 1)) expect(walkthroughLines).not.toContain(text);
  });

  it('carries on with the ordinary cues once its sentence has had its time', () => {
    const after = said.slice(satIn + 1).map(({ text }) => text);
    expect(after.length).toBeGreaterThan(0);
    expect(after).toContain(GROUP_RIDE_CUE_TEXT['next-up']);
    expect(after).toContain(GROUP_RIDE_CUE_TEXT['your-pull']);
  });
});

describe('a rider who comes off the line during the walkthrough — #3425', () => {
  it('has the line’s own cues, not a step that is no longer true', () => {
    let session = walkthroughStart();
    const slow = 2.5;
    const said: string[] = [];
    let offTheBack = false;
    for (let at = FRAME_MS; at <= 150_000; at += FRAME_MS) {
      const frame = FRAME_MS / 1_000;
      // On the group's pace to 40 s, then slowed to a crawl.
      const speedMps = at <= 40_000 ? session.groupSpeedMps : slow;
      session = stepGroupRideSession(session, {
        ticks: Math.round(frame / SIMULATION_STEP_SECONDS),
        rider: { distanceM: session.rider.distanceM + speedMps * frame, speedMps },
        riderStopped: false,
        powerWatts: 150,
        thresholdWatts: null,
      });
      if (session.role === 'off-the-back') offTheBack = true;
      const line = lineOn(session);
      if (offTheBack && line !== undefined && said.at(-1) !== line) said.push(line);
    }
    expect(offTheBack).toBe(true);
    expect(said).toContain(GROUP_RIDE_CUE_TEXT.regroup);
  });
});

describe('what the walkthrough hands the ride to — #3486', () => {
  const CHOSEN = 30 / 3.6;
  /** The walkthrough as the setup makes it: the rider chose 30 km/h, with the fade on. */
  function handedOnStart(): GroupRideSession {
    const choice = groupWalkthroughChoice(FLAT, undefined, undefined, {
      chosenSpeed: CHOSEN,
      fade: true,
    });
    if (choice === undefined) throw new Error('no walkthrough on the flat');
    const session = startGroupRideSession({
      choice,
      profile: FLAT,
      riderDistance: 0,
      riderSpeed: choice.targetSpeed,
      seed: 7,
    });
    if (session === undefined) throw new Error('the walkthrough did not start');
    return session;
  }
  /** The planner, solving here and now, as it does where there is no worker. */
  const solved = (want: GroupPlanWant) => solveGroupPlanAnswer(want.course, want.targetSpeed, want);

  it('is coached at Learn, with the rider’s fade, from the start', () => {
    const session = handedOnStart();
    expect(session.cues.level).toBe('learn');
    expect(session.cues.fade).toBe(true);
  });

  for (const ending of ['press-at-target', 'never-press'] as const) {
    it(`ridden to its end (${ending}), asks the chosen speed for the road left, on the frame it ends`, () => {
      const frames = holdTheWheel(handedOnStart(), 200, ending);
      const end = frames.findIndex(({ session }) => session.walkthrough?.ended === 'completed');
      expect(end).toBeGreaterThan(0);
      // Nothing asked while it runs: the walkthrough's speed is the plan's.
      for (const { session } of frames.slice(0, end)) {
        expect(session.retarget).toBeUndefined();
        expect(session.road.plan.targetSpeed).toBe(GROUP_WALKTHROUGH_FALLBACK_SPEED);
      }
      const ended = frames[end]?.session as GroupRideSession;
      expect(ended.retarget).toMatchObject({
        press: 'chosen-speed',
        targetSpeed: CHOSEN,
        at: ended.state.atMs / 1_000,
        fromM: ended.rider.distanceM,
      });
      expect(groupRetargetWant(ended)).toMatchObject({ course: FLAT, targetSpeed: CHOSEN });
      // Once the planner answers, the line rides it, and the ride keeps it.
      const taken = takeGroupRetarget(ended, solved);
      expect(taken.retarget).toBeUndefined();
      expect(taken.targetLimit).toBeUndefined();
      expect(taken.road.plan.targetSpeed).toBe(CHOSEN);
      const kept = groupRideFact(groupRideTimed(taken, 0))?.presses?.at(-1);
      expect(kept).toStrictEqual({
        at: ended.state.atMs / 1_000,
        press: 'chosen-speed',
        targetSpeed: CHOSEN,
        takenAt: ended.state.atMs / 1_000,
      });
      // Asked once: the frames after it do not ask it again.
      const after = stepGroupRideSession(taken, {
        ticks: Math.round(FRAME_MS / 1_000 / SIMULATION_STEP_SECONDS),
        rider: taken.rider,
        riderStopped: false,
        powerWatts: 150,
        thresholdWatts: null,
      });
      expect(after.retarget).toBeUndefined();
    });
  }

  it('refused on the road left: keeps the walkthrough’s speed, says nothing, and is not asked again', () => {
    const frames = holdTheWheel(handedOnStart(), 200, 'press-at-target');
    const end = frames.findIndex(({ session }) => session.walkthrough?.ended === 'completed');
    const ended = frames[end]?.session as GroupRideSession;
    expect(ended.retarget?.press).toBe('chosen-speed');
    const refused = takeGroupRetarget(ended, () => ({
      kind: 'refused',
      code: 'target-unreachable',
      message: 'the group cannot average that here',
      reachable: GROUP_WALKTHROUGH_FALLBACK_SPEED + 1,
    }));
    expect(refused.retarget).toBeUndefined();
    // No *at its fastest*: the rider pressed nothing.
    expect(refused.targetLimit).toBeUndefined();
    expect(refused.road.plan.targetSpeed).toBe(GROUP_WALKTHROUGH_FALLBACK_SPEED);
    expect(refused.presses.map(({ press }) => press)).not.toContain('chosen-speed');
    const after = stepGroupRideSession(refused, {
      ticks: Math.round(FRAME_MS / 1_000 / SIMULATION_STEP_SECONDS),
      rider: refused.rider,
      riderStopped: false,
      powerWatts: 150,
      thresholdWatts: null,
    });
    expect(after.retarget).toBeUndefined();
  });

  it('a rider who sat in keeps the walkthrough’s speed: nothing is asked', () => {
    const frames = holdTheWheel(handedOnStart(), 200, 'press-at-target', { from: 10, to: 40 });
    expect(frames.at(-1)?.session.walkthrough?.ended).toBe('sat-in');
    for (const { session } of frames) expect(session.retarget).toBeUndefined();
    expect(frames.at(-1)?.session.road.plan.targetSpeed).toBe(GROUP_WALKTHROUGH_FALLBACK_SPEED);
  });

  it('a walkthrough that names no chosen speed keeps its own', () => {
    const frames = holdTheWheel(walkthroughStart(), 200, 'press-at-target');
    expect(frames.at(-1)?.session.walkthrough?.ended).toBe('completed');
    for (const { session } of frames) expect(session.retarget).toBeUndefined();
  });
});
