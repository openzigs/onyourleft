// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A group ride on the HUD — #3305 (ADR 0101 D-5): the cue line, the role
 * strip and the announcer's rank, read back from **the HUD the game mounts**
 * (`HudPanel`), never from the selector's answer.
 *
 * The rotation is scripted (`@onyourleft/domain` §`rideLine`, the script the
 * selector's own suite rides): a line of six with a clean rider, a climb after
 * their first turn, and the line waiting late in the ride. Each window goes
 * through the real selector (`stepCues`), the bookkeeping the ride's session
 * uses (`groupRideCueSelected`, `groupRideCueShowing`, `groupRideCueEvent`),
 * the real announcer's core, and onto the real HUD.
 */

import type { JSX } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  CUE_CORRECTION_KINDS,
  CUE_DROP_KINDS,
  CUE_EVENT_KINDS,
  CUE_GAP_METRES,
  CUE_KINDS,
  CUE_LEVEL_KINDS,
  CUE_LINE_UP_SEAT,
  CUE_NEXT_UP_AHEAD_MS,
  CUE_PAST_FRONT_METRES,
  CUE_PLACE_GRACE_MS,
  GROUP_BIKE_LENGTH_METRES,
  GROUP_LINE_SPACING_METRES,
  RIDER_ROLES,
  ROTATION_RIDER_PULL_MS,
  ROTATION_WINDOW_MS,
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  pacerSayProblem,
  routeProfile,
  startCues,
  stepCues,
  type CueKind,
  type GroupBot,
  type LineMember,
  type RotationView,
  type MemberView,
  type RoutePoint,
} from '@onyourleft/domain';
import { rideLine, type LineWindow } from '@onyourleft/domain/group-ride-line-testing';

import { mount, type Mounted } from '../../testing/mount';
import {
  rideLine as rideSession,
  SCRIPT_FLAT,
  SCRIPT_TARGET_MPS,
  type LineFrame,
} from '../group-ride/line-testing';
import {
  GROUP_RIDE_RIDER_ID,
  groupRideStrip,
  setGroupSitIn,
  startGroupRideSession,
  stepGroupRideSession,
  type GroupRideSession,
} from '../group-ride/ride-group';
import { atStartLine, SIMULATION_STEP_SECONDS } from '../simulation';

import {
  ALWAYS_SPOKEN,
  ANNOUNCE_WINDOW_SECONDS,
  INITIAL_ANNOUNCER,
  PRIORITY,
  announce,
  type AnnouncementEvent,
  type AnnouncerState,
} from './announce';
import { DEFAULT_ANNOUNCEMENTS } from './announce-preference';
import { NO_READING, hudReadings } from './fields';
import {
  GROUP_RIDE_AHEAD_SENTENCE,
  GROUP_RIDE_CUE_LABEL,
  GROUP_RIDE_CUE_SHOWN_SECONDS,
  GROUP_RIDE_CUE_TEXT,
  GROUP_RIDE_MARK_SHOWN_SECONDS,
  GROUP_RIDE_MARK_TEXT,
  GROUP_RIDE_QUIET_CUE_TEXT,
  GROUP_RIDE_ROLE_TEXT,
  GROUP_RIDE_TEXT,
  GROUP_RIDE_WALKTHROUGH_TEXT,
  groupRideCueEvent,
  groupRideCueSelected,
  groupRideCueShowing,
  groupRideMarkSelected,
  groupRideMarkShowing,
  groupRideReadings,
  type GroupRideCueShown,
  type GroupRideLineShown,
  type GroupRideHud,
  type GroupRideMarkShown,
} from './group-ride-hud';
import { GROUP_RIDE_CUE_CLASS, groupCueNotice } from './GroupRideCue';
import { PULL_OFF_AHEAD_SENTENCE } from './GroupRideControls';
import { GROUP_WALKTHROUGH_OFFER_TEXT } from '../group-ride/choice';
import { WALKTHROUGH_STEPS } from '../group-ride/walkthrough';
import { HudPanel } from './HudPanel';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function route(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 20; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return routeProfile(points);
}

const PROFILE = route();

function bot(id: string): LineMember {
  return {
    id,
    kind: 'bot',
    capacity: { cpWatts: 250, wPrimeJoules: 18_000, peakWatts: 450, floorWatts: 200 },
  };
}

const RIDER = 'you';
const SIX: readonly LineMember[] = [
  bot('b1'),
  bot('b2'),
  { id: RIDER, kind: 'rider' },
  bot('b3'),
  bot('b4'),
  bot('b5'),
];

/** Where the script's climb begins, metres: past the rider's first turn on the front. */
const CLIMB_AT_METRES = 1_500;
/** From when the script's line waits for the rider, ms. */
const WAITING_FROM_MS = 215_000;
const RIDE_SECONDS = 240;

/**
 * The scripted rotation: the rider third in a line of six, holding the wheel
 * and pressing pull off a window after the cue asks; a climb ahead after their
 * first turn; and the line waiting from {@link WAITING_FROM_MS}.
 */
function rotation(): readonly LineWindow[] {
  return rideLine({
    line: SIX,
    seed: 7,
    seconds: RIDE_SECONDS,
    rider: { signalAfterMs: ROTATION_RIDER_PULL_MS + ROTATION_WINDOW_MS },
    climbAheadM: (frontM) => (frontM < CLIMB_AT_METRES ? CLIMB_AT_METRES - frontM : null),
  }).windows.map((window) =>
    window.atMs >= WAITING_FROM_MS
      ? {
          ...window,
          step: { ...window.step, state: { ...window.step.state, phase: 'waiting' as const } },
        }
      : window,
  );
}

/** The strip for a scripted window, as `ride-group.ts` §`groupRideStrip` reads a session. */
function stripOf(window: LineWindow, live = true): GroupRideHud {
  const { order, pull, line } = window.step.state;
  const at = order.indexOf(RIDER);
  const wheel = at > 0 ? order[at - 1] : at < 0 ? order[order.length - 1] : undefined;
  const me = window.view.members[RIDER] as MemberView;
  const gap =
    wheel === undefined
      ? undefined
      : (window.view.members[wheel] as MemberView).distanceM - me.distanceM;
  return {
    place: at < 0 ? line.length : at + 1,
    of: line.length,
    gapMetres: gap !== undefined && gap > 0 ? gap : undefined,
    pullLeftSeconds:
      window.step.roles[RIDER] === 'on-front' && pull !== null && pull.by === RIDER
        ? Math.max(0, Math.ceil((pull.endsAtMs - window.atMs) / 1_000))
        : undefined,
    groupSpeed: window.view.groupSpeedMps,
    targetSpeed: 28 / 3.6,
    live,
  };
}

/** The HUD the game mounts, with a group on it. */
function panel(
  strip: GroupRideHud | undefined,
  cue: string | undefined,
  announcement = '',
): JSX.Element {
  return (
    <main>
      <h1>Ride</h1>
      <HudPanel
        profile={PROFILE}
        state={atStartLine(PROFILE)}
        cadence={{ value: 88, live: true }}
        heartRate={{ value: 150, live: true }}
        onPause={() => undefined}
        onEnd={() => undefined}
        paused={false}
        announcement={announcement}
        groupRide={strip}
        notices={[groupCueNotice(cue)]}
      />
    </main>
  );
}

const text = (element: Element | null | undefined): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The cue line as the HUD draws it: its sentence without its label, or `undefined` with none drawn. */
function cueLine(): string | undefined {
  const line = document.querySelector(`.${GROUP_RIDE_CUE_CLASS}`);
  if (line === null) return undefined;
  const label = text(line.querySelector('.oyl-status__label'));
  expect(label).toBe(`${GROUP_RIDE_CUE_LABEL}:`);
  // The glyph is `aria-hidden`; the sentence is what follows the label.
  return text(line)
    .slice(text(line).indexOf(label) + label.length)
    .trim();
}

/** The field labelled `label`, as a screen reader hears it: its term, then its definition. */
function field(label: string): string | undefined {
  const found = [...document.querySelectorAll('.oyl-hud__field')].find(
    (each) => text(each.querySelector('dt')) === label,
  );
  return found === undefined
    ? undefined
    : `${text(found.querySelector('dt'))} ${text(found.querySelector('dd'))}`;
}

/** The HUD's one live region. */
function region(): string {
  return text(document.querySelector('[data-oyl-announcer="hud"]'));
}

const ANNOUNCING = {
  ...DEFAULT_ANNOUNCEMENTS,
  enabled: true,
  powerEverySeconds: 'never',
  distanceEvery: 'never',
} as const;

describe('one sentence for every cue kind — #3305', () => {
  it('has a sentence for each kind the selector can choose, and for nothing else', () => {
    expect(CUE_KINDS.length).toBeGreaterThanOrEqual(13);
    for (const kind of CUE_KINDS) {
      const sentence = (GROUP_RIDE_CUE_TEXT as Partial<Record<CueKind, string>>)[kind];
      expect(sentence, `${kind} has no sentence: it would ship silent on the HUD`).toBeTypeOf(
        'string',
      );
      expect((sentence ?? '').trim().length, kind).toBeGreaterThan(0);
    }
    expect(Object.keys(GROUP_RIDE_CUE_TEXT).sort()).toEqual([...CUE_KINDS].sort());
    // Exactly one each: no two kinds read alike.
    expect(new Set(Object.values(GROUP_RIDE_CUE_TEXT)).size).toBe(CUE_KINDS.length);
  });
});

describe('one sentence for every step of the first-ride walkthrough — #3425', () => {
  it('has a sentence for each step and for sitting in, and for nothing else, none alike', () => {
    expect(Object.keys(GROUP_RIDE_WALKTHROUGH_TEXT).sort()).toEqual(
      [...WALKTHROUGH_STEPS, 'sat-in'].sort(),
    );
    const sentences = Object.values(GROUP_RIDE_WALKTHROUGH_TEXT);
    expect(new Set(sentences).size).toBe(WALKTHROUGH_STEPS.length + 1);
    // None is a cue's: the walkthrough says the step before it, a cue says it as it happens.
    for (const sentence of sentences) {
      expect(Object.values(GROUP_RIDE_CUE_TEXT)).not.toContain(sentence);
    }
  });

  it('holds a step on the line until the next replaces it, and the end for a cue’s shown time', () => {
    const step = { walkthrough: 'turn-coming', atSeconds: 10, held: true } as const;
    expect(groupRideCueShowing(step, 10)).toBe(GROUP_RIDE_WALKTHROUGH_TEXT['turn-coming']);
    expect(groupRideCueShowing(step, 10 + 600)).toBe(GROUP_RIDE_WALKTHROUGH_TEXT['turn-coming']);
    const end = { walkthrough: 'done', atSeconds: 10, held: false } as const;
    expect(groupRideCueShowing(end, 10 + GROUP_RIDE_CUE_SHOWN_SECONDS - 0.1)).toBe(
      GROUP_RIDE_WALKTHROUGH_TEXT.done,
    );
    expect(groupRideCueShowing(end, 10 + GROUP_RIDE_CUE_SHOWN_SECONDS)).toBeUndefined();
  });

  it('offers each line to the announcer once, at the cue’s rank, by identity', () => {
    const step: GroupRideLineShown = { walkthrough: 'pull-off', atSeconds: 4, held: true };
    const offer = groupRideCueEvent(step, undefined);
    expect(offer.event).toStrictEqual({
      kind: 'group-ride-cue',
      text: GROUP_RIDE_WALKTHROUGH_TEXT['pull-off'],
    });
    expect(groupRideCueEvent(step, offer.offered).event).toBeUndefined();
  });
});

describe('the cue line through a scripted rotation, on the real HUD — #3305', () => {
  it('shows each event sentence when its kind is selected and clears it after its shown time', async () => {
    const windows = rotation();
    let cues = startCues(0);
    let shown: GroupRideCueShown | undefined;
    // The test's own account of what should be on the line.
    let last: { kind: CueKind; atMs: number } | undefined;
    const selected: CueKind[] = [];
    const cleared = new Set<CueKind>();
    mounted = await mount(panel(stripOf(windows[0] as LineWindow), undefined));
    expect(cueLine()).toBeUndefined();
    for (const window of windows) {
      const answer = stepCues(cues, {
        rotation: window.step,
        line: window.view,
        powerWatts: 200,
        thresholdWatts: null,
      });
      cues = answer.state;
      const now = window.atMs / 1_000;
      shown = groupRideCueSelected(shown, answer.cue, now);
      await mounted.rerender(panel(stripOf(window), groupRideCueShowing(shown, now)));
      if (answer.cue !== null) {
        last = { kind: answer.cue.kind, atMs: window.atMs };
        selected.push(answer.cue.kind);
        // On the HUD in the window it was selected in.
        expect(cueLine(), `${answer.cue.kind} at ${String(now)} s`).toBe(
          GROUP_RIDE_CUE_TEXT[answer.cue.kind],
        );
      } else if (last === undefined) {
        expect(cueLine()).toBeUndefined();
      } else if (window.atMs - last.atMs < GROUP_RIDE_CUE_SHOWN_SECONDS * 1_000) {
        expect(cueLine(), `${last.kind} still showing at ${String(now)} s`).toBe(
          GROUP_RIDE_CUE_TEXT[last.kind],
        );
      } else {
        expect(cueLine(), `${last.kind} cleared by ${String(now)} s`).toBeUndefined();
        cleared.add(last.kind);
      }
    }
    // Every event kind a no-drop ride selects was selected by the script, and
    // so was on the HUD: all but a drop ride's two (#3420), which are the drop
    // case's below, the fade (#3422), selected only with fading on, and the
    // next rider coming through (#3499), only for a rider who overstays: the
    // case after this one.
    for (const kind of CUE_EVENT_KINDS) {
      if (
        kind !== 'coaching-fades' &&
        kind !== 'coming-through' &&
        // #3622: only where a bot that has pulled off stays beside the rider past the
        // grace, which a clean rotation never has: "where to be", below, rides it.
        kind !== 'hold-place' &&
        !CUE_DROP_KINDS.includes(kind)
      ) {
        expect(selected, kind).toContain(kind);
      }
    }
    // The rider's first turn, in order.
    expect(selected.slice(0, 6)).toEqual([
      // #3655: about ten seconds before their turn, and no longer as they reach the second wheel.
      'next-up',
      'your-pull',
      'pull-off',
      'ease',
      'last-wheel',
      'back-in-line',
    ]);
    // And the line was seen empty again after a cue that nothing followed.
    for (const kind of ['next-up', 'your-pull', 'back-in-line', 'climb'] as const) {
      expect(cleared, `${kind} was never seen cleared`).toContain(kind);
    }
  });

  it('#3499: shows the coming-through sentence when the next rider comes past a rider who overstays, and Quiet names it on the strip', async () => {
    // A rider on the front from the first change who holds the group's speed and never presses.
    for (const level of ['learn', 'quiet'] as const) {
      const frames = rideSession({
        bots: 3,
        seconds: 300,
        pullSeconds: 600,
        powerWatts: 180,
        coaching: { level, fade: false },
      });
      const through = frames.find((frame) => frame.session.cue?.kind === 'coming-through');
      expect(through, level).toBeDefined();
      const { session } = through as LineFrame;
      const now = session.state.atMs / 1_000;
      expect(session.role).toBe('second-wheel');
      mounted = await mount(
        panel(
          groupRideStrip(session, true, { cue: session.cue }),
          groupRideCueShowing(session.cue, now, level),
        ),
      );
      if (level === 'learn') {
        expect(cueLine()).toBe(GROUP_RIDE_CUE_TEXT['coming-through']);
      } else {
        expect(cueLine()).toBeUndefined();
        const label = text(document.querySelector('.oyl-hud__field--group-ride dt') ?? undefined);
        expect(label).toBe(GROUP_RIDE_QUIET_CUE_TEXT['coming-through']);
      }
      expect(groupRideCueEvent(session.cue, undefined).event).toStrictEqual({
        kind: 'group-ride-cue',
        text: GROUP_RIDE_CUE_TEXT['coming-through'],
      });
      mounted.unmount();
      mounted = undefined;
    }
  });

  it('is one labelled notice, drawn as the pacer’s line, and not a second live region', async () => {
    mounted = await mount(panel(undefined, GROUP_RIDE_CUE_TEXT['pull-off']));
    const line = document.querySelector(`.${GROUP_RIDE_CUE_CLASS}`);
    expect(text(line)).toContain('Group ride: Pull off now.');
    expect(line?.closest('[role="status"], [aria-live]')).toBeNull();
    expect(document.querySelectorAll('[role="status"], [aria-live]')).toHaveLength(1);
  });
});

describe('the role strip on the real HUD — #3305', () => {
  const IN_LINE: GroupRideHud = {
    place: 3,
    of: 6,
    gapMetres: 1.24,
    pullLeftSeconds: undefined,
    groupSpeed: 31.4 / 3.6,
    targetSpeed: 30 / 3.6,
    live: true,
  };

  it('shows the place in the line, the gap to the wheel ahead and both speeds', async () => {
    mounted = await mount(panel(IN_LINE, undefined));
    expect(field('In line')).toBe('In line 3 of 6 Gap 1.2 m');
    expect(field('Group')).toBe('Group 31 km/h Target average 30');
    // Two fields, in a lap race's places and a mode's readings.
    const fields = [...document.querySelectorAll('.oyl-hud__field--group-ride')];
    expect(fields).toHaveLength(2);
    expect(fields.every((each) => each.classList.contains('oyl-hud__field--lap-race'))).toBe(true);
  });

  it('reads the gap in feet and the speeds in mph for a rider who reads imperial', () => {
    const [line, group] = groupRideReadings(IN_LINE, 'imperial');
    expect(line?.detail).toBe('Gap 4 ft');
    expect(`${group?.value ?? ''} ${group?.unit ?? ''} ${group?.detail ?? ''}`).toBe(
      '20 mph Target average 19',
    );
  });

  it('shows the countdown only while the rider is on the front, through the scripted rotation', async () => {
    const windows = rotation();
    mounted = await mount(panel(stripOf(windows[0] as LineWindow), undefined));
    const counted: number[] = [];
    let offFront = 0;
    for (const window of windows) {
      await mounted.rerender(panel(stripOf(window), undefined));
      const read = field('In line') ?? '';
      const pull = /Pull (\d+) s/.exec(read);
      if (window.step.roles[RIDER] === 'on-front') {
        expect(pull, `on the front at ${String(window.atMs)} ms: ${read}`).not.toBeNull();
        expect(read.startsWith('In line 1 of 6')).toBe(true);
        counted.push(Number(pull?.[1]));
      } else {
        expect(
          pull,
          `${window.step.roles[RIDER] ?? ''} at ${String(window.atMs)} ms: ${read}`,
        ).toBeNull();
        offFront += 1;
      }
    }
    // A whole pull was counted down, from its length to nothing, and never up.
    expect(counted[0]).toBe(ROTATION_RIDER_PULL_MS / 1_000);
    expect(counted).toContain(1);
    expect(
      counted.every((left, index) => index === 0 || left <= (counted[index - 1] as number)),
    ).toBe(true);
    expect(offFront).toBeGreaterThan(100);
  });

  it('shows no gap on the front or level with the wheel, where there is none to close', () => {
    for (const gapMetres of [undefined, 0, -3]) {
      const [line] = groupRideReadings({ ...IN_LINE, place: 1, gapMetres }, 'metric');
      expect(line?.detail).toBeUndefined();
    }
  });

  it('with no power reading shows a dash for the place and the group’s speed, never a zero', async () => {
    const lost: GroupRideHud = {
      ...IN_LINE,
      place: 1,
      gapMetres: undefined,
      pullLeftSeconds: 12,
      groupSpeed: 0,
      live: false,
    };
    mounted = await mount(panel(lost, undefined));
    const line = field('In line') ?? '';
    const group = field('Group') ?? '';
    expect(line).toContain(`In line ${NO_READING} of 6`);
    expect(group).toContain(`Group ${NO_READING} km/h`);
    // No place, no countdown, no gap and no speed: the only digits left are the
    // line's size and the average the rider chose.
    expect(line.replace('of 6', '')).not.toMatch(/\d/);
    expect(group.replace('Target average 30', '')).not.toMatch(/\d/);
    expect(line).not.toContain('Pull');
    expect(group).toContain('Target average 30');
  });

  it('shows a drop ride’s countdown under the place while the warning runs (#3420)', async () => {
    mounted = await mount(panel({ ...IN_LINE, place: 6, warningLeftSeconds: 7 }, undefined));
    expect(field('In line')).toBe('In line 6 of 6 Dropped in 7 s');
    // The pull's countdown, on the front, comes first: a rider on the front is never off the back.
    const [line] = groupRideReadings(
      { ...IN_LINE, pullLeftSeconds: 12, warningLeftSeconds: 7 },
      'metric',
    );
    expect(line?.detail).toBe('Pull 12 s');
  });

  it('shows how far off the back a warned rider is, never the seat they are losing (#3420, combo-1128c)', async () => {
    const warned: GroupRideHud = {
      ...IN_LINE,
      place: 5,
      warningLeftSeconds: 5,
      offBackMetres: 31.2,
    };
    mounted = await mount(panel(warned, undefined));
    expect(field('In line')).toBeUndefined();
    expect(field('Off the back')).toBe('Off the back 31 m Dropped in 5 s');
    const [imperial] = groupRideReadings(warned, 'imperial');
    expect(`${imperial?.value ?? ''} ${imperial?.unit ?? ''}`).toBe('102 ft');
    // No reading: a dash and no countdown.
    const [lost] = groupRideReadings({ ...warned, live: false }, 'metric');
    expect(lost?.value).toBe(NO_READING);
    expect(lost?.detail).toBeUndefined();
  });

  it('says the group is waiting for the rider in place of its speed while the line is held (#3421)', async () => {
    const held: GroupRideHud = { ...IN_LINE, groupSpeed: 0, waiting: true };
    mounted = await mount(panel(held, undefined));
    expect(field('Group')).toBe('Group Waiting for you');
    const [, group] = groupRideReadings(held, 'imperial');
    expect(group?.word).toBe(true);
    expect(group?.unit).toBe('');
    // Riding again, the speed and the average chosen are back.
    const [, riding] = groupRideReadings({ ...held, waiting: undefined }, 'metric');
    expect(`${riding?.value ?? ''} ${riding?.unit ?? ''} ${riding?.detail ?? ''}`).toBe(
      '0 km/h Target average 30',
    );
    // No reading: a dash, never a word about a line the ride cannot place the rider on.
    const [, lost] = groupRideReadings({ ...held, live: false }, 'metric');
    expect(lost?.value).toBe(NO_READING);
  });

  it('#3632: held for a rider who is on its wheel, shows the group’s speed and Riding at your pace, never Waiting for you', async () => {
    const paced: GroupRideHud = { ...IN_LINE, pacing: true };
    mounted = await mount(panel(paced, undefined));
    expect(field('Group')).toBe(`Group 31 km/h ${GROUP_RIDE_TEXT.atYourPace}`);
    expect(GROUP_RIDE_TEXT.atYourPace).toBe('Riding at your pace');
    const [, group] = groupRideReadings(paced, 'imperial');
    expect(group?.value).not.toBe(GROUP_RIDE_TEXT.waiting);
    expect(group?.word).toBeUndefined();
    expect(group?.unit).toBe('mph');
    expect(group?.detail).toBe(GROUP_RIDE_TEXT.atYourPace);
    // Not held for them, the average chosen is under the speed as it was.
    const [, riding] = groupRideReadings({ ...paced, pacing: undefined }, 'metric');
    expect(riding?.detail).toBe('Target average 30');
    // Off the wheel, it is waiting for them, and says so in place of the speed.
    const [, waiting] = groupRideReadings({ ...IN_LINE, waiting: true }, 'metric');
    expect(`${waiting?.value ?? ''} ${waiting?.detail ?? ''}`).toBe('Waiting for you');
    // A quiet mark is drawn over it for its shown time (#3446), and no reading draws neither.
    const [, marked] = groupRideReadings({ ...paced, mark: 'close-gap' }, 'metric');
    expect(marked?.detail).toBe(GROUP_RIDE_MARK_TEXT['close-gap']);
    const [, lost] = groupRideReadings({ ...paced, live: false }, 'metric');
    expect(lost?.value).toBe(NO_READING);
    expect(lost?.detail).toBe('Target average 30');
    // As long as the widest the average chosen is drawn at, and no longer.
    expect(GROUP_RIDE_TEXT.atYourPace.length).toBeLessThanOrEqual(19);
  });

  it('says "waiting" in the regroup cue, never "easing" (#3421)', () => {
    expect(GROUP_RIDE_CUE_TEXT.regroup).toBe('The group is waiting for you.');
    expect(GROUP_RIDE_CUE_TEXT.regroup).not.toMatch(/eas/i);
  });

  it('shows the gap to the group in place of a place in the line once the rider is dropped (#3420)', async () => {
    const dropped: GroupRideHud = { ...IN_LINE, place: 6, droppedMetres: 84.4 };
    mounted = await mount(panel(dropped, undefined));
    expect(field('In line')).toBeUndefined();
    expect(field('Dropped')).toBe('Dropped 84 m behind the group');
    expect(field('Group')).toBe('Group 31 km/h Target average 30');
    const [imperial] = groupRideReadings(dropped, 'imperial');
    expect(`${imperial?.value ?? ''} ${imperial?.unit ?? ''}`).toBe('277 ft');
    // No reading: a dash, never a figure about a rider the ride cannot read.
    const [lost] = groupRideReadings({ ...dropped, live: false }, 'metric');
    expect(lost?.value).toBe(NO_READING);
  });

  it('in Quiet, a drop ride’s two kinds are Close up and Dropped on the strip (#3420 with #3422)', () => {
    const label = (hud: GroupRideHud): string | undefined =>
      groupRideReadings(hud, 'metric')[0]?.label;
    expect(GROUP_RIDE_QUIET_CUE_TEXT['drop-warning']).toBe('Close up');
    expect(GROUP_RIDE_QUIET_CUE_TEXT.dropped).toBe('Dropped');
    expect(GROUP_RIDE_ROLE_TEXT.dropped).toBe('Dropped');
    // Warned but not behind every rider: the cue's word labels the place.
    expect(
      label({ ...IN_LINE, warningLeftSeconds: 7, quiet: { role: 'in-line', cue: 'drop-warning' } }),
    ).toBe('Close up');
    // The dropped cue's shown time, before the strip has the gap to the group.
    expect(label({ ...IN_LINE, quiet: { role: 'dropped', cue: 'dropped' } })).toBe('Dropped');
    // And once the cue's time is over, the role's word.
    expect(label({ ...IN_LINE, quiet: { role: 'dropped', cue: undefined } })).toBe('Dropped');
  });

  it('in Quiet, Off the back and Dropped win over the role’s and the cue’s label (#3420 with #3422)', async () => {
    const offBack: GroupRideHud = {
      ...IN_LINE,
      place: 5,
      warningLeftSeconds: 5,
      offBackMetres: 31.2,
      quiet: { role: 'off-the-back', cue: 'drop-warning' },
    };
    mounted = await mount(panel(offBack, undefined));
    expect(field('Close up')).toBeUndefined();
    expect(field(GROUP_RIDE_ROLE_TEXT['off-the-back'])).toBeUndefined();
    expect(field('Off the back')).toBe('Off the back 31 m Dropped in 5 s');
    const dropped: GroupRideHud = {
      ...IN_LINE,
      place: 6,
      droppedMetres: 84.4,
      quiet: { role: 'dropped', cue: 'regroup' },
    };
    await mounted.rerender(panel(dropped, undefined));
    expect(field(GROUP_RIDE_QUIET_CUE_TEXT.regroup ?? '')).toBeUndefined();
    expect(field('Dropped')).toBe('Dropped 84 m behind the group');
  });

  it('says Ahead in place of a seat while the rider is off the front, at every level, and the seat again once back (#3493)', async () => {
    // Ridden past the whole line: the seat given up, the rider drawn ahead of everyone.
    const ahead: GroupRideHud = { ...IN_LINE, place: 6, gapMetres: undefined, ahead: true };
    mounted = await mount(panel(ahead, undefined));
    expect(field('In line')).toBe('In line Ahead');
    expect(GROUP_RIDE_ROLE_TEXT['off-the-front']).toBe('Ahead');
    const [line] = groupRideReadings(ahead, 'metric');
    expect(line?.word).toBe(true);
    expect(line?.unit).toBe('');
    // Quiet: the field is still In line, Ahead; never "Ahead Ahead".
    await mounted.rerender(
      panel({ ...ahead, quiet: { role: 'off-the-front', cue: undefined } }, undefined),
    );
    expect(field('In line')).toBe('In line Ahead');
    expect(field('Ahead')).toBeUndefined();
    // A cue Quiet has a word for still names itself on the label, as at every other time.
    expect(
      groupRideReadings({ ...ahead, quiet: { role: 'off-the-front', cue: 'regroup' } }, 'metric')[0]
        ?.label,
    ).toBe(GROUP_RIDE_QUIET_CUE_TEXT.regroup);
    // No power reading: a dash, never a word about a rider the ride cannot read.
    const [lost] = groupRideReadings({ ...ahead, live: false }, 'metric');
    expect(lost?.value).toBe(NO_READING);
    // Back in the line: the seat again, the back of it.
    await mounted.rerender(panel({ ...ahead, ahead: undefined }, undefined));
    expect(field('In line')).toBe('In line 6 of 6');
  });

  it('puts nothing on an ordinary ride’s HUD', async () => {
    mounted = await mount(panel(undefined, undefined));
    expect(field('In line')).toBeUndefined();
    expect(field('Group')).toBeUndefined();
    expect(cueLine()).toBeUndefined();
  });
});

describe('where to be, on the real HUD — #3622, the owner’s ruling of 2026-12-01', () => {
  /** Where the test puts the rider for a tick, given where a rider who holds their place would be. */
  type Placed = (session: GroupRideSession, held: MemberView, seconds: number) => MemberView;

  /**
   * How far behind a wheel the rider on rails holds, front wheel to front wheel, metres: the
   * line's own spacing, a bike and the bots' 0.65 m gap (#3633; the gap alone until then).
   */
  const WHEEL_GAP_METRES = GROUP_LINE_SPACING_METRES;

  const botAt = (session: GroupRideSession, id: string | undefined): MemberView =>
    session.state.bots[id ?? ''] as MemberView;

  /** Where a bot will be when the tick ends, metres: the rider is placed against that. */
  const aheadAt = (bot: MemberView): number =>
    bot.distanceM + bot.speedMps * SIMULATION_STEP_SECONDS;

  /** A rider who holds their place: on the wheel ahead, at the group's speed on the front, easing aside. */
  function held(session: GroupRideSession): MemberView {
    const { order } = session.state.rotation;
    const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
    if (seat > 0) {
      const wheel = botAt(session, order[seat - 1]);
      return { distanceM: aheadAt(wheel) - WHEEL_GAP_METRES, speedMps: wheel.speedMps };
    }
    const speedMps = seat === 0 ? session.groupSpeedMps : 0.85 * session.groupSpeedMps;
    return {
      distanceM: session.rider.distanceM + speedMps * SIMULATION_STEP_SECONDS,
      speedMps,
    };
  }

  /**
   * A ride through the game's own session with the rider on rails: the rider
   * is read and never written, so a test may place them. Every tick's session,
   * a simulation step apart.
   */
  function onRails(
    seconds: number,
    placed: Placed,
    /** The session as the tick begins, for a test that places a bot as well (#3633). */
    moved: (session: GroupRideSession, seconds: number) => GroupRideSession = (session) => session,
  ): readonly GroupRideSession[] {
    let session = startGroupRideSession({
      choice: { targetSpeed: SCRIPT_TARGET_MPS, bots: 3, level: 'learn' },
      profile: SCRIPT_FLAT,
      riderDistance: 0,
      riderSpeed: SCRIPT_TARGET_MPS,
      seed: 7,
    }) as GroupRideSession;
    const ridden: GroupRideSession[] = [];
    const ticks = Math.round(seconds / SIMULATION_STEP_SECONDS);
    for (let tick = 0; tick < ticks; tick += 1) {
      session = moved(session, session.state.atMs / 1_000);
      session = stepGroupRideSession(session, {
        ticks: 1,
        rider: placed(session, held(session), session.state.atMs / 1_000),
        riderStopped: false,
        powerWatts: 180,
        thresholdWatts: null,
      });
      ridden.push(session);
    }
    return ridden;
  }

  /** The first tick `kind` is the session's cue, and the tick before it. */
  function cued(
    ridden: readonly GroupRideSession[],
    kind: CueKind,
  ): { readonly session: GroupRideSession; readonly index: number } {
    const index = ridden.findIndex((session) => session.cue?.kind === kind);
    expect(index, `${kind} was never selected`).toBeGreaterThan(0);
    return { session: ridden[index] as GroupRideSession, index };
  }

  /** `session`'s strip and cue line on the HUD the game mounts. */
  async function shown(session: GroupRideSession): Promise<void> {
    mounted?.unmount();
    mounted = await mount(
      panel(
        groupRideStrip(session, true),
        groupRideCueShowing(session.cue, session.state.atMs / 1_000),
      ),
    );
  }

  it('in their seat for a whole turn of the line: no cue says where to be, and the strip shows no seat', () => {
    // To the rider's turn on the front and half a minute of it: this rider never presses, and
    // past their pull's time the next rider comes through them, which is a change of seat.
    const ridden = onRails(115, (_session, own) => own);
    expect(new Set(ridden.map((session) => session.role))).toContain('on-front');
    for (const session of ridden) {
      expect(['hold-place', 'move-up', 'drop-back']).not.toContain(session.cue?.kind);
    }
    // The strip names a seat only where it is not the place shown: for a rider who holds
    // their place, through a change, while the one who pulled off is still drawn ahead of
    // them. Two seconds into a steady line it names none.
    let steadyTicks = 0;
    let named = 0;
    for (const session of ridden) {
      steadyTicks = session.phase === 'steady' ? steadyTicks + 1 : 0;
      const { seat } = groupRideStrip(session, true);
      if (seat !== undefined) named += 1;
      if (steadyTicks * SIMULATION_STEP_SECONDS >= 2) expect(seat).toBeUndefined();
    }
    expect(named).toBeGreaterThan(0);
  });

  it('on the front with the rider who pulled off still ahead: Hold your place, and Your place 1, after the grace and not before', async () => {
    // The rider takes the front as the bot ahead pulls off, and for six seconds rides
    // beside it, a little behind: the bot is not drifting back past them.
    let besideFrom: number | undefined;
    const ridden = onRails(120, (session, own, seconds) => {
      const { order, aside } = session.state.rotation;
      if (order[0] !== GROUP_RIDE_RIDER_ID || aside === null) return own;
      besideFrom ??= seconds;
      if (seconds - besideFrom >= 6) return own;
      const beside = botAt(session, aside);
      return { distanceM: aheadAt(beside) - 0.3, speedMps: beside.speedMps };
    });
    const { session, index } = cued(ridden, 'hold-place');
    const from = besideFrom as number;
    // Not inside the grace: three seconds from the first window they were beside it.
    expect(session.state.atMs / 1_000 - from).toBeGreaterThanOrEqual(CUE_PLACE_GRACE_MS / 1_000);
    expect(session.state.atMs / 1_000 - from).toBeLessThan(CUE_PLACE_GRACE_MS / 1_000 + 2);
    expect(ridden.slice(0, index).some((before) => before.cue?.kind === 'hold-place')).toBe(false);
    expect(session.role).toBe('on-front');
    const strip = groupRideStrip(session, true);
    // The place is the road's as it is drawn, the bot aside still ahead; the seat is the front.
    expect(strip.place).toBe(2);
    expect(strip.seat).toBe(1);
    await shown(session);
    expect(cueLine()).toBe(GROUP_RIDE_CUE_TEXT['hold-place']);
    expect(field('In line')).toBe(`In line 2 of 4 ${GROUP_RIDE_TEXT.seat(1, 4)}`);
    // Once for that pull-off: it is not said again while the same bot is aside.
    const said = ridden.filter(
      (each, at) => each.cue?.kind === 'hold-place' && each.cue !== ridden[at - 1]?.cue,
    );
    expect(said).toHaveLength(1);
  });

  it('behind their seat: the rider the line has behind them is up the road of them, and they are told to move up', async () => {
    // In the line with a bot on their wheel, the rider drops back until that bot is ahead
    // of them on the road, no further off their own wheel than a rider who still has it.
    // #3633: at the line's real length that bot rides a bike and a gap behind the rider and
    // never comes up beside them while they still have their own wheel, so the test places
    // it there as well, as it places the rider.
    let from: number | undefined;
    let follower: string | undefined;
    const dropping = (seconds: number): boolean =>
      from !== undefined && seconds - from < 8 && follower !== undefined;
    const ridden = onRails(
      120,
      (session, own, seconds) => {
        const { order, aside, phase } = session.state.rotation;
        const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
        const behind = order[seat + 1];
        if (from === undefined && !(seat > 0 && behind !== undefined && aside === null)) return own;
        if (from === undefined && (phase !== 'steady' || seconds < 40)) return own;
        from ??= seconds;
        follower ??= behind;
        if (!dropping(seconds) || seat <= 0 || behind !== follower) return own;
        const wheel = botAt(session, order[seat - 1]);
        return {
          distanceM: aheadAt(wheel) - GROUP_BIKE_LENGTH_METRES - CUE_GAP_METRES + 0.1,
          speedMps: wheel.speedMps,
        };
      },
      (session, seconds) => {
        if (!dropping(seconds) || follower === undefined) return session;
        const { order } = session.state.rotation;
        const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
        if (seat <= 0 || order[seat + 1] !== follower) return session;
        const wheel = botAt(session, order[seat - 1]);
        const bot = session.state.bots[follower] as GroupBot;
        // Up the road of where the rider is placed, and still behind the wheel ahead of them.
        const placedAt = wheel.distanceM - GROUP_BIKE_LENGTH_METRES - CUE_GAP_METRES + 0.1;
        return {
          ...session,
          state: {
            ...session.state,
            bots: {
              ...session.state.bots,
              [follower]: { ...bot, distanceM: placedAt + 0.6, speedMps: wheel.speedMps },
            },
          },
        };
      },
    );
    const { session } = cued(ridden, 'move-up');
    expect(session.state.atMs / 1_000 - (from as number)).toBeGreaterThanOrEqual(
      CUE_PLACE_GRACE_MS / 1_000,
    );
    const strip = groupRideStrip(session, true);
    const seat = session.state.rotation.order.indexOf(GROUP_RIDE_RIDER_ID) + 1;
    expect(strip.seat).toBe(seat);
    expect(strip.place).toBeGreaterThan(seat);
    await shown(session);
    expect(cueLine()).toBe(GROUP_RIDE_CUE_TEXT['move-up']);
    expect(field('In line')).toBe(
      `In line ${String(strip.place)} of 4 ${GROUP_RIDE_TEXT.seat(seat, 4)}`,
    );
  });

  it('ahead of their seat: up the road of the wheel ahead while the line waits for them, and they are told to ease back', async () => {
    // Off the back far enough that the line waits, then back and past the wheel ahead of
    // their seat, behind the front: while it waits, the seat does not follow the road.
    const ridden = onRails(60, (session, own, seconds) => {
      const { order } = session.state.rotation;
      const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
      if (seconds < 20 || seconds >= 30 || seat <= 0) return own;
      const wheel = botAt(session, order[seat - 1]);
      // Past the wheel band up the road of that wheel, clear of its front wheel by that band
      // (#3633: a bike length more than until then), and behind the front.
      const by = seconds < 22 ? -17 : GROUP_BIKE_LENGTH_METRES + CUE_PAST_FRONT_METRES + 0.4;
      return { distanceM: aheadAt(wheel) + by, speedMps: wheel.speedMps };
    });
    const { session } = cued(ridden, 'drop-back');
    const now = session.state.atMs / 1_000;
    expect(now - 22).toBeGreaterThanOrEqual(CUE_PLACE_GRACE_MS / 1_000);
    const strip = groupRideStrip(session, true);
    const seat = session.state.rotation.order.indexOf(GROUP_RIDE_RIDER_ID) + 1;
    expect(strip.seat).toBe(seat);
    expect(strip.place).toBeLessThan(seat);
    await shown(session);
    expect(cueLine()).toBe(GROUP_RIDE_CUE_TEXT['drop-back']);
    expect(field('In line')).toBe(
      `In line ${String(strip.place)} of 4 ${GROUP_RIDE_TEXT.seat(seat, 4)}`,
    );
  });

  it('pulled off: the strip reads the back of the line as their place while the line is still drawn behind them', async () => {
    const frames = rideSession({ bots: 3, seconds: 200, powerWatts: 180 });
    const aside = frames.find(
      (frame) =>
        frame.session.role === 'drifting-back' && groupRideStrip(frame.session, true).place < 4,
    );
    expect(aside).toBeDefined();
    const { session } = aside as LineFrame;
    expect(groupRideStrip(session, true).seat).toBe(4);
    await shown(session);
    expect(field('In line')).toContain(GROUP_RIDE_TEXT.seat(4, 4));
  });

  it('the seat is under the place in place of the pull or the gap, and never in place of a drop ride’s countdown', () => {
    const strip: GroupRideHud = {
      place: 3,
      of: 8,
      gapMetres: 1.2,
      pullLeftSeconds: undefined,
      groupSpeed: 9,
      targetSpeed: 9,
      live: true,
    };
    const detail = (hud: GroupRideHud): string | undefined =>
      groupRideReadings(hud, 'metric')[0]?.detail;
    expect(detail(strip)).toBe('Gap 1.2 m');
    expect(detail({ ...strip, seat: 4 })).toBe('Your place 4 of 8');
    expect(detail({ ...strip, seat: 1, pullLeftSeconds: 25 })).toBe('Your place 1 of 8');
    expect(detail({ ...strip, pullLeftSeconds: 25 })).toBe('Pull 25 s');
    expect(detail({ ...strip, seat: 4, warningLeftSeconds: 9 })).toBe('Dropped in 9 s');
    // With no reading the strip is dashes, and names no seat either.
    expect(detail({ ...strip, seat: 4, live: false })).toBeUndefined();
  });
});

describe('the cue line while the rider is off the front — #3493', () => {
  const cue: GroupRideCueShown = { kind: 'next-up', atSeconds: 10 };
  const walk: GroupRideLineShown = { walkthrough: 'on-front', atSeconds: 10, held: true };

  it('holds "Ahead of the group: ease back in." while the role lasts, at every coaching level', () => {
    expect(GROUP_RIDE_AHEAD_SENTENCE).toBe('Ahead of the group: ease back in.');
    for (const level of ['learn', 'remind', 'quiet'] as const) {
      // With no cue, a cue long past its shown time, a fresh cue and a held walkthrough step.
      for (const line of [undefined, cue, walk]) {
        for (const now of [10, 10 + GROUP_RIDE_CUE_SHOWN_SECONDS * 10]) {
          expect(groupRideCueShowing(line, now, level, 'off-the-front'), level).toBe(
            GROUP_RIDE_AHEAD_SENTENCE,
          );
        }
      }
    }
  });

  it('goes the frame the rider is back in the line: the line is as it was', () => {
    for (const role of ['last-wheel', 'in-line', 'on-front'] as const) {
      expect(groupRideCueShowing(undefined, 10, 'learn', role)).toBeUndefined();
      expect(groupRideCueShowing(cue, 10, 'learn', role)).toBe(GROUP_RIDE_CUE_TEXT['next-up']);
      expect(groupRideCueShowing(cue, 10, 'quiet', role)).toBeUndefined();
      expect(groupRideCueShowing(walk, 100, 'learn', role)).toBe(
        GROUP_RIDE_WALKTHROUGH_TEXT['on-front'],
      );
    }
  });

  it('is drawn on the HUD as the cue line, in Quiet too', async () => {
    mounted = await mount(
      panel(
        {
          place: 6,
          of: 6,
          gapMetres: undefined,
          pullLeftSeconds: undefined,
          groupSpeed: 8,
          targetSpeed: 8,
          live: true,
          ahead: true,
        },
        groupRideCueShowing(undefined, 0, 'quiet', 'off-the-front'),
      ),
    );
    expect(cueLine()).toBe(GROUP_RIDE_AHEAD_SENTENCE);
  });
});

describe('a quiet mark on the role strip — #3446, ADR 0101 D-5.6', () => {
  const IN_LINE: GroupRideHud = {
    place: 3,
    of: 6,
    gapMetres: 1.24,
    pullLeftSeconds: undefined,
    groupSpeed: 31.4 / 3.6,
    targetSpeed: 30 / 3.6,
    live: true,
  };

  /** The *Group* field's element on the HUD. */
  const groupField = (): Element | undefined =>
    [...document.querySelectorAll('.oyl-hud__field')].find(
      (each) => text(each.querySelector('dt')) === 'Group',
    );

  it('has a few words for every correction, and for nothing else', () => {
    expect(Object.keys(GROUP_RIDE_MARK_TEXT).sort()).toStrictEqual(
      [...CUE_CORRECTION_KINDS].sort(),
    );
    for (const kind of CUE_CORRECTION_KINDS) {
      // Never the cue's sentence: a mark is not said.
      expect(GROUP_RIDE_MARK_TEXT[kind]).not.toBe(GROUP_RIDE_CUE_TEXT[kind]);
      expect(GROUP_RIDE_MARK_TEXT[kind].length).toBeLessThanOrEqual(19);
    }
  });

  it('is drawn on the strip: its words in place of the average chosen, and the dashed outline', async () => {
    mounted = await mount(panel({ ...IN_LINE, mark: 'past-front' }, undefined));
    expect(field('Group')).toBe(`Group 31 km/h ${GROUP_RIDE_MARK_TEXT['past-front']}`);
    expect(groupField()?.classList.contains('oyl-hud__field--alert')).toBe(true);
    // The place in the line is untouched.
    expect(field('In line')).toBe('In line 3 of 6 Gap 1.2 m');
    // With none, the average chosen and no outline.
    await mounted.rerender(panel(IN_LINE, undefined));
    expect(field('Group')).toBe('Group 31 km/h Target average 30');
    expect(groupField()?.classList.contains('oyl-hud__field--alert')).toBe(false);
  });

  it('is not drawn with no power reading', () => {
    const [, group] = groupRideReadings({ ...IN_LINE, mark: 'close-gap', live: false }, 'metric');
    expect(group?.detail).toBe('Target average 30');
    expect(group?.alert).toBeUndefined();
  });

  it('is not drawn while the strip already says Ahead (#3493): one fact, once', () => {
    const [place, group] = groupRideReadings(
      { ...IN_LINE, ahead: true, mark: 'past-front' },
      'metric',
    );
    expect(place?.value).toBe(GROUP_RIDE_ROLE_TEXT['off-the-front']);
    expect(group?.detail).toBe('Target average 30');
    expect(group?.alert).toBeUndefined();
  });

  it('through a scripted surge: on the strip for its shown time, never on the cue line, never in the live region', async () => {
    // The rider first in a line of four, over the group's speed for the first 60 s: surging, surging, a mark.
    const windows = rideLine({
      line: [{ id: RIDER, kind: 'rider' }, bot('b1'), bot('b2'), bot('b3')],
      seed: 1,
      seconds: 90,
    }).windows;
    const surge = (window: LineWindow): RotationView =>
      window.atMs < 60_000
        ? {
            ...window.view,
            members: {
              ...window.view.members,
              [RIDER]: {
                ...(window.view.members[RIDER] as MemberView),
                speedMps: window.view.groupSpeedMps + 1,
              },
            },
          }
        : window.view;
    let cues = startCues(0);
    let shown: GroupRideCueShown | undefined;
    let offered: GroupRideLineShown | undefined;
    let mark: GroupRideMarkShown | undefined;
    let state: AnnouncerState = INITIAL_ANNOUNCER;
    let before = '';
    mounted = await mount(panel(stripOf(windows[0] as LineWindow), undefined));
    const marked: number[] = [];
    const lines = new Set<string>();
    const spoken = new Set<string>();
    for (const window of windows) {
      const answer = stepCues(cues, {
        rotation: window.step,
        line: surge(window),
        powerWatts: 200,
        thresholdWatts: null,
      });
      cues = answer.state;
      const now = window.atMs / 1_000;
      shown = groupRideCueSelected(shown, answer.cue, now);
      mark = groupRideMarkSelected(mark, answer.mark, now);
      const strip = { ...stripOf(window), mark: groupRideMarkShowing(mark, now) };
      const offer = groupRideCueEvent(shown, offered);
      offered = offer.offered;
      const said = announce(state, {
        now,
        readings: hudReadings({
          profile: PROFILE,
          state: atStartLine(PROFILE),
          cadence: { value: 88, live: true },
          heartRate: { value: 150, live: true },
          groupRide: strip,
        }),
        events: offer.event === undefined ? [] : [offer.event],
        preference: ANNOUNCING,
      });
      state = said.state;
      before = said.sentence ?? before;
      await mounted.rerender(panel(strip, groupRideCueShowing(shown, now), before));
      if ((field('Group') ?? '').endsWith(GROUP_RIDE_MARK_TEXT.surging)) marked.push(now);
      lines.add(cueLine() ?? '');
      spoken.add(region());
    }
    // Said twice, then a mark: on the strip for its shown time, a second at a time.
    expect(spoken).toContain(GROUP_RIDE_CUE_TEXT.surging);
    expect(marked).toHaveLength(GROUP_RIDE_MARK_SHOWN_SECONDS);
    expect(
      marked.every((at, index) => index === 0 || at === (marked[index - 1] as number) + 1),
    ).toBe(true);
    // Never a sentence of its own, on the cue line or in the live region.
    for (const each of [...lines, ...spoken]) {
      expect(each).not.toContain(GROUP_RIDE_MARK_TEXT.surging);
    }
  });
});

describe('the announcer’s rank for a cue — #3305, ADR 0101 D-5.5', () => {
  const cue = (kind: CueKind): AnnouncementEvent => ({
    kind: 'group-ride-cue',
    text: GROUP_RIDE_CUE_TEXT[kind],
  });

  it('is one rank: below every safety and workout sentence, above a lap and every reading', () => {
    const rank = PRIORITY.indexOf('group-ride-cue');
    expect(rank).toBeGreaterThan(-1);
    expect(PRIORITY.filter((kind) => kind.startsWith('group-ride'))).toEqual(['group-ride-cue']);
    for (const above of [
      'trainer-lost',
      'workout-fault',
      'interval-now',
      'interval-ahead',
      'climb-ahead',
      'not-recording',
      'screen-off-risk',
      'erg-held',
      'hold-changed',
      'plan-changed',
    ] as const) {
      expect(rank, above).toBeGreaterThan(PRIORITY.indexOf(above));
    }
    for (const below of ['lap-ended', 'power-off-target', 'distance-tick', 'power'] as const) {
      expect(rank, below).toBeLessThan(PRIORITY.indexOf(below));
    }
    // It follows the rider's announcement setting.
    expect(ALWAYS_SPOKEN).not.toContain('group-ride-cue');
  });

  it.each([
    ['a workout block', { kind: 'interval-now', text: 'Now: 4 minutes at 200 watts.' }],
    ['a safety sentence', { kind: 'trainer-lost', text: 'Control lost.' }],
    ['the climb ahead', { kind: 'climb-ahead', text: 'Climb in 250 metres.' }],
  ] as const)(
    'due in the same window as %s: that one reaches the live region and the cue is dropped, not queued',
    async (_name, higher) => {
      mounted = await mount(panel(undefined, undefined));
      let state: AnnouncerState = INITIAL_ANNOUNCER;
      const heard: string[] = [];
      const say = async (now: number, events: readonly AnnouncementEvent[]): Promise<void> => {
        const said = announce(state, { now, readings: [], events, preference: ANNOUNCING });
        state = said.state;
        if (said.sentence !== undefined) {
          await mounted?.rerender(panel(undefined, undefined, said.sentence));
          heard.push(region());
        }
      };
      // Something was said a second ago, so both of these wait for the window.
      await say(0, [{ kind: 'lap-ended', text: 'Lap 1 done.' }]);
      await say(1, [cue('pull-off'), higher]);
      // The window opens, and stays open for three more of them.
      for (let now = ANNOUNCE_WINDOW_SECONDS; now <= 4 * ANNOUNCE_WINDOW_SECONDS; now += 0.5) {
        await say(now, []);
      }
      expect(heard).toEqual(['Lap 1 done.', higher.text]);
      expect(heard).not.toContain(GROUP_RIDE_CUE_TEXT['pull-off']);
    },
  );

  it('is said when nothing higher is due, and only with announcements on', () => {
    const on = announce(INITIAL_ANNOUNCER, {
      now: 0,
      readings: [],
      events: [cue('next-up')],
      preference: ANNOUNCING,
    });
    expect(on.sentence).toBe('You are next on the front.');
    expect(on.kind).toBe('group-ride-cue');
    const off = announce(INITIAL_ANNOUNCER, {
      now: 0,
      readings: [],
      events: [cue('next-up')],
      preference: DEFAULT_ANNOUNCEMENTS,
    });
    expect(off.sentence).toBeUndefined();
  });

  it('a cue is offered once: the same cue on the next frame offers nothing', () => {
    const first: GroupRideCueShown = { kind: 'next-up', atSeconds: 10 };
    expect(groupRideCueEvent(undefined, undefined)).toEqual({
      event: undefined,
      offered: undefined,
    });
    const offer = groupRideCueEvent(first, undefined);
    expect(offer.event).toEqual(cue('next-up'));
    expect(offer.offered).toBe(first);
    const repeat = groupRideCueEvent(first, offer.offered);
    expect(repeat.event).toBeUndefined();
    expect(repeat.offered).toBe(first);
    // The same kind selected again is a new cue.
    const again = groupRideCueSelected(first, { kind: 'next-up' }, 200);
    expect(again).toEqual({ kind: 'next-up', atSeconds: 200 });
    expect(again).not.toBe(first);
    expect(groupRideCueEvent(again, first).event).toEqual(cue('next-up'));
    // A window that selected none keeps the one before.
    expect(groupRideCueSelected(first, null, 11)).toBe(first);
  });
});

describe('the pull’s countdown never reaches the live region — #3305, ADR 0101 D-5.3', () => {
  it('counts the region’s updates over a 30 s pull: the cues, and no second of the countdown', async () => {
    const windows = rotation();
    const from = windows.findIndex((window) => window.step.roles[RIDER] === 'on-front');
    expect(from).toBeGreaterThan(0);
    let cues = startCues(0);
    let shown: GroupRideCueShown | undefined;
    let offered: GroupRideLineShown | undefined;
    let state: AnnouncerState = INITIAL_ANNOUNCER;
    mounted = await mount(panel(stripOf(windows[0] as LineWindow), undefined));
    const updates: string[] = [];
    const counted = new Set<string>();
    let before = region();
    for (const [index, window] of windows.entries()) {
      const answer = stepCues(cues, {
        rotation: window.step,
        line: window.view,
        powerWatts: 200,
        thresholdWatts: null,
      });
      cues = answer.state;
      const now = window.atMs / 1_000;
      shown = groupRideCueSelected(shown, answer.cue, now);
      const strip = stripOf(window);
      const offer = groupRideCueEvent(shown, offered);
      offered = offer.offered;
      // The frame's loop: the HUD's own readings, the strip's included, go to the core.
      const said = announce(state, {
        now,
        readings: hudReadings({
          profile: PROFILE,
          state: atStartLine(PROFILE),
          cadence: { value: 88, live: true },
          heartRate: { value: 150, live: true },
          groupRide: strip,
        }),
        events: offer.event === undefined ? [] : [offer.event],
        preference: { ...DEFAULT_ANNOUNCEMENTS, enabled: true },
      });
      state = said.state;
      await mounted.rerender(
        panel(strip, groupRideCueShowing(shown, now), said.sentence ?? before),
      );
      if (window.step.roles[RIDER] !== 'on-front' || index < from) {
        before = region();
        continue;
      }
      const pull = /Pull (\d+) s/.exec(field('In line') ?? '');
      if (pull?.[1] !== undefined) counted.add(pull[1]);
      if (region() !== before) updates.push(region());
      before = region();
    }
    // The strip counted the whole pull down, a second at a time.
    expect(counted.size).toBeGreaterThanOrEqual(ROTATION_RIDER_PULL_MS / 1_000);
    // The region changed for the pull's cues and the ride's ordinary readings,
    // far fewer times than the countdown's seconds, and never with a second of it.
    expect(updates).toContain(GROUP_RIDE_CUE_TEXT['your-pull']);
    expect(updates).toContain(GROUP_RIDE_CUE_TEXT['pull-off']);
    expect(updates.length, updates.join(' | ')).toBeLessThanOrEqual(3);
    for (const update of updates) {
      expect(update).not.toMatch(/Pull \d|In line|\d+ s\b/);
    }
  });
});

/**
 * #3422, ADR 0101 D-5.3: **Quiet never makes sound the only carrier.** A real
 * session (`group-ride/line-testing.ts`, the scripted rider at a live power)
 * coached at Quiet, its pull held past the ask so the line asks it off, and
 * stopped late so the line waits. Each frame is what `GameView` does with it:
 * the cue is offered the announcer (where #3306 requests its sound), and the
 * strip carries the cue offered.
 */
describe('Quiet never makes sound the only carrier — #3422', () => {
  /** The label of the strip's place field, as drawn. */
  const placeLabel = (): string =>
    text(document.querySelector('.oyl-hud__field--group-ride dt') ?? undefined);

  it('for each kind Quiet selects, the strip changes on the frame the cue is offered, and the announcer is offered the sentence', async () => {
    const frames = rideSession({
      seconds: 300,
      // Fading from 35 s, so the line comes round before the next rider would come through (#3499).
      pullSeconds: 35,
      powerWatts: 180,
      coaching: { level: 'quiet', fade: true },
      stopped: (at) => at >= 270 && at < 280,
    });
    const first = frames[0] as LineFrame;
    mounted = await mount(
      panel(groupRideStrip(first.session, true, { cue: undefined }), undefined),
    );
    let offered: GroupRideCueShown | undefined;
    const carried = new Set<CueKind>();
    for (const [index, frame] of frames.entries()) {
      const now = frame.session.state.atMs / 1_000;
      // Never a cue line in Quiet.
      expect(groupRideCueShowing(frame.session.cue, now, 'quiet')).toBeUndefined();
      const previous = offered;
      const offer = groupRideCueEvent(frame.session.cue, previous);
      if (offer.offered !== undefined && 'walkthrough' in offer.offered) {
        throw new Error('a ride at Quiet offers no walkthrough line');
      }
      offered = offer.offered;
      if (offer.event === undefined || offered === undefined) continue;
      const { kind } = offered;
      const before = (frames[index - 1] ?? first).session;
      await mounted.rerender(
        panel(
          groupRideStrip(before, true, { cue: previous }),
          groupRideCueShowing(previous, now, 'quiet'),
        ),
      );
      const was = placeLabel();
      await mounted.rerender(
        panel(
          groupRideStrip(frame.session, true, { cue: offered }),
          groupRideCueShowing(offered, now, 'quiet'),
        ),
      );
      const is = placeLabel();
      expect(is, `${kind} at ${String(now)} s`).not.toBe(was);
      expect(is).toBe(GROUP_RIDE_QUIET_CUE_TEXT[kind]);
      expect(cueLine()).toBeUndefined();
      // The announcer is offered the cue's sentence on that frame.
      expect(offer.event).toStrictEqual({
        kind: 'group-ride-cue',
        text: GROUP_RIDE_CUE_TEXT[kind],
      });
      carried.add(kind);
    }
    // Every kind Quiet selects but a drop ride's two (#3420): this ride is no-drop, and the
    // drop case's strip is held in `group-ride/ride-group.test.ts`. And but the next rider
    // coming through (#3499): this rider fades, and is never passed for overstaying. The case
    // for it is the one above.
    expect([...carried].sort()).toStrictEqual(
      CUE_LEVEL_KINDS.quiet
        .filter(
          (kind) =>
            kind !== 'coming-through' && !(CUE_DROP_KINDS as readonly CueKind[]).includes(kind),
        )
        .sort(),
    );
    // Between cues the strip names the role.
    const last = (frames.at(-1) as LineFrame).session;
    await mounted.rerender(panel(groupRideStrip(last, true, { cue: undefined }), undefined));
    expect(placeLabel()).toBe(GROUP_RIDE_ROLE_TEXT[last.role]);
  });

  it('has a word for every kind Quiet can select and every role, none of them a cue line', () => {
    for (const kind of CUE_LEVEL_KINDS.quiet) {
      expect(GROUP_RIDE_QUIET_CUE_TEXT[kind], kind).toBeTypeOf('string');
    }
    expect(Object.keys(GROUP_RIDE_ROLE_TEXT).sort()).toStrictEqual([...RIDER_ROLES].sort());
    // Learn and remind keep the strip as it was.
    const [line] = groupRideReadings(
      {
        place: 2,
        of: 6,
        gapMetres: 1,
        pullLeftSeconds: undefined,
        groupSpeed: 8,
        targetSpeed: 8,
        live: true,
      },
      'metric',
    );
    expect(line?.label).toBe(GROUP_RIDE_TEXT.line);
    // With no reading, Quiet's label is the strip's own too: no role read off a rider the ride cannot read.
    const [lost] = groupRideReadings(
      {
        place: 2,
        of: 6,
        gapMetres: 1,
        pullLeftSeconds: undefined,
        groupSpeed: 8,
        targetSpeed: 8,
        live: false,
        quiet: { role: 'in-line', cue: 'regroup' },
      },
      'metric',
    );
    expect(lost?.label).toBe(GROUP_RIDE_TEXT.line);
    expect(groupRideCueShowing({ kind: 'regroup', atSeconds: 0 }, 1, 'remind')).toBe(
      GROUP_RIDE_CUE_TEXT.regroup,
    );
  });
});

/**
 * #3655, the owner's ride of 2026-12-03: *"I can see where I am but I don't
 * know when I should be moving up."* The strip's look-ahead and the two cues,
 * through the game's own session (`group-ride/line-testing.ts`: five bots, the
 * rider on the last wheel at a live power) on the HUD the game mounts.
 */
describe('when the rider’s turn is coming, on the real HUD — #3655', () => {
  const IN_LINE: GroupRideHud = {
    place: 4,
    of: 8,
    gapMetres: 0.6,
    pullLeftSeconds: undefined,
    groupSpeed: 31.4 / 3.6,
    targetSpeed: 30 / 3.6,
    live: true,
    frontIn: { riders: 3, seconds: 82 },
  };
  const detailOf = (hud: GroupRideHud): string | undefined =>
    groupRideReadings(hud, 'metric')[0]?.detail;

  it('the words: riders and about how long, You’re next with one ahead, and never nought or less', () => {
    expect(GROUP_RIDE_TEXT.frontIn(2, 52)).toBe('Front in 2 riders · ~50 s');
    expect(GROUP_RIDE_TEXT.frontInSaid(2, 52)).toBe('Front in 2 riders, about 50 seconds');
    expect(GROUP_RIDE_TEXT.frontIn(1, 21.4)).toBe("You're next · ~20 s");
    expect(GROUP_RIDE_TEXT.frontInSaid(1, 21.4)).toBe("You're next, about 20 seconds");
    // To the nearest five seconds under two minutes, and the nearest minute from there.
    expect(GROUP_RIDE_TEXT.frontIn(4, 117)).toBe('Front in 4 riders · ~115 s');
    expect(GROUP_RIDE_TEXT.frontIn(4, 118)).toBe('Front in 4 riders · ~2 min');
    expect(GROUP_RIDE_TEXT.frontIn(7, 215)).toBe('Front in 7 riders · ~4 min');
    expect(GROUP_RIDE_TEXT.frontInSaid(7, 215)).toBe('Front in 7 riders, about 4 minutes');
    // With nothing left to count, no time at all: never "~0 s", and never under it.
    for (const seconds of [2.4, 0, -6]) {
      expect(GROUP_RIDE_TEXT.frontIn(1, seconds)).toBe("You're next");
      expect(GROUP_RIDE_TEXT.frontInSaid(1, seconds)).toBe("You're next");
    }
  });

  it('is under the place while the rider holds the wheel, and gives way to what is more pressing', () => {
    const [line] = groupRideReadings(IN_LINE, 'metric');
    expect(line?.detail).toBe('Front in 3 riders · ~80 s');
    expect(line?.detailSaid).toBe('Front in 3 riders, about 80 seconds');
    // A gap past the wheel's band is the gap, as before; at the band it is still the turn.
    expect(detailOf({ ...IN_LINE, gapMetres: CUE_GAP_METRES })).toBe('Front in 3 riders · ~80 s');
    const [gapped] = groupRideReadings({ ...IN_LINE, gapMetres: CUE_GAP_METRES + 0.5 }, 'metric');
    expect(gapped?.detail).toBe('Gap 2.5 m');
    expect(gapped?.detailSaid).toBeUndefined();
    // The seat the rules have them in, the pull's own countdown and a drop ride's warning come first.
    for (const first of [{ seat: 5 }, { pullLeftSeconds: 12 }, { warningLeftSeconds: 7 }]) {
      const [other] = groupRideReadings({ ...IN_LINE, ...first }, 'metric');
      expect(other?.detail, JSON.stringify(first)).not.toContain('Front in');
      expect(other?.detailSaid, JSON.stringify(first)).toBeUndefined();
    }
    // No power reading: nothing about a rider the ride cannot read.
    const [lost] = groupRideReadings({ ...IN_LINE, live: false }, 'metric');
    expect(lost?.detail).toBeUndefined();
    expect(lost?.detailSaid).toBeUndefined();
    // And with no turn coming the strip is as it was.
    expect(detailOf({ ...IN_LINE, frontIn: undefined })).toBe('Gap 0.6 m');
  });

  /** One ride for the cases below: two turns of the rider behind five bots (#1688). */
  const frames = rideSession({
    bots: 5,
    seconds: 420,
    powerWatts: 180,
    coaching: { level: 'learn', fade: false },
  });
  const seatOf = (session: GroupRideSession): number =>
    session.state.rotation.order.indexOf(GROUP_RIDE_RIDER_ID);
  /** The frames a new cue of `kind` was selected in. */
  const selectedIn = (kind: CueKind): readonly LineFrame[] =>
    frames.filter(
      ({ session }, index) =>
        session.cue?.kind === kind && session.cue !== frames[index - 1]?.session.cue,
    );

  it('the session’s strip counts the riders ahead and never counts down past nought', () => {
    let shown = 0;
    let fell = 0;
    frames.forEach(({ session }, index) => {
      const { frontIn, pullLeftSeconds } = groupRideStrip(session, true);
      const seat = seatOf(session);
      if (session.role === 'on-front') {
        // While they pull it is hidden: the pull's own countdown is the reading.
        expect(frontIn).toBeUndefined();
        expect(pullLeftSeconds).toBeDefined();
        return;
      }
      if (frontIn === undefined) return;
      shown += 1;
      expect(frontIn.riders).toBe(seat >= 0 ? seat : session.state.rotation.order.length);
      expect(frontIn.seconds).toBeGreaterThanOrEqual(0);
      const before = frames[index - 1]?.session;
      const was = before === undefined ? undefined : groupRideStrip(before, true).frontIn;
      // With the same riders ahead and the same pull still running, it only ever falls. (One
      // that is over, until the window that changes the front, has nothing left to fall.)
      const { pull } = session.state.rotation;
      if (
        was !== undefined &&
        was.riders === frontIn.riders &&
        pull !== null &&
        pull.endsAtMs > session.state.atMs &&
        before?.state.rotation.pull === pull
      ) {
        expect(frontIn.seconds).toBeLessThanOrEqual(was.seconds + 1e-9);
        if (frontIn.seconds < was.seconds) fell += 1;
      }
    });
    expect(shown).toBeGreaterThan(frames.length / 2);
    expect(fell).toBeGreaterThan(1_000);
    // From the last wheel of six: five riders ahead, and their five pulls.
    const start = groupRideStrip((frames[1] as LineFrame).session, true).frontIn;
    expect(start?.riders).toBe(5);
    expect(start?.seconds).toBeGreaterThan(100);
  });

  it('a rider who sits in has no look-ahead: the gap, as before', () => {
    let session = startGroupRideSession({
      choice: { targetSpeed: SCRIPT_TARGET_MPS, bots: 5, level: 'learn' },
      profile: SCRIPT_FLAT,
      riderDistance: 100,
      riderSpeed: SCRIPT_TARGET_MPS,
      seed: 7,
    }) as GroupRideSession;
    expect(groupRideStrip(session, true).frontIn?.riders).toBe(5);
    session = setGroupSitIn(session, true);
    expect(groupRideStrip(session, true).frontIn).toBeUndefined();
    expect(groupRideStrip(setGroupSitIn(session, false), true).frontIn?.riders).toBe(5);
  });

  it('reads each bot’s reserve as it is now: one that has spent half of it is planned a shorter pull', () => {
    const { session } = frames.find(
      (frame) => seatOf(frame.session) >= 3 && frame.session.phase === 'steady',
    ) as LineFrame;
    // The bot on the second wheel: its pull is still to come, and is planned from its reserve.
    const id = session.state.rotation.order[1] as string;
    const bot = session.state.bots[id];
    if (bot === undefined) throw new Error('the second wheel is a bot of the session');
    const spent: GroupRideSession = {
      ...session,
      state: {
        ...session.state,
        bots: {
          ...session.state.bots,
          [id]: { ...bot, energy: { ...bot.energy, wbalJoules: bot.energy.wbalJoules / 2 } },
        },
      },
    };
    const full = groupRideStrip(session, true).frontIn?.seconds ?? Number.NaN;
    const less = groupRideStrip(spent, true).frontIn?.seconds ?? Number.NaN;
    // Half a reserve is a quarter off the pull: some seconds, and no more than a quarter of the longest.
    expect(full - less).toBeGreaterThan(3);
    expect(full - less).toBeLessThan(12.5);
  });

  it('off the wheel, and with the line held for them, there is no look-ahead', () => {
    // A rider who follows 10 m back is gapped: the strip's business is the gap.
    const gapped = rideSession({ bots: 5, seconds: 40, powerWatts: 180, wheelGapMetres: 10 })
      .map(({ session }) => session)
      .filter((session) => session.role === 'gapped');
    expect(gapped.length).toBeGreaterThan(0);
    for (const session of gapped) {
      // They still have a seat in the order, and riders ahead of it.
      expect(seatOf(session)).toBeGreaterThan(0);
      expect(groupRideStrip(session, true).frontIn).toBeUndefined();
    }
    // A rider who stops: the line waits, and the strip says so and nothing of a turn.
    const stopped = rideSession({
      bots: 5,
      seconds: 60,
      powerWatts: 180,
      stopped: (at) => at >= 20,
    }).map(({ session }) => groupRideStrip(session, true));
    const waiting = stopped.filter((strip) => strip.waiting === true);
    expect(waiting.length).toBeGreaterThan(0);
    expect(waiting.every((strip) => strip.frontIn === undefined)).toBe(true);
    expect(stopped.some((strip) => strip.frontIn !== undefined)).toBe(true);
  });

  it('on the HUD: Front in N riders under the place, heard in words, and not a live region', async () => {
    // A frame with riders ahead and the rider on the wheel, in a steady line.
    const frame = frames.find(
      ({ session }) =>
        seatOf(session) >= 3 &&
        session.phase === 'steady' &&
        groupRideStrip(session, true).seat === undefined,
    ) as LineFrame;
    const strip = groupRideStrip(frame.session, true);
    const riders = seatOf(frame.session);
    expect(strip.frontIn?.riders).toBe(riders);
    mounted = await mount(panel(strip, undefined));
    const drawn = GROUP_RIDE_TEXT.frontIn(riders, strip.frontIn?.seconds ?? Number.NaN);
    const heard = GROUP_RIDE_TEXT.frontInSaid(riders, strip.frontIn?.seconds ?? Number.NaN);
    expect(drawn).toMatch(/^Front in \d riders · ~\d+ (?:s|min)$/);
    const found = [...document.querySelectorAll('.oyl-hud__field')].find(
      (each) => text(each.querySelector('dt')) === 'In line',
    );
    const detail = found?.querySelector('.oyl-hud__detail');
    // Drawn in symbols and hidden from a screen reader, which hears the words in the same `dd`.
    expect(text(detail)).toBe(drawn);
    expect(detail?.getAttribute('aria-hidden')).toBe('true');
    const said = found?.querySelector('dd .oyl-visually-hidden');
    expect(text(said)).toBe(heard);
    expect(said?.closest('[aria-hidden]')).toBeNull();
    // Not a live region: the look-ahead never interrupts, and the HUD still has the one.
    expect(found?.closest('[role="status"], [aria-live]')).toBeNull();
    expect(document.querySelectorAll('[role="status"], [aria-live]')).toHaveLength(1);
    // The strip's other details are read as drawn, as they were.
    const group = [...document.querySelectorAll('.oyl-hud__field')].find(
      (each) => text(each.querySelector('dt')) === 'Group',
    );
    expect(group?.querySelector('.oyl-hud__detail')?.hasAttribute('aria-hidden')).toBe(false);
  });

  /** Each new cue of the ride offered to the announcer and shown, as `GameView` does it. */
  async function ridden(): Promise<
    readonly {
      readonly frame: LineFrame;
      readonly line: string | undefined;
      readonly said: string;
    }[]
  > {
    mounted = await mount(panel(groupRideStrip((frames[0] as LineFrame).session, true), undefined));
    let state: AnnouncerState = INITIAL_ANNOUNCER;
    let offered: GroupRideLineShown | undefined;
    const seen: { frame: LineFrame; line: string | undefined; said: string }[] = [];
    for (const frame of frames) {
      const { session } = frame;
      const offer = groupRideCueEvent(session.cue, offered);
      if (offer.event === undefined) continue;
      offered = offer.offered;
      const now = session.state.atMs / 1_000;
      const strip = groupRideStrip(session, true);
      const spoken = announce(state, {
        now,
        readings: hudReadings({
          profile: PROFILE,
          state: atStartLine(PROFILE),
          cadence: { value: 88, live: true },
          heartRate: { value: 150, live: true },
          groupRide: strip,
        }),
        events: [offer.event],
        preference: ANNOUNCING,
      });
      state = spoken.state;
      await mounted.rerender(
        panel(strip, groupRideCueShowing(session.cue, now), spoken.sentence ?? ''),
      );
      seen.push({ frame, line: cueLine(), said: region() });
    }
    return seen;
  }

  it('You are next on the front: shown and said once a turn, about ten seconds ahead', async () => {
    const seen = await ridden();
    const nextUps = seen.filter(({ frame }) => frame.session.cue?.kind === 'next-up');
    const pulls = selectedIn('your-pull');
    expect(pulls.length).toBeGreaterThanOrEqual(2);
    expect(nextUps).toHaveLength(pulls.length);
    nextUps.forEach(({ frame, line, said }, turn) => {
      // On the cue line and in the one live region, in the frame it was selected.
      expect(line).toBe(GROUP_RIDE_CUE_TEXT['next-up']);
      expect(said).toBe(GROUP_RIDE_CUE_TEXT['next-up']);
      // The strip beside it says the same: one rider ahead, and about ten seconds.
      const strip = groupRideStrip(frame.session, true);
      expect(strip.frontIn?.riders).toBe(1);
      expect(strip.frontIn?.seconds).toBeLessThanOrEqual(CUE_NEXT_UP_AHEAD_MS / 1_000);
      expect(strip.frontIn?.seconds).toBeGreaterThan(CUE_NEXT_UP_AHEAD_MS / 1_000 - 1.5);
      // And the turn came: about ten seconds on, never before it was said.
      const pull = pulls[turn] as LineFrame;
      const ahead = pull.at - frame.at;
      expect(ahead).toBeGreaterThanOrEqual(CUE_NEXT_UP_AHEAD_MS / 1_000 - 1.5);
      expect(ahead).toBeLessThanOrEqual(CUE_NEXT_UP_AHEAD_MS / 1_000 + 2);
    });
  });

  it('Line moving up: shown and said once a turn, for the change that makes the rider third', async () => {
    const seen = await ridden();
    const ups = seen.filter(({ frame }) => frame.session.cue?.kind === 'line-up');
    const pulls = selectedIn('your-pull');
    // Behind five bots the line moves up under the rider four times a turn; one is said.
    expect(ups).toHaveLength(pulls.length);
    expect(ups.length).toBeGreaterThanOrEqual(2);
    for (const { frame, line, said } of ups) {
      const { session } = frame;
      // Third in the line as it is said, with two riders ahead on the strip beside it.
      expect(seatOf(session)).toBe(CUE_LINE_UP_SEAT);
      expect(groupRideStrip(session, true).frontIn?.riders).toBe(2);
      expect(line).toBe('Line moving up: you are third.');
      expect(said).toBe('Line moving up: you are third.');
      // In the window the front changed.
      const index = frames.indexOf(frame);
      const before = frames
        .slice(Math.max(0, index - 25), index + 1)
        .map((each) => each.session.state.rotation.order[0]);
      expect(new Set(before).size).toBe(2);
    }
    // The other changes that moved the rider up were not said: there are more of them than cues.
    let changes = 0;
    frames.forEach(({ session }, index) => {
      const before = frames[index - 1]?.session;
      if (before === undefined) return;
      const was = seatOf(before);
      const seat = seatOf(session);
      if (
        was >= 0 &&
        seat >= 2 &&
        seat < was &&
        before.state.rotation.order[0] !== session.state.rotation.order[0]
      ) {
        changes += 1;
      }
    });
    expect(changes).toBeGreaterThanOrEqual(3 * ups.length);
  });
});

describe('what no sentence may say — #3305 (ADR 0004 D, ADR 0009, ADR 0030, ADR 0101 D-5.4)', () => {
  /** Every word the group ride puts on the HUD or says: the cues, the label and the strip's. */
  const SENTENCES: readonly string[] = [
    ...CUE_KINDS.map((kind) => GROUP_RIDE_CUE_TEXT[kind]),
    GROUP_RIDE_CUE_LABEL,
    GROUP_RIDE_TEXT.line,
    GROUP_RIDE_TEXT.group,
    GROUP_RIDE_TEXT.pull(30),
    GROUP_RIDE_TEXT.gap('1.2 m'),
    GROUP_RIDE_TEXT.target('30'),
    // #3420: a drop ride's.
    GROUP_RIDE_TEXT.warning(7),
    GROUP_RIDE_TEXT.dropped,
    GROUP_RIDE_TEXT.behind,
    // #3425: the first-ride walkthrough's lines, and its words on the setup.
    ...Object.values(GROUP_RIDE_WALKTHROUGH_TEXT),
    ...Object.values(GROUP_WALKTHROUGH_OFFER_TEXT),
    // #3422: Quiet's words on the strip.
    ...Object.values(GROUP_RIDE_ROLE_TEXT),
    ...Object.values(GROUP_RIDE_QUIET_CUE_TEXT),
    // #3493: off the front, the cue line's sentence and the button's reason.
    GROUP_RIDE_AHEAD_SENTENCE,
    PULL_OFF_AHEAD_SENTENCE,
    ...CUE_CORRECTION_KINDS.map((kind) => GROUP_RIDE_MARK_TEXT[kind]),
    // #3655: the turn ahead, drawn and said, and `line-up` with each place it can say.
    GROUP_RIDE_TEXT.frontIn(7, 115),
    GROUP_RIDE_TEXT.frontIn(7, 230),
    GROUP_RIDE_TEXT.frontIn(1, 20),
    GROUP_RIDE_TEXT.frontInSaid(7, 115),
    GROUP_RIDE_TEXT.frontInSaid(7, 230),
    GROUP_RIDE_TEXT.frontInSaid(1, 20),
  ];
  const CUES: readonly string[] = [
    ...CUE_KINDS.map((kind) => GROUP_RIDE_CUE_TEXT[kind]),
    // #3425: said on the cue line as a cue is, so screened as one.
    ...Object.values(GROUP_RIDE_WALKTHROUGH_TEXT),
    // #3493: held on the cue line, so screened as a cue.
    GROUP_RIDE_AHEAD_SENTENCE,
  ];

  /**
   * The fixed "effort up" list: words that ask the rider for more. A cue asks
   * for the group's speed, for less, or for a place in the line, and never
   * for this.
   */
  const EFFORT_UP =
    /\b(?:harder|faster|push\w*|sprint\w*|attack\w*|chas\w*|dig\w*|surge\b|accelerat\w*|speed\s+up|more\s+(?:power|effort|watts)|pick\s+(?:it\s+)?up|go\s+(?:hard|deep|all\s+out)|give\s+it|step\s+on|hammer\w*|drive\w*|power\s+up|lift\s+(?:the|your)|raise\s+(?:the|your)|catch\s+up|hurry|quick\w*|come\s+on|keep\s+up|don'?t\s+(?:slow|ease|stop)|no\s+pain|suffer\w*|empty\s+the)\b/i;

  /** The one use of a listed word that asks for less: "no faster". */
  const withoutNoFaster = (sentence: string): string => sentence.replace(/\bno faster\b/gi, '');

  it('no digit run in any cue, so nothing that could be a coordinate or a target', () => {
    for (const sentence of CUES) expect(sentence, sentence).not.toMatch(/\d/);
    // The strip's own digits are a count of seconds, a gap and a speed: never a coordinate's run.
    for (const sentence of SENTENCES) expect(sentence, sentence).not.toMatch(/-?\d+\.\d{3,}/);
  });

  it('no place name: no capital but a sentence’s first letter', () => {
    for (const sentence of SENTENCES) {
      const inside = sentence.replace(/(^|[.!?]\s+)\p{Lu}/gu, '$1');
      expect(inside, sentence).not.toMatch(/\p{Lu}/u);
    }
  });

  it('none of the load-metric trademarks, no medical wording and no number, by the pacer line’s screen', () => {
    for (const sentence of CUES) {
      expect(pacerSayProblem(sentence), sentence).toBeUndefined();
    }
    for (const sentence of SENTENCES) {
      expect(sentence, sentence).not.toMatch(/\b(?:NP|TSS|IF|CTL|ATL|TSB)\b/);
      expect(sentence, sentence).not.toMatch(
        /normali[sz]ed\s+power|training\s+stress|intensity\s+factor|training\s+load/i,
      );
      expect(sentence, sentence).not.toMatch(
        /\b(?:heart|cardiac|medical\w*|doctors?|injur\w*|pain\w*|health\w*|fatigue\w*|tired|exhaust\w*|lactate|breath\w*|calories?|fitness|weight|body)\b/i,
      );
    }
  });

  it('no other product’s wording, and nobody is called a leader', () => {
    for (const sentence of SENTENCES) {
      expect(sentence, sentence).not.toMatch(
        /\b(?:leaders?|zwift\w*|strava\w*|peloton\w*|rouvy|trainerroad|wahoo)\b/i,
      );
    }
  });

  it('none urges more effort: nothing from the fixed "effort up" list', () => {
    for (const sentence of SENTENCES) {
      expect(withoutNoFaster(sentence), sentence).not.toMatch(EFFORT_UP);
    }
    // The list can fail: it catches the sentence a careless cue would be.
    expect('Close the gap, push harder.').toMatch(EFFORT_UP);
    expect('Speed up to the wheel.').toMatch(EFFORT_UP);
    expect(withoutNoFaster('Ride faster.')).toMatch(EFFORT_UP);
  });
});
