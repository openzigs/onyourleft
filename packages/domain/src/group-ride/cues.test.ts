// SPDX-License-Identifier: Apache-2.0

/**
 * #3302: the rider's cue, chosen once per window from the rotation's answer.
 * Whole rides come from `line-testing.ts`; a correction's band is broken by
 * moving the rider in the view the selector reads, so the rotation's own
 * answer is the scripted one.
 */

import { describe, expect, it } from 'vitest';

import type { BotCapacity } from '../lap-race/wbal';
import cuesSource from './cues.ts?raw';
import {
  CUE_ASK,
  CUE_EASE_REPEAT_MS,
  CUE_ASKS,
  CUE_CEILING_PER_MINUTE,
  CUE_CORRECTION_GAP_MS,
  CUE_CORRECTION_KINDS,
  CUE_DROP_KINDS,
  CUE_EVENT_KINDS,
  CUE_FADE_CLEAN_ROTATIONS,
  CUE_GAP_METRES,
  CUE_KINDS,
  CUE_LEVEL_KINDS,
  CUE_LEVELS,
  CUE_LINE_UP_LINE_LEAST,
  CUE_LINE_UP_SEAT,
  CUE_NEXT_UP_AHEAD_MS,
  CUE_PAST_FRONT_DWELL_MS,
  CUE_PAST_FRONT_METRES,
  CUE_PLACE_GRACE_MS,
  CUE_PLACE_KINDS,
  CUE_RUN_QUIET_MS,
  CUE_REMIND_BAND_SCALE,
  CUE_REMIND_EVENT_KINDS,
  CUE_TIME_CRITICAL,
  startCues,
  stepCues,
  type Cue,
  type CueCoaching,
  type CueEventKind,
  type CueCorrectionKind,
  type CueKind,
  type CueLevel,
  type CueState,
} from './cues';
import { GROUP_DROP_WARNING_MS } from './drop';
import { GroupRideError } from './errors';
import { CUES_ON_MAIN, type MainSelection } from './fixtures/cues-main';
import type { LinePhase, RiderRole } from './roles';
import { rideLine, SCRIPT_GROUP_SPEED_MPS, type LineScript, type LineWindow } from './line-testing';
import {
  ROTATION_RIDER_GRACE_MS,
  ROTATION_RIDER_PULL_MS,
  ROTATION_RIDER_THROUGH_MS,
  ROTATION_WINDOW_MS,
  type LineMember,
  type MemberView,
  type RotationStep,
  type RotationView,
} from './rotation';
import { GROUP_BIKE_LENGTH_METRES, GROUP_LINE_SPACING_METRES } from './spacing';
import { GROUP_RIDE_CODE_VERSION } from './version';

function bot(id: string, cp = 250): LineMember {
  const capacity: BotCapacity = {
    cpWatts: cp,
    wPrimeJoules: 18_000,
    peakWatts: 1.8 * cp,
    floorWatts: 0.8 * cp,
  };
  return { id, kind: 'bot', capacity };
}

const RIDER: LineMember = { id: 'you', kind: 'rider' };

const SIX: readonly LineMember[] = [bot('b1'), bot('b2'), RIDER, bot('b3'), bot('b4'), bot('b5')];

/** The clean rider: holds the wheel, and presses pull off a window after the cue asks. */
const CLEAN = { signalAfterMs: ROTATION_RIDER_PULL_MS + ROTATION_WINDOW_MS };

/** `learn` with fading on: the setup's default (#3422). */
const FADING: CueCoaching = { level: 'learn', fade: true };

/** What the selector said in one window. */
interface Said {
  readonly atMs: number;
  readonly cue: Cue | null;
  readonly mark: CueCorrectionKind | null;
}

/** How a test changes one window before the selector reads it. */
interface Alter {
  readonly step?: (window: LineWindow) => RotationStep;
  readonly view?: (window: LineWindow) => RotationView;
  readonly power?: (atMs: number) => number | null;
  readonly threshold?: number | null;
  /** A drop ride's warning end at each window (#3420); absent, none. */
  readonly warning?: (atMs: number) => number | null;
  /** The coaching the selector starts at (#3422); absent, `startCues`'s own default. */
  readonly coaching?: CueCoaching;
}

/** The selector over a ride's windows; `states` is the selector after each window. */
function cuesOver(
  windows: readonly LineWindow[],
  alter: Alter = {},
): { said: readonly Said[]; state: CueState; states: readonly CueState[] } {
  let state = alter.coaching === undefined ? startCues(0) : startCues(0, alter.coaching);
  const said: Said[] = [];
  const states: CueState[] = [];
  for (const window of windows) {
    const step = stepCues(state, {
      rotation: alter.step?.(window) ?? window.step,
      line: alter.view?.(window) ?? window.view,
      powerWatts: alter.power === undefined ? 200 : alter.power(window.atMs),
      thresholdWatts: alter.threshold ?? null,
      ...(alter.warning === undefined ? {} : { warningEndsAtMs: alter.warning(window.atMs) }),
    });
    state = step.state;
    said.push({ atMs: window.atMs, cue: step.cue, mark: step.mark });
    states.push(state);
  }
  return { said, state, states };
}

function ride(
  script: Partial<LineScript> & { readonly line?: readonly LineMember[] },
): readonly LineWindow[] {
  return rideLine({ line: SIX, seed: 7, seconds: 300, ...script }).windows;
}

/** The kinds said, in order. */
function kinds(said: readonly Said[]): CueKind[] {
  return said.flatMap((each) => (each.cue === null ? [] : [each.cue.kind]));
}

/** `view` with the rider at `distanceM` and riding `speedMps`. */
function moveRider(view: RotationView, change: Partial<MemberView>): RotationView {
  const you = view.members['you'] as MemberView;
  return { ...view, members: { ...view.members, you: { ...you, ...change } } };
}

/** The odometer of the member ahead of the rider in the window's line. */
function aheadOfRider(window: LineWindow): number {
  const order = window.step.state.order;
  return (window.view.members[order[order.indexOf('you') - 1] as string] as MemberView).distanceM;
}

describe('one scripted rotation with a clean rider: each event once, in order', () => {
  it('next-up, your-pull, pull-off, ease, last-wheel, back-in-line', () => {
    const windows = ride({ rider: CLEAN });
    const { said } = cuesOver(windows);
    // The rotation's first lap of the rider: to the window they are back in the line.
    const back = said.findIndex((each) => each.cue?.kind === 'back-in-line');
    expect(back).toBeGreaterThan(0);
    expect(kinds(said.slice(0, back + 1))).toEqual([
      'next-up',
      'your-pull',
      'pull-off',
      'ease',
      'last-wheel',
      'back-in-line',
    ]);
    expect(said.slice(0, back + 1).every((each) => each.mark === null)).toBe(true);
  });
});

describe('each event once, on a clean rotation of any short line', () => {
  it.each([2, 3, 4])('a line of %i members: no event kind is said twice in a row', (size) => {
    const others = [bot('b1'), bot('b2'), bot('b3')].slice(0, size - 1);
    const line: readonly LineMember[] = [others[0] as LineMember, RIDER, ...others.slice(1)];
    const { said } = cuesOver(ride({ line, rider: CLEAN }));
    const spoken = kinds(said);
    expect(spoken).toContain('last-wheel');
    spoken.forEach((kind, at) => {
      if (kind !== 'ease' && kind !== 'last-wheel') return;
      expect(spoken[at + 1]).not.toBe(kind);
    });
    expect(spoken.filter((kind) => kind === 'last-wheel').length).toBe(
      spoken.filter((kind) => kind === 'ease').length,
    );
  });
});

describe('the next rotation cues the same events again', () => {
  it('each event once more, in the same order, on the rider’s second pull', () => {
    const { said } = cuesOver(ride({ rider: CLEAN, seconds: 450 }));
    const firstBack = said.findIndex((each) => each.cue?.kind === 'back-in-line');
    const secondBack = said.findIndex(
      (each, at) => at > firstBack && each.cue?.kind === 'back-in-line',
    );
    expect(secondBack).toBeGreaterThan(firstBack);
    // #3655: from the back of a line of six the line moves up under them three times, and the
    // one that makes them third is said.
    expect(kinds(said.slice(firstBack + 1, secondBack + 1))).toEqual([
      'line-up',
      'next-up',
      'your-pull',
      'pull-off',
      'ease',
      'last-wheel',
      'back-in-line',
    ]);
  });
});

describe('a correction only out of band for its dwell (bandwidth)', () => {
  /** The rider 2.5 m off the wheel ahead from 130 s, for `seconds`: in the line there from 121 s to 207 s. */
  const gapFor =
    (seconds: number) =>
    (window: LineWindow): RotationView =>
      window.atMs >= 130_000 &&
      window.atMs < 130_000 + seconds * 1_000 &&
      window.step.roles['you'] === 'in-line'
        ? moveRider(window.view, {
            distanceM: aheadOfRider(window) - GROUP_BIKE_LENGTH_METRES - 2.5,
          })
        : window.view;

  it('a 2.5 m gap for 3 s: no correction', () => {
    const windows = ride({ rider: CLEAN, seconds: 200 });
    expect(
      windows
        .filter((w) => w.atMs >= 130_000 && w.atMs < 136_000)
        .every((w) => w.step.roles['you'] === 'in-line'),
    ).toBe(true);
    const { said } = cuesOver(windows, { view: gapFor(3) });
    expect(said.filter((each) => each.cue?.family === 'correction')).toEqual([]);
  });

  it('a 2.5 m gap for 5 s: close-gap, once', () => {
    const windows = ride({ rider: CLEAN, seconds: 200 });
    const { said } = cuesOver(windows, { view: gapFor(5) });
    const corrections = said.filter((each) => each.cue?.family === 'correction');
    expect(corrections).toEqual([
      { atMs: 134_000, cue: { family: 'correction', kind: 'close-gap' }, mark: null },
    ]);
  });
});

describe('the same correction at most twice in a row, then a quiet mark', () => {
  it('a rider who surges on the front for 60 s hears surging twice, then a mark and no third cue', () => {
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3')];
    // Under 55 s: from #3499 the next rider comes through then.
    const windows = rideLine({ line, seed: 1, seconds: 54 }).windows;
    expect(windows.every((window) => window.step.roles['you'] === 'on-front')).toBe(true);
    const surge = (window: LineWindow): RotationView =>
      window.atMs < 60_000
        ? moveRider(window.view, { speedMps: SCRIPT_GROUP_SPEED_MPS + 1 })
        : window.view;
    const { said, state } = cuesOver(windows, { view: surge });
    const surging = said.filter((each) => each.cue?.kind === 'surging').map((each) => each.atMs);
    expect(surging).toEqual([5_000, 5_000 + CUE_CORRECTION_GAP_MS]);
    expect(said.filter((each) => each.mark !== null)).toEqual([
      { atMs: 5_000 + 2 * CUE_CORRECTION_GAP_MS, cue: null, mark: 'surging' },
    ]);
    expect(state.marks.surging).toBe(1);
  });

  it('a different correction in between starts the count again', () => {
    // Surging on every pull of the rider, and a shorter-pull after each.
    const windows = ride({ rider: CLEAN, seconds: 450 });
    const view = (window: LineWindow): RotationView =>
      window.step.roles['you'] === 'on-front'
        ? moveRider(window.view, { speedMps: SCRIPT_GROUP_SPEED_MPS + 1 })
        : window.view;
    const { said } = cuesOver(windows, { view, threshold: 180, power: () => 200 });
    const corrections = said.flatMap((each) =>
      each.cue?.family === 'correction' ? [each.cue.kind] : [],
    );
    expect(corrections.slice(0, 4)).toEqual(['surging', 'surging', 'shorter-pull', 'surging']);
    expect(said.filter((each) => each.mark !== null)).toEqual([]);
  });
});

describe('a run of the same correction ends after a quiet time (#3446)', () => {
  /** The rider named off the front through each of `spells`, `[from, to)` in seconds, whatever their seat. */
  const offFrontIn =
    (spells: readonly (readonly [number, number])[]) =>
    (window: LineWindow): RotationStep =>
      spells.some(([from, to]) => window.atMs >= from * 1_000 && window.atMs < to * 1_000)
        ? { ...window.step, roles: { ...window.step.roles, you: 'off-the-front' } }
        : window.step;

  /** Each `past-front` said or marked: when, and which. */
  function pastFront(spells: readonly (readonly [number, number])[]): [number, string][] {
    const windows = ride({ rider: CLEAN, seconds: 400 });
    const { said } = cuesOver(windows, { step: offFrontIn(spells) });
    return said.flatMap((each): [number, string][] =>
      each.cue?.kind === 'past-front'
        ? [[each.atMs, 'said']]
        : each.mark === 'past-front'
          ? [[each.atMs, 'mark']]
          : [],
    );
  }

  const first = 100_000 + CUE_PAST_FRONT_DWELL_MS;
  const marked = first + 2 * CUE_CORRECTION_GAP_MS;

  it('the same band broken again a quiet time after the last mark: said again, within the 20 s limit', () => {
    // Out from 100 s to 150 s: said, said, marked; then in band until the run has ended.
    const again = marked / 1_000 + CUE_RUN_QUIET_MS / 1_000;
    expect(
      pastFront([
        [100, 150],
        [again, again + 30],
      ]),
    ).toEqual([
      [first, 'said'],
      [first + CUE_CORRECTION_GAP_MS, 'said'],
      [marked, 'mark'],
      [again * 1_000 + CUE_PAST_FRONT_DWELL_MS, 'said'],
      [again * 1_000 + CUE_PAST_FRONT_DWELL_MS + CUE_CORRECTION_GAP_MS, 'said'],
    ]);
  });

  it('broken again sooner than the quiet time: still the same run, a mark', () => {
    const soon = marked / 1_000 + CUE_RUN_QUIET_MS / 1_000 - 10;
    expect(
      pastFront([
        [100, 150],
        [soon, soon + 10],
      ]),
    ).toEqual([
      [first, 'said'],
      [first + CUE_CORRECTION_GAP_MS, 'said'],
      [marked, 'mark'],
      [soon * 1_000 + CUE_PAST_FRONT_DWELL_MS, 'mark'],
    ]);
  });

  it('a band that stays broken is marked each time the limit opens, and its run never ends', () => {
    const marks = pastFront([[100, 400]]).filter(([, how]) => how === 'mark');
    expect(pastFront([[100, 400]]).filter(([, how]) => how === 'said')).toHaveLength(2);
    expect(marks.map(([at]) => at)).toEqual(
      Array.from({ length: marks.length }, (_, at) => marked + at * CUE_CORRECTION_GAP_MS),
    );
    expect(marks.length).toBeGreaterThan(CUE_RUN_QUIET_MS / CUE_CORRECTION_GAP_MS);
  });
});

describe('past-front is past the wheel band: a rider who sits in is passed over, not told (#3446)', () => {
  /**
   * A ride sitting in from the start, the rider `ahead` metres of open road
   * past the front whenever they are its next wheel: their back wheel that far
   * ahead of its front wheel.
   */
  function sitIn(ahead: number, level?: CueLevel): readonly Said[] {
    const windows = ride({ rider: { sittingInFromMs: 0 }, seconds: 300 });
    // The rotation gives the front to the bot on the rider's wheel, who comes through from behind.
    const passedOver = windows.filter(
      (window) =>
        window.step.roles['you'] === 'sitting-in' && window.step.state.order.indexOf('you') === 1,
    );
    expect(passedOver.length).toBeGreaterThan(CUE_PAST_FRONT_DWELL_MS / ROTATION_WINDOW_MS);
    const view = (window: LineWindow): RotationView =>
      passedOver.includes(window)
        ? moveRider(window.view, {
            distanceM:
              (window.view.members[window.step.state.order[0] as string] as MemberView).distanceM +
              GROUP_BIKE_LENGTH_METRES +
              ahead,
          })
        : window.view;
    return cuesOver(windows, level === undefined ? { view } : { view, coaching: { level } }).said;
  }

  const pastFronts = (said: readonly Said[]): number =>
    said.filter((each) => each.cue?.kind === 'past-front' || each.mark === 'past-front').length;

  it('ahead of the bot coming through by its wheel gap, every second wheel: no past-front, said or marked', () => {
    expect(pastFronts(sitIn(0.65))).toBe(0);
    expect(pastFronts(sitIn(CUE_PAST_FRONT_METRES))).toBe(0);
  });

  it('further ahead than the wheel band: past-front, as before', () => {
    expect(pastFronts(sitIn(CUE_PAST_FRONT_METRES + 0.5))).toBeGreaterThan(0);
  });

  it('remind widens that band by its scale, as it does the gap: between the two bands, learn corrects and remind does not', () => {
    const between = (CUE_PAST_FRONT_METRES + CUE_PAST_FRONT_METRES * CUE_REMIND_BAND_SCALE) / 2;
    expect(pastFronts(sitIn(between, 'learn'))).toBeGreaterThan(0);
    expect(pastFronts(sitIn(between, 'remind'))).toBe(0);
    expect(
      pastFronts(sitIn(CUE_PAST_FRONT_METRES * CUE_REMIND_BAND_SCALE + 0.5, 'remind')),
    ).toBeGreaterThan(0);
  });
});

describe('a rider no-drop names off the front (#3301)', () => {
  it('is told past-front after its dwell: `off-the-front` is the same fact, and no wheel role is left to read it by', () => {
    const windows = ride({ rider: CLEAN, seconds: 200 });
    // From 130 s `stepGroupRide` names the rider off the front, in place of their seat's role.
    const step = (window: LineWindow): RotationStep =>
      window.step.roles['you'] === 'in-line' && window.atMs >= 130_000 && window.atMs < 170_000
        ? { ...window.step, roles: { ...window.step.roles, you: 'off-the-front' } }
        : window.step;
    const { said } = cuesOver(windows, { step });
    const corrections = said.filter((each) => each.cue?.family === 'correction');
    expect(corrections.map((each) => [each.atMs, each.cue?.kind])).toEqual([
      [130_000 + CUE_PAST_FRONT_DWELL_MS, 'past-front'],
      [130_000 + CUE_PAST_FRONT_DWELL_MS + CUE_CORRECTION_GAP_MS, 'past-front'],
    ]);
  });
});

describe('a rider aside after their pull, up the road of every bot of the line (#3442)', () => {
  /**
   * The clean ride to the window the rider is first aside, then 40 s more of
   * that window: still aside and `drifting-back`, `lead` metres of open road
   * up the road of the bot `ahead` names (the furthest, unless a test moves one past them).
   */
  function asideFor(lead: number, bots: (furthest: number) => Record<string, number> = () => ({})) {
    const windows = ride({ rider: CLEAN, seconds: 200 });
    const first = windows.findIndex((window) => window.step.state.aside === 'you');
    const pressed = windows[first] as LineWindow;
    expect(pressed.step.roles['you']).toBe('drifting-back');
    const fromMs = pressed.step.state.pull?.fromMs as number;
    const order = pressed.step.state.order;
    const furthest = Math.max(
      ...order.map((id) => (pressed.view.members[id] as MemberView).distanceM),
    );
    const members = { ...pressed.view.members };
    for (const [id, distanceM] of Object.entries(bots(furthest))) {
      members[id] = { ...(members[id] as MemberView), distanceM };
    }
    members['you'] = {
      ...(members['you'] as MemberView),
      distanceM: furthest + GROUP_BIKE_LENGTH_METRES + lead,
    };
    const held = Array.from({ length: 40 }, (_, at): LineWindow => {
      const atMs = pressed.atMs + at * ROTATION_WINDOW_MS;
      return { ...pressed, atMs, view: { ...pressed.view, atMs, members } };
    });
    const { said } = cuesOver([...windows.slice(0, first), ...held]);
    const told = said
      .filter((each) => each.atMs >= pressed.atMs)
      .filter((each) => each.cue?.kind === 'past-front' || each.mark === 'past-front')
      .map((each) => each.atMs);
    return { told, fromMs, said: said.filter((each) => each.atMs >= pressed.atMs) };
  }

  it('is told past-front, once the change’s grace and the dwell have run, with no other role', () => {
    expect(ROTATION_RIDER_GRACE_MS).toBe(10_000);
    const { told, fromMs, said } = asideFor(CUE_PAST_FRONT_METRES + 0.5);
    expect(told.length).toBeGreaterThan(0);
    expect((told[0] as number) - fromMs).toBeGreaterThanOrEqual(
      ROTATION_RIDER_GRACE_MS + CUE_PAST_FRONT_DWELL_MS,
    );
    // `ease` still runs beside it: the rider is drifting back, as the role says.
    expect(kinds(said)).toContain('ease');
  });

  it('is not told inside the wheel band of the line, where it is about to come past', () => {
    expect(asideFor(CUE_PAST_FRONT_METRES).told).toEqual([]);
  });

  it('is not told with any bot of the line up the road of them', () => {
    // The line's last bot has ridden up past the rider: they are ahead of the front, not of every bot.
    const { told } = asideFor(CUE_PAST_FRONT_METRES + 0.5, (furthest) => {
      const windows = ride({ rider: CLEAN, seconds: 200 });
      const pressed = windows.find((window) => window.step.state.aside === 'you') as LineWindow;
      return {
        [pressed.step.state.order.at(-1) as string]:
          furthest + GROUP_BIKE_LENGTH_METRES + CUE_PAST_FRONT_METRES + 1,
      };
    });
    expect(told).toEqual([]);
  });
});

describe('at most one correction every 20 s; events are never held', () => {
  it('two different corrections due 5 s apart: only the first inside the limit', () => {
    const windows = ride({ rider: CLEAN, seconds: 200 });
    // A gap from 130 s (close-gap due at 134 s), then past the front from 136 s (due at 139 s).
    const view = (window: LineWindow): RotationView => {
      if (window.step.roles['you'] !== 'in-line') return window.view;
      if (window.atMs >= 130_000 && window.atMs < 136_000) {
        return moveRider(window.view, {
          distanceM: aheadOfRider(window) - GROUP_BIKE_LENGTH_METRES - 2.5,
        });
      }
      if (window.atMs >= 136_000 && window.atMs < 170_000) {
        const front = window.view.members[window.step.state.order[0] as string] as MemberView;
        return moveRider(window.view, {
          distanceM: front.distanceM + GROUP_BIKE_LENGTH_METRES + CUE_PAST_FRONT_METRES + 0.5,
        });
      }
      return window.view;
    };
    const { said } = cuesOver(windows, { view });
    const corrections = said.filter((each) => each.cue?.family === 'correction');
    expect(corrections.map((each) => [each.atMs, each.cue?.kind])).toEqual([
      [134_000, 'close-gap'],
      [134_000 + CUE_CORRECTION_GAP_MS, 'past-front'],
    ]);
  });

  it('pull-off and last-wheel due inside the limit are still said, at once', () => {
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3')];
    const windows = rideLine({ line, seed: 1, seconds: 80, rider: CLEAN }).windows;
    // Surging from 15 s: the correction at 20 s shuts the limit until 40 s.
    const view = (window: LineWindow): RotationView =>
      window.atMs >= 15_000 && window.step.roles['you'] === 'on-front'
        ? moveRider(window.view, { speedMps: SCRIPT_GROUP_SPEED_MPS + 1 })
        : window.view;
    const { said } = cuesOver(windows, { view });
    const at = (kind: CueKind) => said.find((each) => each.cue?.kind === kind)?.atMs;
    expect(at('surging')).toBe(20_000);
    expect(at('pull-off')).toBe(ROTATION_RIDER_PULL_MS);
    const pullOff = windows.find((window) => window.step.requests.length > 0)?.atMs;
    expect(at('pull-off')).toBe(pullOff);
    const lastWheel = at('last-wheel') as number;
    expect(lastWheel).toBeLessThan(20_000 + CUE_CORRECTION_GAP_MS);
    expect(at('ease')).toBeLessThan(lastWheel);
  });
});

/** The rider's role made `role` from `fromMs` until `toMs`, as `stepGroupRide` names a standing (#3420). */
function roleFrom(
  role: RiderRole,
  fromMs: number,
  toMs: number,
): (window: LineWindow) => RotationStep {
  return (window) =>
    window.atMs >= fromMs && window.atMs < toMs
      ? { ...window.step, roles: { ...window.step.roles, you: role } }
      : window.step;
}

/** A drop warning from `fromMs`, its countdown `GROUP_DROP_WARNING_MS` long, then none. */
function warningFrom(fromMs: number): (atMs: number) => number | null {
  const endsAtMs = fromMs + GROUP_DROP_WARNING_MS;
  return (atMs) => (atMs >= fromMs && atMs < endsAtMs ? endsAtMs : null);
}

/**
 * A ride, and how to change it, that makes each kind be said with power: the
 * table the silence test runs. `widen` scales how far out of band a
 * correction is ridden, so `remind`'s wider bands are broken too (#3422);
 * `coaching-fades` is ridden with fading on, the only way it is selected.
 */
function scenario(
  kind: CueKind,
  widen = 1,
): {
  readonly windows: readonly LineWindow[];
  readonly alter: Alter;
} {
  const clean = ride({ rider: CLEAN });
  switch (kind) {
    case 'next-up':
    case 'your-pull':
    case 'pull-off':
    case 'ease':
    case 'last-wheel':
    case 'back-in-line':
    case 'line-up':
      // #3655, `line-up`: after their pull the clean rider is at the back, and the line moves up under them.
      return { windows: clean, alter: {} };
    case 'coming-through':
      // #3499: a rider on the front from the start who never presses and holds the group's speed.
      return {
        windows: rideLine({ line: [RIDER, bot('b1'), bot('b2')], seed: 1, seconds: 70 }).windows,
        alter: {},
      };
    case 'climb':
      return {
        windows: ride({
          rider: CLEAN,
          climbAheadM: (frontM) => (frontM < 600 ? 600 - frontM : null),
        }),
        alter: {},
      };
    case 'regroup':
      return {
        windows: clean,
        alter: {
          step: (window) =>
            window.atMs >= 130_000
              ? { ...window.step, state: { ...window.step.state, phase: 'waiting' } }
              : window.step,
        },
      };
    case 'close-gap':
      return {
        windows: clean,
        alter: {
          view: (window) =>
            window.step.roles['you'] === 'in-line'
              ? moveRider(window.view, {
                  distanceM: aheadOfRider(window) - GROUP_BIKE_LENGTH_METRES - 3 * widen,
                })
              : window.view,
        },
      };
    case 'surging':
      return {
        windows: clean,
        alter: {
          view: (window) =>
            window.step.roles['you'] === 'on-front'
              ? moveRider(window.view, { speedMps: SCRIPT_GROUP_SPEED_MPS + 1 })
              : window.view,
        },
      };
    case 'past-front':
      return {
        windows: clean,
        alter: {
          view: (window) =>
            window.step.roles['you'] === 'in-line'
              ? moveRider(window.view, {
                  distanceM:
                    (window.view.members[window.step.state.order[0] as string] as MemberView)
                      .distanceM +
                    GROUP_BIKE_LENGTH_METRES +
                    2,
                })
              : window.view,
        },
      };
    case 'hold-place': {
      // #3622: the first window with a bot aside and the rider on a wheel, held for six windows
      // with that bot drawn level with the wheel ahead of the rider: beside it, and not past it.
      const at = clean.findIndex(
        (window) =>
          window.step.state.aside !== null &&
          window.step.state.aside !== 'you' &&
          window.step.roles['you'] === 'in-line',
      );
      const beside = clean[at] as LineWindow;
      const aside = beside.step.state.aside as string;
      const held = Array.from({ length: 6 }, (_, n): LineWindow => {
        const atMs = beside.atMs + n * ROTATION_WINDOW_MS;
        const members = {
          ...beside.view.members,
          [aside]: {
            ...(beside.view.members[aside] as MemberView),
            distanceM: aheadOfRider(beside),
          },
        };
        return { ...beside, atMs, view: { ...beside.view, atMs, members } };
      });
      return { windows: [...clean.slice(0, at), ...held], alter: {} };
    }
    case 'move-up':
      // #3622: on their wheel, with the member the line has behind them up the road of them.
      return {
        windows: clean,
        alter: {
          view: (window) => {
            const { order } = window.step.state;
            const behind = order[order.indexOf('you') + 1];
            if (window.step.roles['you'] !== 'in-line' || behind === undefined) return window.view;
            const you = window.view.members['you'] as MemberView;
            return {
              ...window.view,
              members: {
                ...window.view.members,
                [behind]: {
                  ...(window.view.members[behind] as MemberView),
                  distanceM: you.distanceM + 0.2,
                },
              },
            };
          },
        },
      };
    case 'drop-back':
      // #3622: past the wheel band up the road of the wheel ahead of their seat, and not
      // that far past the front.
      return {
        windows: clean,
        alter: {
          view: (window) =>
            window.step.roles['you'] === 'in-line'
              ? moveRider(window.view, {
                  distanceM:
                    aheadOfRider(window) +
                    GROUP_BIKE_LENGTH_METRES +
                    (CUE_PAST_FRONT_METRES + 0.1) * widen,
                })
              : window.view,
        },
      };
    case 'eased-too-much': {
      // The latching window, held for five windows with the rider 6 m off the last wheel.
      const at = clean.findIndex((window) => window.step.roles['you'] === 'latching');
      const latching = clean[at] as LineWindow;
      const order = latching.step.state.order;
      const lastM = (latching.view.members[order[order.length - 1] as string] as MemberView)
        .distanceM;
      const held = Array.from({ length: 5 }, (_, n): LineWindow => {
        const atMs = latching.atMs + n * ROTATION_WINDOW_MS;
        return {
          ...latching,
          atMs,
          view: {
            ...moveRider(latching.view, {
              distanceM: lastM - GROUP_BIKE_LENGTH_METRES - 6 * widen,
            }),
            atMs,
          },
        };
      });
      return { windows: [...clean.slice(0, at), ...held], alter: {} };
    }
    case 'shorter-pull':
      return { windows: clean, alter: { threshold: 180, power: () => 200 } };
    case 'drop-warning':
      return {
        windows: clean,
        alter: { step: roleFrom('off-the-back', 130_000, 140_000), warning: warningFrom(130_000) },
      };
    case 'dropped':
      return { windows: clean, alter: { step: roleFrom('dropped', 130_000, 160_000) } };
    case 'coaching-fades':
      return { windows: ride({ rider: CLEAN, seconds: 600 }), alter: { coaching: FADING } };
    default:
      throw new Error('a kind with no scenario');
  }
}

describe('#3501: a queued event whose moment has passed is dropped, not said late', () => {
  /** The clean ride's cues to `at`, then a window with `pending` queued and the role there. */
  const queuedAt = (role: RiderRole, pending: CueEventKind) => {
    const windows = ride({ rider: CLEAN, seconds: 300 });
    const at = windows.findIndex((window, index) => index > 5 && window.step.roles['you'] === role);
    const before = cuesOver(windows.slice(0, at)).state;
    const window = windows[at] as LineWindow;
    return stepCues(
      { ...before, pending: [{ kind: pending, atMs: window.atMs - ROTATION_WINDOW_MS }] },
      { rotation: window.step, line: window.view, powerWatts: 200, thresholdWatts: null },
    );
  };

  it('next-up queued, and the rider already on the front: dropped, and nothing said of it', () => {
    const step = queuedAt('on-front', 'next-up');
    expect(step.cue?.kind).not.toBe('next-up');
    expect(step.state.pending.map((each) => each.kind)).not.toContain('next-up');
  });

  it('ease queued, and the rider already back on a wheel: dropped', () => {
    const step = queuedAt('in-line', 'ease');
    expect(step.cue?.kind).not.toBe('ease');
    expect(step.state.pending.map((each) => each.kind)).not.toContain('ease');
  });

  /**
   * One window with `pending` queued and the rider already `role` in `phase` the window
   * before, so nothing is detected afresh and what is said can only be the queued event.
   */
  const queuedIn = (role: RiderRole, phase: LinePhase, pending: CueEventKind) => {
    const windows = ride({ rider: CLEAN, seconds: 300 });
    const window = windows[100] as LineWindow;
    const before = cuesOver(windows.slice(0, 100)).state;
    return stepCues(
      {
        ...before,
        role,
        phase,
        lastWheelSaid: true,
        pending: [{ kind: pending, atMs: window.atMs - ROTATION_WINDOW_MS }],
      },
      {
        rotation: {
          ...window.step,
          roles: { ...window.step.roles, you: role },
          state: { ...window.step.state, phase },
        },
        line: window.view,
        powerWatts: 200,
        thresholdWatts: null,
      },
    );
  };

  it('one still true is said a window late, as before', () => {
    expect(queuedIn('on-front', 'steady', 'your-pull').cue?.kind).toBe('your-pull');
    expect(queuedAt('in-line', 'climb').cue?.kind).toBe('climb');
    expect(queuedAt('in-line', 'drop-warning').cue?.kind).toBe('drop-warning');
  });

  it.each<[CueEventKind, RiderRole, LinePhase, RiderRole, LinePhase]>([
    ['your-pull', 'on-front', 'steady', 'in-line', 'steady'],
    ['pull-off', 'on-front', 'steady', 'in-line', 'steady'],
    ['back-in-line', 'second-wheel', 'steady', 'drifting-back', 'steady'],
    ['regroup', 'in-line', 'regrouping', 'in-line', 'steady'],
    ['last-wheel', 'drifting-back', 'steady', 'in-line', 'steady'],
    ['dropped', 'dropped', 'steady', 'in-line', 'steady'],
    ['next-up', 'second-wheel', 'steady', 'on-front', 'steady'],
    ['ease', 'drifting-back', 'steady', 'in-line', 'steady'],
    ['coming-through', 'second-wheel', 'steady', 'in-line', 'steady'],
    // #3655: a rider who is next by the window it would be said in is told so by `next-up`.
    ['line-up', 'in-line', 'steady', 'second-wheel', 'steady'],
  ])('%s: said while it is still so, dropped once it is not', (kind, role, phase, gone, held) => {
    expect(queuedIn(role, phase, kind).cue?.kind).toBe(kind);
    const dropped = queuedIn(gone, held, kind);
    expect(dropped.cue?.kind).not.toBe(kind);
    expect(dropped.state.pending.map((each) => each.kind)).not.toContain(kind);
  });

  it('last-wheel queued, and the rider latching on behind it: still said', () => {
    expect(queuedAt('latching', 'last-wheel').cue?.kind).toBe('last-wheel');
  });
});

describe('#3499: the next rider coming through', () => {
  it('is said in the window the rotation hands the front over, and is not a pull-off ask', () => {
    const windows = rideLine({ line: [RIDER, bot('b1'), bot('b2')], seed: 1, seconds: 70 }).windows;
    const { said } = cuesOver(windows);
    const at = ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS;
    expect(
      said.filter((each) => each.cue !== null).map((each) => [each.atMs, each.cue?.kind]),
    ).toEqual([
      [0, 'your-pull'],
      [ROTATION_RIDER_PULL_MS, 'pull-off'],
      [ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS, 'pull-off'],
      [at, 'coming-through'],
    ]);
    expect(CUE_ASK['coming-through']).toBe('position');
  });
});

describe('#3500: ease, again while the rider is still drifting back', () => {
  /** The ride's first drifting-back window, held for `count` windows: a rider aside who has not eased. */
  const heldAside = (count: number): readonly LineWindow[] => {
    const clean = ride({ rider: CLEAN, seconds: 120 });
    const at = clean.findIndex((window) => window.step.roles['you'] === 'drifting-back');
    const aside = clean[at] as LineWindow;
    const held = Array.from({ length: count }, (_, n): LineWindow => {
      const atMs = aside.atMs + n * ROTATION_WINDOW_MS;
      return { ...aside, atMs, view: { ...aside.view, atMs } };
    });
    return [...clean.slice(0, at), ...held];
  };

  it('is said every 15 s until the rider is back in the line, and no more often', () => {
    expect(CUE_EASE_REPEAT_MS).toBe(15_000);
    const windows = heldAside(50);
    const from = (
      windows.find((window) => window.step.roles['you'] === 'drifting-back') as LineWindow
    ).atMs;
    const { said } = cuesOver(windows);
    const eases = said.filter((each) => each.cue?.kind === 'ease').map((each) => each.atMs - from);
    expect(eases).toEqual([0, 15_000, 30_000, 45_000]);
  });

  it('a rider who drifts back as asked hears it once', () => {
    const { said } = cuesOver(ride({ rider: CLEAN, seconds: 120 }));
    expect(said.filter((each) => each.cue?.kind === 'ease')).toHaveLength(1);
  });

  it('is said only at the levels that say it: Remind and Quiet never say ease', () => {
    for (const level of ['remind', 'quiet'] as const) {
      const { said } = cuesOver(heldAside(20), { coaching: { level, fade: false } });
      expect(
        said.filter((each) => each.cue?.kind === 'ease'),
        level,
      ).toEqual([]);
    }
  });

  it('with no reading it is not said, and is said in the first window that has one', () => {
    const windows = heldAside(4);
    const from = (
      windows.find((window) => window.step.roles['you'] === 'drifting-back') as LineWindow
    ).atMs;
    const { said } = cuesOver(windows, { power: (atMs) => (atMs < from + 2_000 ? null : 200) });
    expect(
      said.filter((each) => each.cue?.kind === 'ease').map((each) => each.atMs - from),
    ).toEqual([2_000]);
  });
});

describe('#3622: where to be, when the rider’s place on the road is not their seat', () => {
  /** When each cue of `kind` was said or marked, ms. */
  const when = (said: readonly Said[], kind: CueKind): number[] =>
    said.filter((each) => each.cue?.kind === kind || each.mark === kind).map((each) => each.atMs);
  /** The first window `alter`'s view differs from the ride's own: the rider out of their seat from there. */
  const outFrom = (windows: readonly LineWindow[], alter: Alter): number =>
    (windows.find((window) => alter.view?.(window) !== window.view) as LineWindow).atMs;

  it('the grace is 3 s, and the two corrections are the place kinds', () => {
    expect(CUE_PLACE_GRACE_MS).toBe(3_000);
    expect([...CUE_PLACE_KINDS]).toEqual(['move-up', 'drop-back']);
    expect(CUE_ASK['move-up']).toBe('position');
    expect(CUE_ASK['drop-back']).toBe('ease');
    expect(CUE_ASK['hold-place']).toBe('hold');
  });

  it('in their seat, a clean rider is told none of them', () => {
    const said = kinds(cuesOver(ride({ rider: CLEAN })).said);
    expect(said).not.toContain('move-up');
    expect(said).not.toContain('drop-back');
    expect(said).not.toContain('hold-place');
  });

  it.each(['move-up', 'drop-back'] as const)(
    '%s: not inside the grace, said once it has run, and once only for that seat',
    (kind) => {
      const { windows, alter } = scenario(kind);
      const from = outFrom(windows, alter);
      const { said } = cuesOver(windows, alter);
      const first = when(said, kind)[0] as number;
      expect(first - from).toBe(CUE_PLACE_GRACE_MS);
      // Out of their seat for the rest of that seat, far past the 20 s a correction waits: said once.
      const seatOf = (window: LineWindow): number => window.step.state.order.indexOf('you');
      const at = windows.findIndex((window) => window.atMs === first);
      const seat = seatOf(windows[at] as LineWindow);
      let until = at;
      while (until + 1 < windows.length && seatOf(windows[until + 1] as LineWindow) === seat) {
        until += 1;
      }
      const inSeat = when(said, kind).filter(
        (atMs) => atMs >= first && atMs <= (windows[until] as LineWindow).atMs,
      );
      expect(inSeat).toEqual([first]);
    },
  );

  it('back in their seat inside the grace: nothing is said', () => {
    const { windows, alter } = scenario('drop-back');
    const from = outFrom(windows, alter);
    const brief: Alter = {
      view: (window) =>
        window.atMs < from + CUE_PLACE_GRACE_MS
          ? (alter.view?.(window) ?? window.view)
          : window.view,
    };
    expect(kinds(cuesOver(windows, brief).said)).not.toContain('drop-back');
  });

  it('drop-back: a rider who only overlaps the wheel ahead keeps their seat, as past-front has it (#3446)', () => {
    // Half a metre up the road of the wheel ahead, for the rest of that seat: inside the band.
    const windows = ride({ rider: CLEAN });
    const overlapping: Alter = {
      view: (window) =>
        window.step.roles['you'] === 'in-line'
          ? moveRider(window.view, {
              distanceM:
                aheadOfRider(window) + GROUP_BIKE_LENGTH_METRES + CUE_PAST_FRONT_METRES / 2,
            })
          : window.view,
    };
    const said = cuesOver(windows, overlapping).said;
    expect(when(said, 'drop-back')).toEqual([]);
    expect(when(said, 'past-front')).toEqual([]);
  });

  it('ahead of the whole line is past-front’s to say, never drop-back', () => {
    const { windows, alter } = scenario('past-front');
    const said = cuesOver(windows, alter).said;
    expect(kinds(said)).toContain('past-front');
    expect(when(said, 'drop-back')).toEqual([]);
  });

  it('off their own wheel is close-gap’s to say, never move-up, whoever is up the road of them', () => {
    // The close-gap ride moves only the rider back: the members behind their seat are then up
    // the road of them, which a rider who has lost the wheel does not need to be told of.
    const { windows, alter } = scenario('close-gap');
    const said = cuesOver(windows, alter).said;
    expect(kinds(said)).toContain('close-gap');
    expect(when(said, 'move-up')).toEqual([]);
  });

  it('on the front, a rider with the line coming past them is never told to move up', () => {
    // On their pull with the bot on their wheel up the road of them: they are fading, or
    // have been asked to pull off, and the rotation brings them round.
    const windows = ride({ rider: CLEAN });
    const alter: Alter = {
      view: (window) => {
        const { order } = window.step.state;
        const behind = order[1];
        if (window.step.roles['you'] !== 'on-front' || behind === undefined) return window.view;
        const you = window.view.members['you'] as MemberView;
        return {
          ...window.view,
          members: {
            ...window.view.members,
            [behind]: {
              ...(window.view.members[behind] as MemberView),
              distanceM: you.distanceM + 0.5,
            },
          },
        };
      },
    };
    const onFront = windows.filter((window) => window.step.roles['you'] === 'on-front');
    expect(onFront.length).toBeGreaterThan(CUE_PLACE_GRACE_MS / ROTATION_WINDOW_MS + 2);
    expect(when(cuesOver(windows, alter).said, 'move-up')).toEqual([]);
  });

  it('hold-place: a bot that has pulled off, beside the wheel ahead for the grace, once a pull-off', () => {
    const { windows, alter } = scenario('hold-place');
    const { said } = cuesOver(windows, alter);
    const held = windows.slice(-6);
    const from = (held[0] as LineWindow).atMs;
    expect(when(said, 'hold-place')).toEqual([from + CUE_PLACE_GRACE_MS]);
    // An event: it is no correction, and spoils no rotation.
    expect(said.find((each) => each.cue?.kind === 'hold-place')?.cue?.family).toBe('event');
  });

  it('hold-place: a bot that drifts back past the rider inside the grace says nothing', () => {
    const { windows } = scenario('hold-place');
    // The same ride with only two of the held windows: beside for 2 s.
    const brief = windows.slice(0, windows.length - 4);
    expect(kinds(cuesOver(brief).said)).not.toContain('hold-place');
  });

  it('hold-place: not for a bot that has pulled off and is already up the road of the wheel ahead', () => {
    const { windows } = scenario('hold-place');
    const far = windows.map((window, index): LineWindow => {
      if (index < windows.length - 6) return window;
      const aside = window.step.state.aside as string;
      const members = {
        ...window.view.members,
        [aside]: {
          ...(window.view.members[aside] as MemberView),
          distanceM: aheadOfRider(window) + 1,
        },
      };
      return { ...window, view: { ...window.view, members } };
    });
    expect(kinds(cuesOver(far).said)).not.toContain('hold-place');
  });

  it('hold-place: on the front, only for a bot whose wheels overlap the rider’s, a bike length up the road at most (#3633)', () => {
    // The first window with the rider on the front and a bot aside, held six windows
    // with that bot `aheadM` up the road of the rider's front wheel.
    const clean = ride({ rider: CLEAN });
    const at = clean.findIndex(
      (window) =>
        window.step.state.aside !== null &&
        window.step.state.aside !== 'you' &&
        window.step.roles['you'] === 'on-front',
    );
    expect(at).toBeGreaterThan(0);
    const front = clean[at] as LineWindow;
    const aside = front.step.state.aside as string;
    const heldAt = (aheadM: number): readonly LineWindow[] => [
      ...clean.slice(0, at),
      ...Array.from({ length: 6 }, (_, n): LineWindow => {
        const atMs = front.atMs + n * ROTATION_WINDOW_MS;
        const you = front.view.members['you'] as MemberView;
        const members = {
          ...front.view.members,
          [aside]: {
            ...(front.view.members[aside] as MemberView),
            distanceM: you.distanceM + aheadM,
          },
        };
        return { ...front, atMs, view: { ...front.view, atMs, members } };
      }),
    ];
    // Overlapping their wheel for the grace: said.
    expect(when(cuesOver(heldAt(1)).said, 'hold-place')).toEqual([front.atMs + CUE_PLACE_GRACE_MS]);
    expect(kinds(cuesOver(heldAt(GROUP_BIKE_LENGTH_METRES)).said)).toContain('hold-place');
    // Still ahead of their wheel, the rider not yet beside it: nothing.
    expect(kinds(cuesOver(heldAt(GROUP_BIKE_LENGTH_METRES + 0.1)).said)).not.toContain(
      'hold-place',
    );
    expect(kinds(cuesOver(heldAt(GROUP_LINE_SPACING_METRES)).said)).not.toContain('hold-place');
  });
});

describe('with no power reading, no cue at all', () => {
  it.each(CUE_KINDS)('%s: said with power, silent without it', (kind) => {
    const { windows, alter } = scenario(kind);
    expect(kinds(cuesOver(windows, alter).said)).toContain(kind);
    const silent = cuesOver(windows, { ...alter, power: () => null }).said;
    expect(silent.every((each) => each.cue === null && each.mark === null)).toBe(true);
  });

  it('an event that happened while the reading was gone is not said when it returns', () => {
    const windows = ride({ rider: CLEAN });
    const yourPull = cuesOver(windows).said.find((each) => each.cue?.kind === 'your-pull')
      ?.atMs as number;
    const { said } = cuesOver(windows, { power: (atMs) => (atMs === yourPull ? null : 200) });
    const after = said.filter((each) => each.atMs >= yourPull && each.atMs < yourPull + 10_000);
    expect(kinds(after)).not.toContain('your-pull');
    // The reading back, the rest of the pull is cued as before.
    expect(kinds(said)).toContain('pull-off');
  });

  it('a one-window dropout where last-wheel is detected does not lose it: said once, a window later (6 members)', () => {
    const windows = ride({ rider: CLEAN });
    const lastWheel = cuesOver(windows).said.find((each) => each.cue?.kind === 'last-wheel')
      ?.atMs as number;
    const { said } = cuesOver(windows, { power: (atMs) => (atMs === lastWheel ? null : 200) });
    const spoken = said.filter(
      (each) => each.cue?.kind === 'last-wheel' && each.atMs < lastWheel + 30_000,
    );
    expect(spoken).toHaveLength(1);
    expect(spoken[0]?.atMs).toBeGreaterThan(lastWheel);
    expect(spoken[0]?.atMs).toBeLessThanOrEqual(lastWheel + 3 * ROTATION_WINDOW_MS);
  });
});

describe('shorter-pull: after the pull, from the rider’s own threshold, never guessed', () => {
  it('a pull over 105 % of the threshold: said once the rider is back on a wheel', () => {
    const windows = ride({ rider: CLEAN });
    const { said } = cuesOver(windows, { threshold: 180, power: () => 200 });
    const at = said.find((each) => each.cue?.kind === 'shorter-pull')?.atMs as number;
    const back = said.find((each) => each.cue?.kind === 'back-in-line')?.atMs as number;
    expect(at).toBeGreaterThan(back);
    // Once after each of the rider's pulls, and never during one.
    const pulls = kinds(said).filter((kind) => kind === 'your-pull').length;
    expect(kinds(said).filter((kind) => kind === 'shorter-pull').length).toBe(pulls);
    const onFront = new Set(
      windows
        .filter((window) => window.step.roles['you'] === 'on-front')
        .map((window) => window.atMs),
    );
    expect(said.some((each) => each.cue?.kind === 'shorter-pull' && onFront.has(each.atMs))).toBe(
      false,
    );
  });

  it('a pull at the threshold, or a rider who set none: never', () => {
    const windows = ride({ rider: CLEAN });
    expect(kinds(cuesOver(windows, { threshold: 200, power: () => 200 }).said)).not.toContain(
      'shorter-pull',
    );
    expect(kinds(cuesOver(windows, { threshold: null, power: () => 400 }).said)).not.toContain(
      'shorter-pull',
    );
  });

  it('the mean is of each pull’s own windows: an easy pull, then a hard one', () => {
    // The rider's pulls: from 58 s and from 238 s. Easy before 200 s, hard after.
    const windows = ride({ rider: CLEAN });
    const { said } = cuesOver(windows, {
      threshold: 180,
      power: (atMs) => (atMs < 200_000 ? 100 : 200),
    });
    const shorter = said.filter((each) => each.cue?.kind === 'shorter-pull');
    expect(shorter.length).toBe(1);
    expect(shorter[0]?.atMs).toBeGreaterThan(238_000);
  });
});

describe('nothing during a hard effort beyond the cue that started it', () => {
  // The line is on a climb from 300 m before it for the whole ride after 100 m.
  const climbAheadM = (frontM: number): number | null => (frontM < 100 ? 400 - frontM : 0);

  it('a gap on the climb is not corrected', () => {
    const windows = ride({ rider: CLEAN, climbAheadM, seconds: 200 });
    const view = (window: LineWindow): RotationView =>
      window.atMs >= 30_000 && window.step.roles['you'] === 'in-line'
        ? moveRider(window.view, { distanceM: aheadOfRider(window) - GROUP_BIKE_LENGTH_METRES - 3 })
        : window.view;
    const { said } = cuesOver(windows, { view });
    expect(kinds(said)).toContain('climb');
    expect(said.filter((each) => each.cue?.family === 'correction' || each.mark !== null)).toEqual(
      [],
    );
  });

  it('a press on the climb: last-wheel is said, the other events are not', () => {
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3')];
    const windows = rideLine({
      line,
      seed: 1,
      seconds: 60,
      climbAheadM,
      rider: { signalAfterMs: 20_000 },
    }).windows;
    const { said } = cuesOver(windows);
    expect(kinds(said)).toEqual(['your-pull', 'climb', 'last-wheel']);
  });

  /**
   * #3445, the owner's ruling of 2026-11-30: a rider dropped on a climb is
   * told the group is waiting. The line goes to `waiting` on the climb with
   * the rider off the back, then on to `regrouping`, still on it.
   */
  const holdOnTheClimb = (window: LineWindow): RotationStep => {
    const phase: LinePhase | null =
      window.atMs >= 130_000 && window.atMs < 150_000
        ? 'waiting'
        : window.atMs >= 150_000 && window.atMs < 170_000
          ? 'regrouping'
          : null;
    return phase === null
      ? window.step
      : {
          ...window.step,
          roles:
            phase === 'waiting' ? { ...window.step.roles, you: 'off-the-back' } : window.step.roles,
          state: { ...window.step.state, phase },
        };
  };

  it('a wait that begins on the climb: regroup is said, in its first window, and once', () => {
    const windows = ride({ rider: CLEAN, climbAheadM, seconds: 200 });
    const { said, states } = cuesOver(windows, { step: holdOnTheClimb });
    // The wait begins on the climb, a hard effort, and the climb's cue was said before it.
    const begins = windows.findIndex((window) => window.atMs === 130_000);
    expect(states[begins - 1]?.climbing).toBe(true);
    expect(kinds(said.slice(0, begins))).toContain('climb');
    const regroups = said.filter((each) => each.cue?.kind === 'regroup');
    expect(regroups.map((each) => each.atMs)).toEqual([130_000]);
    // Raised, so a replay says the cues it was ridden with.
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(26);
  });

  it('a regroup is said on the climb at every level: it is time-critical', () => {
    expect(CUE_TIME_CRITICAL).toEqual(['pull-off', 'last-wheel', 'regroup']);
    const windows = ride({ rider: CLEAN, climbAheadM, seconds: 200 });
    for (const level of CUE_LEVELS) {
      const { said } = cuesOver(windows, {
        step: holdOnTheClimb,
        coaching: { level, fade: false },
      });
      expect(kinds(said).filter((kind) => kind === 'regroup')).toEqual(['regroup']);
    }
  });

  it('every other event a climb holds back is dropped in that window, not kept for the crest', () => {
    const windows = ride({ rider: CLEAN, climbAheadM, seconds: 200 });
    const onTheClimb = windows.findIndex(
      (window, index) => index > 5 && window.view.climbAheadM === 0,
    );
    // `ease` queued while the climb is a hard effort, and still so: the rider is still
    // drifting back (so #3501 would say it late), and nothing is detected afresh.
    const before = cuesOver(windows.slice(0, onTheClimb + 1)).state;
    const window = windows[onTheClimb + 1] as LineWindow;
    const step = stepCues(
      {
        ...before,
        role: 'drifting-back',
        lastWheelSaid: true,
        easeAtMs: window.atMs - ROTATION_WINDOW_MS,
        pending: [{ kind: 'ease', atMs: window.atMs - ROTATION_WINDOW_MS }],
      },
      {
        rotation: { ...window.step, roles: { ...window.step.roles, you: 'drifting-back' } },
        line: window.view,
        powerWatts: 200,
        thresholdWatts: null,
      },
    );
    expect(step.state.climbing).toBe(true);
    expect(step.cue).toBeNull();
    expect(step.state.pending).toEqual([]);
  });
});

describe('no cue urges more effort, and none carries a power', () => {
  it('every kind asks to hold, ease, move smoothly or nothing', () => {
    expect([...CUE_ASKS]).toEqual(['hold', 'ease', 'position', 'inform']);
    for (const kind of CUE_KINDS) expect(CUE_ASKS).toContain(CUE_ASK[kind]);
    for (const word of [...CUE_KINDS, ...CUE_ASKS]) {
      expect(word).not.toMatch(/push|harder|faster|more|attack|chase|sprint|effort|power|watt/);
    }
    expect(CUE_KINDS).toEqual([...CUE_EVENT_KINDS, ...CUE_CORRECTION_KINDS]);
  });

  it('a cue is a kind and a family, and its type names no power and no target', () => {
    const declared = /export type Cue =([\s\S]*?);\n/.exec(cuesSource)?.[1] ?? '';
    expect(declared).toContain('kind');
    expect(declared).not.toMatch(/watt|power|target|speed|metres|number/i);
    for (const kind of CUE_KINDS) {
      const { windows, alter } = scenario(kind);
      for (const each of cuesOver(windows, alter).said) {
        if (each.cue !== null) expect(Object.keys(each.cue).sort()).toEqual(['family', 'kind']);
      }
    }
  });
});

describe('the clean rider is not nagged: cues a minute under the stated ceiling', () => {
  it('a 30 min fixture ride with climbs', () => {
    // A climb every 4 km.
    const climbAheadM = (frontM: number): number | null => {
      const into = frontM % 4_000;
      return into < 3_000 ? 3_000 - into : into < 3_400 ? 0 : 4_000 - into + 3_000;
    };
    const windows = rideLine({
      line: SIX,
      seed: 7,
      seconds: 1_800,
      rider: CLEAN,
      climbAheadM,
    }).windows;
    const { said } = cuesOver(windows);
    const perMinute = kinds(said).length / 30;
    expect(perMinute).toBeGreaterThan(0.5);
    expect(perMinute).toBeLessThanOrEqual(CUE_CEILING_PER_MINUTE);
    expect(said.filter((each) => each.cue?.family === 'correction')).toEqual([]);
  });
});

/**
 * The ceiling at the smallest groups (#3655, the review of PR 3673). `line-up` is said from five
 * bots up, so five is the smallest group it can add to; four is the smallest that holds the
 * ceiling on every road here.
 *
 * ⚠️ **Three bots do not hold it, and did not before #3655**: with the rider on the last wheel,
 * as the game sets a line up, a clean rider hears 2.50 a minute on the ceiling test's road and
 * 2.80 on a flat one, with no `line-up` at all, because their turn comes round every two
 * minutes and each turn is six events. #3655 says as many `next-up`s as before and adds none
 * there. That is issue 3702's, not a case here: a case at three bots would be red on the base.
 */
describe('the smallest groups are under the ceiling too — #3655, the review of PR 3673', () => {
  const climbAheadM = (frontM: number): number | null => {
    const into = frontM % 4_000;
    return into < 3_000 ? 3_000 - into : into < 3_400 ? 0 : 4_000 - into + 3_000;
  };
  const cases = [4, 5].flatMap((bots) =>
    (['last', 'third'] as const).flatMap((seat) =>
      (['climbs', 'flat'] as const).map((road) => [bots, seat, road] as const),
    ),
  );
  it.each(cases)(
    '%i bots, the rider %s in the line, %s: at most 2.5 a minute',
    (bots, seat, road) => {
      const others = Array.from({ length: bots }, (_, index) => bot(`b${String(index + 1)}`));
      const line =
        seat === 'last' ? [...others, RIDER] : [...others.slice(0, 2), RIDER, ...others.slice(2)];
      const windows = rideLine({
        line,
        seed: 7,
        seconds: 1_800,
        rider: CLEAN,
        ...(road === 'climbs' ? { climbAheadM } : {}),
      }).windows;
      const spoken = kinds(cuesOver(windows).said);
      // `line-up` is in the count from five bots, and not said under that.
      expect(spoken.includes('line-up')).toBe(line.length >= CUE_LINE_UP_LINE_LEAST);
      const perMinute = spoken.length / 30;
      expect(perMinute).toBeGreaterThan(0.5);
      expect(perMinute).toBeLessThanOrEqual(CUE_CEILING_PER_MINUTE);
    },
  );
});

describe('deterministic, once per window, and only for a line with a rider', () => {
  it('the same inputs give the same cues', () => {
    const windows = ride({ rider: CLEAN });
    expect(cuesOver(windows)).toEqual(cuesOver(windows));
  });

  it('inside a window it says nothing and changes nothing', () => {
    const windows = ride({ rider: CLEAN });
    const first = windows[0] as LineWindow;
    const decided = stepCues(startCues(0), {
      rotation: first.step,
      line: first.view,
      powerWatts: 200,
      thresholdWatts: null,
    });
    const inside = stepCues(decided.state, {
      rotation: { ...first.step, requests: [{ kind: 'pull-off-due' }] },
      line: { ...first.view, atMs: 500 },
      powerWatts: 200,
      thresholdWatts: null,
    });
    expect(inside.cue).toBeNull();
    expect(inside.state).toBe(decided.state);
  });

  it('a step after a skipped stretch keeps its windows a second apart', () => {
    const windows = ride({ rider: CLEAN });
    const first = windows[0] as LineWindow;
    const late = stepCues(startCues(0), {
      rotation: first.step,
      line: { ...first.view, atMs: 7_500 },
      powerWatts: 200,
      thresholdWatts: null,
    });
    expect(late.state.nextWindowAtMs).toBe(8_500);
  });

  it('a line of bots only: no cue', () => {
    const windows = rideLine({
      line: [bot('b1'), bot('b2'), bot('b3')],
      seed: 1,
      seconds: 120,
    }).windows;
    expect(cuesOver(windows).said.every((each) => each.cue === null)).toBe(true);
  });
});

describe('a view the selector refuses', () => {
  const windows = ride({ rider: CLEAN, seconds: 10 });
  const first = windows[0] as LineWindow;
  const codeOf = (run: () => unknown): string | undefined => {
    try {
      run();
    } catch (error) {
      return error instanceof GroupRideError ? error.code : 'not a GroupRideError';
    }
    return undefined;
  };
  it.each<[string, number | null, number | null]>([
    ['a power below zero', -1, null],
    ['a power that is not a number', Number.NaN, null],
    ['a threshold that is not finite', 200, Number.POSITIVE_INFINITY],
  ])('%s', (_, powerWatts, thresholdWatts) => {
    expect(
      codeOf(() =>
        stepCues(startCues(0), {
          rotation: first.step,
          line: first.view,
          powerWatts,
          thresholdWatts,
        }),
      ),
    ).toBe('view-out-of-range');
  });

  it('a role or a phase from outside the lists: refused, never defaulted', () => {
    const oddRole = {
      ...first.step,
      roles: { ...first.step.roles, you: 'abandoned' as RiderRole },
    };
    expect(
      codeOf(() =>
        stepCues(startCues(0), {
          rotation: oddRole,
          line: first.view,
          powerWatts: 200,
          thresholdWatts: null,
        }),
      ),
    ).toBe('unknown-value');
    const oddPhase = {
      ...first.step,
      state: { ...first.step.state, phase: 'abandoned' as LinePhase },
    };
    expect(
      codeOf(() =>
        stepCues(startCues(0), {
          rotation: oddPhase,
          line: first.view,
          powerWatts: 200,
          thresholdWatts: null,
        }),
      ),
    ).toBe('unknown-value');
  });

  it('a start that is not finite, and a window before the last', () => {
    expect(codeOf(() => startCues(Number.NaN))).toBe('view-out-of-range');
    const later = stepCues(startCues(0), {
      rotation: first.step,
      line: { ...first.view, atMs: 5_000 },
      powerWatts: 200,
      thresholdWatts: null,
    });
    expect(
      codeOf(() =>
        stepCues(later.state, {
          rotation: first.step,
          line: { ...first.view, atMs: 4_000 },
          powerWatts: 200,
          thresholdWatts: null,
        }),
      ),
    ).toBe('instant-out-of-order');
  });
});

/** A ride's selections as `fixtures/cues-main.ts` keeps them. */
function packed(said: readonly Said[]): MainSelection[] {
  return said.flatMap((each): MainSelection[] => {
    if (each.cue !== null) {
      return [[each.atMs, `${each.cue.family === 'event' ? 'e' : 'c'}:${each.cue.kind}`]];
    }
    return each.mark === null ? [] : [[each.atMs, `m:${each.mark}`]];
  });
}

/** The rides `fixtures/cues-main.ts` was captured over, by its names. */
function mainRide(name: string): {
  readonly windows: readonly LineWindow[];
  readonly alter: Alter;
} {
  if (name === 'clean') return scenario('next-up');
  if (name !== 'fixture-30-min') return scenario(name as CueKind);
  // The 30 min fixture ride's climbs, one every 4 km.
  const climbAheadM = (frontM: number): number | null => {
    const into = frontM % 4_000;
    return into < 3_000 ? 3_000 - into : into < 3_400 ? 0 : 4_000 - into + 3_000;
  };
  return {
    windows: rideLine({ line: SIX, seed: 7, seconds: 1_800, rider: CLEAN, climbAheadM }).windows,
    alter: {},
  };
}

/** Each window's instant at which `kind` was selected. */
function selectedAt(said: readonly Said[], kind: CueKind): number[] {
  return said.flatMap((each) => (each.cue?.kind === kind ? [each.atMs] : []));
}

describe('coaching levels: which kinds each level can select — #3422', () => {
  it('the table: learn every kind; remind the seven events and every correction; quiet the seven events', () => {
    expect([...CUE_LEVELS]).toEqual(['learn', 'remind', 'quiet']);
    expect(CUE_LEVEL_KINDS.learn).toEqual(CUE_KINDS);
    // #3420: a drop ride's two kinds are said at every level.
    expect([...CUE_REMIND_EVENT_KINDS].sort()).toEqual(
      [
        'coming-through',
        'last-wheel',
        'pull-off',
        'regroup',
        'your-pull',
        'drop-warning',
        'dropped',
      ].sort(),
    );
    expect(CUE_LEVEL_KINDS.remind).toEqual([
      'your-pull',
      'pull-off',
      'coming-through',
      'last-wheel',
      'regroup',
      'drop-warning',
      'dropped',
      ...CUE_CORRECTION_KINDS,
    ]);
    expect(CUE_LEVEL_KINDS.quiet).toEqual([
      'your-pull',
      'pull-off',
      'coming-through',
      'last-wheel',
      'regroup',
      'drop-warning',
      'dropped',
    ]);
  });

  // Every kind's ride under every level, its corrections ridden far enough out
  // of band that remind's wider bands are broken too: selected exactly where
  // the table lists it, and nothing it does not list is ever selected.
  const cells = CUE_LEVELS.flatMap((level) => CUE_KINDS.map((kind) => [level, kind] as const));
  it.each(cells)('%s × %s', (level, kind) => {
    const { windows, alter } = scenario(kind, CUE_REMIND_BAND_SCALE);
    // Fading on everywhere: only learn ever fades.
    const coaching: CueCoaching = { level, fade: true };
    const said = cuesOver(windows, { ...alter, coaching }).said;
    const spoken = new Set(kinds(said));
    expect(spoken.has(kind), `${level} selects ${kind}`).toBe(
      CUE_LEVEL_KINDS[level].includes(kind),
    );
    for (const each of spoken) expect(CUE_LEVEL_KINDS[level], `${level}: ${each}`).toContain(each);
    if (level === 'quiet') expect(said.filter((each) => each.mark !== null)).toEqual([]);
  });

  it('quiet marks nothing: a rider who surges for a minute leaves no mark for the debrief', () => {
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3')];
    const windows = rideLine({ line, seed: 1, seconds: 90 }).windows;
    const surge = (window: LineWindow): RotationView =>
      moveRider(window.view, { speedMps: SCRIPT_GROUP_SPEED_MPS + 1 });
    const loud = cuesOver(windows, { view: surge, coaching: { level: 'learn' } });
    expect(loud.state.marks.surging).toBeGreaterThan(0);
    const { said, state } = cuesOver(windows, { view: surge, coaching: { level: 'quiet' } });
    expect(said.filter((each) => each.cue?.family === 'correction' || each.mark !== null)).toEqual(
      [],
    );
    expect(Object.values(state.marks).every((count) => count === 0)).toBe(true);
  });

  it('remind widens the gap band by its scale: 2.5 m is corrected under learn and not under remind', () => {
    const windows = ride({ rider: CLEAN, seconds: 200 });
    const gap = (metres: number) => (window: LineWindow) =>
      window.atMs >= 130_000 && window.atMs < 140_000 && window.step.roles['you'] === 'in-line'
        ? moveRider(window.view, {
            distanceM: aheadOfRider(window) - GROUP_BIKE_LENGTH_METRES - metres,
          })
        : window.view;
    const corrected = (level: CueLevel, metres: number): CueKind[] =>
      cuesOver(windows, { view: gap(metres), coaching: { level } }).said.flatMap((each) =>
        each.cue?.family === 'correction' ? [each.cue.kind] : [],
      );
    const between = (CUE_GAP_METRES + CUE_GAP_METRES * CUE_REMIND_BAND_SCALE) / 2;
    expect(corrected('learn', between)).toEqual(['close-gap']);
    expect(corrected('remind', between)).toEqual([]);
    expect(corrected('remind', CUE_GAP_METRES * CUE_REMIND_BAND_SCALE + 0.5)).toEqual([
      'close-gap',
    ]);
  });

  it('a level from outside the list is refused, never defaulted', () => {
    expect(() => startCues(0, { level: 'loud' as CueLevel })).toThrow(GroupRideError);
  });
});

/**
 * The two kinds #3655 changed since `fixtures/cues-main.ts` was captured: `line-up` is new,
 * and `next-up` is said ten seconds before the rider's turn where `main` said it as they
 * reached the second wheel. Every other selection is `main`'s, window for window.
 */
const TURN_KINDS = ['e:next-up', 'e:line-up'];

/** `selections` without #3655's two kinds. */
function butTheTurn(selections: readonly MainSelection[]): MainSelection[] {
  return selections.filter(([, kind]) => !TURN_KINDS.includes(kind));
}

/**
 * The `next-up`s of `fixtures/cues-main.ts` that are no longer said, by fixture (#3655).
 * None since the fixture was re-captured for #3633, with #3655's `next-up` in it: until
 * then, the `climb` fixture's first, said on main as the rider reached the second wheel
 * before a climb's hold began, whose ten seconds before the turn fell inside that hard
 * effort, where nothing is said but what the line's safety needs.
 */
const NEXT_UPS_LOST: Readonly<Record<string, number>> = {};

describe('learn is what main selected, window for window — #3422', () => {
  it.each(Object.keys(CUES_ON_MAIN))(
    '%s: learn, named or not, replays main’s cue sequence',
    (name) => {
      const { windows, alter } = mainRide(name);
      const main = CUES_ON_MAIN[name] as readonly MainSelection[];
      expect(main.length).toBeGreaterThan(0);
      const now = packed(cuesOver(windows, alter).said);
      expect(butTheTurn(now)).toEqual(butTheTurn(main));
      expect(packed(cuesOver(windows, { ...alter, coaching: { level: 'learn' } }).said)).toEqual(
        now,
      );
      // #3655: `next-up` is never said more often than on main, and each one said is the
      // ten seconds before the `your-pull` it announces, to within the window either side.
      const nextUps = now.filter(([, kind]) => kind === 'e:next-up').map(([at]) => at);
      const pulls = now.filter(([, kind]) => kind === 'e:your-pull').map(([at]) => at);
      const LOST = NEXT_UPS_LOST[name] ?? 0;
      // Finding 5 of the review of PR 3673: as many as on main, so the kind whose timing
      // changed is still required of every fixture that had it.
      expect(nextUps.length).toBe(main.filter(([, kind]) => kind === 'e:next-up').length - LOST);
      for (const at of nextUps) {
        const pull = pulls.find((each) => each > at);
        // A ride that ends, or a script that takes the rider off the line, before the pull has none.
        if (pull === undefined) continue;
        expect(pull - at).toBeGreaterThanOrEqual(CUE_NEXT_UP_AHEAD_MS);
        expect(pull - at).toBeLessThanOrEqual(CUE_NEXT_UP_AHEAD_MS + 2 * ROTATION_WINDOW_MS);
      }
      // With fading on, it is main's until the fade.
      const fading = cuesOver(windows, { ...alter, coaching: FADING }).said;
      const fadeAt = selectedAt(fading, 'coaching-fades')[0] ?? Number.POSITIVE_INFINITY;
      expect(butTheTurn(packed(fading).filter(([at]) => at < fadeAt))).toEqual(
        butTheTurn(main.filter(([at]) => at < fadeAt)),
      );
    },
  );
});

describe('#3655: when the rider’s turn on the front is coming', () => {
  /** Each window that said `kind`, with the rider's seat (front nought) in it. */
  const saidAt = (
    windows: readonly LineWindow[],
    said: readonly Said[],
    kind: CueKind,
  ): { atMs: number; seat: number; cue: Cue }[] =>
    said.flatMap((each, at) =>
      each.cue?.kind === kind
        ? [
            {
              atMs: each.atMs,
              seat: (windows[at] as LineWindow).order.indexOf('you'),
              cue: each.cue,
            },
          ]
        : [],
    );

  it('next-up is said once a turn, ten seconds before the pull ahead of the rider ends', () => {
    const windows = ride({ rider: CLEAN, seconds: 450 });
    const { said } = cuesOver(windows);
    const nextUps = saidAt(windows, said, 'next-up');
    const pulls = selectedAt(said, 'your-pull');
    // One for each turn the rider took, and never two for one.
    expect(nextUps).toHaveLength(pulls.length);
    expect(pulls.length).toBeGreaterThanOrEqual(2);
    nextUps.forEach((each, turn) => {
      const window = windows.find((one) => one.atMs === each.atMs) as LineWindow;
      const endsAtMs = window.step.state.pull?.endsAtMs as number;
      // In the first window inside the ten seconds, and not the window they reached the wheel.
      expect(each.seat).toBe(1);
      expect(endsAtMs - each.atMs).toBeLessThanOrEqual(CUE_NEXT_UP_AHEAD_MS);
      expect(endsAtMs - each.atMs).toBeGreaterThan(CUE_NEXT_UP_AHEAD_MS - ROTATION_WINDOW_MS);
      expect(each.atMs).toBeLessThan(pulls[turn] as number);
      const reached = windows.find(
        (one) => one.atMs > (pulls[turn - 1] ?? -1) && one.roles['you'] === 'second-wheel',
      ) as LineWindow;
      expect(each.atMs - reached.atMs).toBeGreaterThan(CUE_NEXT_UP_AHEAD_MS);
    });
  });

  it('a rider who reaches the second wheel inside the ten seconds is told at once', () => {
    const windows = ride({ rider: CLEAN });
    const reached = windows.find((window) => window.roles['you'] === 'second-wheel') as LineWindow;
    // The pull ahead of them has five seconds left from the window they reach the wheel.
    const short = (window: LineWindow): RotationStep => {
      const { pull } = window.step.state;
      return window.roles['you'] === 'second-wheel' && pull !== null
        ? {
            ...window.step,
            state: { ...window.step.state, pull: { ...pull, endsAtMs: reached.atMs + 5_000 } },
          }
        : window.step;
    };
    const { said } = cuesOver(windows, { step: short });
    expect(selectedAt(said, 'next-up')[0]).toBe(reached.atMs);
  });

  it('line-up is said once a turn: for the pull change that makes the rider third, and no other', () => {
    const windows = ride({ rider: CLEAN, seconds: 450 });
    const { said } = cuesOver(windows);
    const back = selectedAt(said, 'back-in-line')[0] as number;
    const next = selectedAt(said, 'next-up').find((at) => at > back) as number;
    // From the back of six the line moves up under them four times before `next-up` is said:
    // to fifth, to fourth, to third, and to the second wheel, where they are next.
    const movedUp = windows.filter(
      (window, at) =>
        window.atMs > back &&
        window.atMs < next &&
        window.order[0] !== (windows[at - 1] as LineWindow).order[0] &&
        window.order.indexOf('you') < (windows[at - 1] as LineWindow).order.indexOf('you'),
    );
    expect(movedUp.map((window) => window.order.indexOf('you'))).toEqual([4, 3, 2, 1]);
    // One is said: the change that makes them third, in its own window.
    const ups = saidAt(windows, said, 'line-up').filter((each) => each.atMs < next);
    expect(ups).toHaveLength(1);
    expect(ups[0]?.cue).toEqual({ family: 'event', kind: 'line-up' });
    expect(ups[0]?.seat).toBe(CUE_LINE_UP_SEAT);
    expect(ups[0]?.atMs).toBe(movedUp[2]?.atMs);
    // And over the whole ride it is never said at any other seat, nor twice between two turns.
    const all = saidAt(windows, said, 'line-up');
    expect(all.every((each) => each.seat === CUE_LINE_UP_SEAT)).toBe(true);
    expect(all.length).toBeLessThanOrEqual(selectedAt(said, 'your-pull').length);
  });

  it('line-up is not said in a line of fewer than six: there it would be every turn, two pulls apart', () => {
    // Four bots and the rider: back from their pull they are fifth, and third two changes on.
    const five = [bot('b1'), bot('b2'), RIDER, bot('b3'), bot('b4')];
    expect(five.length).toBe(CUE_LINE_UP_LINE_LEAST - 1);
    const windows = ride({ line: five, rider: CLEAN, seconds: 450 });
    // The change that makes them third happens, on the way round after a pull.
    const thirds = windows.filter(
      (window, at) =>
        at > 0 &&
        window.order.indexOf('you') === CUE_LINE_UP_SEAT &&
        (windows[at - 1] as LineWindow).order.indexOf('you') === CUE_LINE_UP_SEAT + 1,
    );
    expect(thirds.length).toBeGreaterThan(0);
    const spoken = kinds(cuesOver(windows).said);
    expect(spoken).not.toContain('line-up');
    expect(spoken).toContain('next-up');
    // And in a line of six, the same rider is told.
    expect(SIX.length).toBe(CUE_LINE_UP_LINE_LEAST);
    expect(kinds(cuesOver(ride({ rider: CLEAN, seconds: 450 })).said)).toContain('line-up');
  });

  it('next-up is once for the pull: a role that flickers off the second wheel for a window does not say it again', () => {
    const windows = ride({ rider: CLEAN, seconds: 120 });
    const plain = selectedAt(cuesOver(windows).said, 'next-up');
    expect(plain).toHaveLength(1);
    const first = plain[0] as number;
    // Two seconds after it is said, the rider is `gapped` for one window, then back.
    const flickered = cuesOver(windows, {
      step: roleFrom('gapped', first + 2_000, first + 3_000),
    }).said;
    expect(selectedAt(flickered, 'next-up')).toEqual([first]);
    expect(selectedAt(flickered, 'your-pull')).toHaveLength(1);
  });

  it('line-up is not said to a rider who sits in: no turn is coming', () => {
    const line = [bot('b1'), bot('b2'), bot('b3'), bot('b4'), RIDER, bot('b5')];
    const windows = ride({ line, rider: { sittingInFromMs: 0 }, seconds: 300 });
    // The line still moves up under them.
    const seats = new Set(windows.map((window) => window.order.indexOf('you')));
    expect(seats.size).toBeGreaterThan(2);
    const { said } = cuesOver(windows);
    expect(kinds(said)).not.toContain('line-up');
    expect(kinds(said)).not.toContain('next-up');
  });

  it('a seat gained along the road, with the same front, is no line-up', () => {
    const windows = ride({ rider: CLEAN, seconds: 200 });
    // A window with the rider fourth (one seat off the one `line-up` is said at) and the same
    // front in the next.
    const at = windows.findIndex(
      (window, index) =>
        window.atMs >= 100_000 &&
        window.order.indexOf('you') === CUE_LINE_UP_SEAT + 1 &&
        (windows[index + 1] as LineWindow).order[0] === window.order[0],
    );
    const from = (windows[at] as LineWindow).atMs;
    // From the next window the rider is seated one nearer the front than the script has them.
    const swapped = (window: LineWindow): RotationStep => {
      const order = [...window.step.state.order];
      const seat = order.indexOf('you');
      if (window.atMs <= from) return window.step;
      [order[seat - 1], order[seat]] = [order[seat] as string, order[seat - 1] as string];
      return {
        ...window.step,
        state: { ...window.step.state, order },
        roles: { ...window.step.roles, you: 'in-line' },
      };
    };
    const few = windows.slice(0, at + 2);
    const { said, state } = cuesOver(few, { step: swapped });
    // The seat was gained, and the selector saw it.
    expect(state.seat).toBe((few[at] as LineWindow).order.indexOf('you') - 1);
    expect(selectedAt(said, 'line-up').filter((each) => each > from)).toEqual([]);
  });

  it('both are learn’s: remind and quiet say neither', () => {
    const windows = ride({ rider: CLEAN, seconds: 450 });
    for (const level of ['remind', 'quiet'] as const) {
      const spoken = kinds(cuesOver(windows, { coaching: { level } }).said);
      expect(spoken).not.toContain('line-up');
      expect(spoken).not.toContain('next-up');
      expect(spoken).toContain('your-pull');
    }
  });
});

describe('learn fades to remind after three clean rotations — #3422', () => {
  const windows = ride({ rider: CLEAN, seconds: 900 });

  it('coaching-fades is selected exactly once, at the end of the third, and the level is remind from then on', () => {
    const { said, states } = cuesOver(windows, { coaching: FADING });
    const backs = selectedAt(said, 'back-in-line');
    expect(backs.length).toBeGreaterThanOrEqual(CUE_FADE_CLEAN_ROTATIONS);
    const third = backs[CUE_FADE_CLEAN_ROTATIONS - 1] as number;
    const fades = selectedAt(said, 'coaching-fades');
    expect(fades).toEqual([third + ROTATION_WINDOW_MS]);
    const at = said.findIndex((each) => each.atMs === fades[0]);
    expect(states[at - 1]?.level).toBe('learn');
    expect(states[at - 1]?.cleanRotations).toBe(CUE_FADE_CLEAN_ROTATIONS);
    expect(states[at]?.level).toBe('remind');
    expect(states[at]?.fadedAtMs).toBe(fades[0]);
    // Never undone, never to quiet.
    expect(states.slice(at).every((state) => state.level === 'remind')).toBe(true);
    // After it, only remind's events.
    const after = kinds(said.filter((each) => each.atMs > (fades[0] as number)));
    expect(after.length).toBeGreaterThan(0);
    for (const kind of after) expect(CUE_LEVEL_KINDS.remind, kind).toContain(kind);
    expect(after).not.toContain('next-up');
  });

  it('after the fade, no correction remind would not select: a gap inside remind’s band goes uncorrected', () => {
    const fadeAt = selectedAt(cuesOver(windows, { coaching: FADING }).said, 'coaching-fades')[0];
    expect(fadeAt).toBeDefined();
    const between = (CUE_GAP_METRES + CUE_GAP_METRES * CUE_REMIND_BAND_SCALE) / 2;
    const gap = (metres: number) => (window: LineWindow) =>
      window.atMs > (fadeAt as number) && window.step.roles['you'] === 'in-line'
        ? moveRider(window.view, {
            distanceM: aheadOfRider(window) - GROUP_BIKE_LENGTH_METRES - metres,
          })
        : window.view;
    const corrections = (alter: Alter): CueKind[] =>
      cuesOver(windows, alter).said.flatMap((each) =>
        each.cue?.family === 'correction' ? [each.cue.kind] : [],
      );
    // The same gap is corrected under learn with no fade: the alteration bites.
    expect(corrections({ view: gap(between), coaching: { level: 'learn' } })).toContain(
      'close-gap',
    );
    expect(corrections({ view: gap(between), coaching: FADING })).toEqual([]);
    // Past remind's band it is corrected: remind still corrects.
    expect(
      corrections({ view: gap(CUE_GAP_METRES * CUE_REMIND_BAND_SCALE + 1), coaching: FADING }),
    ).toContain('close-gap');
  });

  it('with fading off the same ride never fades', () => {
    const { said, states } = cuesOver(windows, { coaching: { level: 'learn', fade: false } });
    expect(selectedAt(said, 'coaching-fades')).toEqual([]);
    expect(states.every((state) => state.level === 'learn' && state.fadedAtMs === null)).toBe(true);
    expect(states.at(-1)?.cleanRotations).toBeGreaterThanOrEqual(CUE_FADE_CLEAN_ROTATIONS);
  });

  it('never from remind or quiet', () => {
    for (const level of ['remind', 'quiet'] as const) {
      const { said, states } = cuesOver(windows, { coaching: { level, fade: true } });
      expect(selectedAt(said, 'coaching-fades')).toEqual([]);
      expect(states.every((state) => state.level === level)).toBe(true);
    }
  });

  it('with no power reading when it is due, it waits for one: said once the reading is back, and not made unsaid', () => {
    const third = selectedAt(cuesOver(windows, { coaching: FADING }).said, 'back-in-line')[
      CUE_FADE_CLEAN_ROTATIONS - 1
    ] as number;
    const lost = (atMs: number): number | null =>
      atMs > third && atMs <= third + 5_000 ? null : 200;
    const { said, states } = cuesOver(windows, { coaching: FADING, power: lost });
    expect(selectedAt(said, 'coaching-fades')).toEqual([third + 6_000]);
    const dark = said.findIndex((each) => each.atMs === third + 5_000);
    expect(states[dark]?.level).toBe('learn');
    expect(states[dark]?.fadeDue).toBe(true);
  });
});

describe('a correction spoils the rider’s rotation — #3422', () => {
  const windows = ride({ rider: CLEAN, seconds: 900 });

  it('a rotation with one close-gap does not count as clean: the counter does not move at its end', () => {
    const clean = cuesOver(windows, { coaching: FADING });
    const backs = selectedAt(clean.said, 'back-in-line');
    const first = backs[0] as number;
    const second = backs[1] as number;
    // On the wheel after the first rotation, 3 m off it for 6 s: one close-gap.
    const view = (window: LineWindow): RotationView =>
      window.atMs > first + 5_000 &&
      window.atMs <= first + 11_000 &&
      ['in-line', 'last-wheel', 'second-wheel'].includes(window.step.roles['you'] ?? '')
        ? moveRider(window.view, { distanceM: aheadOfRider(window) - GROUP_BIKE_LENGTH_METRES - 3 })
        : window.view;
    const spoiled = cuesOver(windows, { coaching: FADING, view });
    expect(
      spoiled.said.filter((each) => each.cue?.family === 'correction').map((each) => each.cue),
    ).toEqual([{ family: 'correction', kind: 'close-gap' }]);
    const index = (atMs: number) => spoiled.said.findIndex((each) => each.atMs === atMs);
    // The counter moved at the first rotation's end and not at the second's.
    expect(spoiled.states[index(first)]?.cleanRotations).toBe(1);
    expect(spoiled.states[index(second) - 1]?.cleanRotations).toBe(1);
    expect(spoiled.states[index(second)]?.cleanRotations).toBe(1);
    // Where the clean ride's moved.
    expect(clean.states[index(second)]?.cleanRotations).toBe(2);
    // So the fade is a rotation later.
    const spoiledBacks = selectedAt(spoiled.said, 'back-in-line');
    expect(selectedAt(spoiled.said, 'coaching-fades')).toEqual([
      (spoiledBacks[CUE_FADE_CLEAN_ROTATIONS] as number) + ROTATION_WINDOW_MS,
    ]);
  });

  it('a rotation without the rider’s own pull does not count, however clean', () => {
    // The rider is never named on the front, so no `your-pull`; they still come back into the line.
    const step = (window: LineWindow): RotationStep =>
      window.step.roles['you'] === 'on-front'
        ? { ...window.step, roles: { ...window.step.roles, you: 'in-line' } }
        : window.step;
    const { said, states } = cuesOver(windows, { coaching: FADING, step });
    expect(selectedAt(said, 'your-pull')).toEqual([]);
    expect(selectedAt(said, 'back-in-line').length).toBeGreaterThanOrEqual(
      CUE_FADE_CLEAN_ROTATIONS,
    );
    expect(states.every((state) => state.cleanRotations === 0)).toBe(true);
    expect(selectedAt(said, 'coaching-fades')).toEqual([]);
  });
});

describe('platform-free, and only + − × ÷ min max sqrt (ADR 0067 D-5.2)', () => {
  it('cues.ts reads no clock, draws no random number and calls no other Math', () => {
    const code = cuesSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code.length).toBeGreaterThan(500);
    for (const banned of [
      /Math\.random\b/,
      /\bDate\b/,
      /performance\./,
      /\*\*/,
      /\bdocument\b/,
      /\bwindow\./,
    ]) {
      expect(code).not.toMatch(banned);
    }
    const maths = [...code.matchAll(/Math\.(\w+)/g)].map((match) => match[1]);
    expect(maths.every((name) => name === 'min' || name === 'max' || name === 'sqrt')).toBe(true);
  });
});

describe('a drop ride’s cues — #3420', () => {
  const windows = ride({ rider: CLEAN, seconds: 260 });
  const count = (said: readonly Said[], kind: CueKind): number =>
    kinds(said).filter((each) => each === kind).length;

  it('says the warning once a departure, however long its countdown runs, and once more for a second departure', () => {
    // Two departures: 130 s to 140 s, and 170 s to 175 s, cancelled before its end.
    const first = warningFrom(130_000);
    const warning = (atMs: number): number | null =>
      first(atMs) ?? (atMs >= 170_000 && atMs < 175_000 ? 180_000 : null);
    const step = (window: LineWindow): RotationStep =>
      roleFrom(
        'off-the-back',
        130_000,
        140_000,
      )({
        ...window,
        step: roleFrom('off-the-back', 170_000, 175_000)(window),
      });
    const { said } = cuesOver(windows, { step, warning });
    const at = said.filter((each) => each.cue?.kind === 'drop-warning').map((each) => each.atMs);
    expect(at).toEqual([130_000, 170_000]);
  });

  it('says nothing for a countdown that stays the same: the warning is one event, not a repeat', () => {
    const { said } = cuesOver(windows, { warning: () => 500_000 });
    expect(count(said, 'drop-warning')).toBe(1);
  });

  it('says dropped once, then nothing until the re-join, which is back-in-line', () => {
    // Dropped from 130 s; a climb's approach begins and ends while they are
    // (its cue is let go); last wheel from 160 s, after it.
    const climbing = ride({
      rider: CLEAN,
      seconds: 260,
      climbAheadM: (frontM) => (frontM < 1_300 ? 1_400 - frontM : null),
    });
    const dropped = roleFrom('dropped', 130_000, 160_000);
    const step = (window: LineWindow): RotationStep =>
      window.atMs >= 160_000 && window.atMs < 170_000
        ? { ...window.step, roles: { ...window.step.roles, you: 'last-wheel' } }
        : dropped(window);
    const { said } = cuesOver(climbing, { step });
    const during = said.filter((each) => each.atMs >= 130_000 && each.atMs < 160_000);
    expect(kinds(during)).toEqual(['dropped']);
    expect(during.every((each) => each.mark === null)).toBe(true);
    // The climb began while they were dropped: they were never told of it.
    const climbAt = climbing.find(
      (window) => window.view.climbAheadM !== null && window.view.climbAheadM <= 300,
    )?.atMs as number;
    expect(climbAt).toBeGreaterThan(130_000);
    expect(climbAt).toBeLessThan(160_000);
    expect(climbing.find((window) => window.atMs === 160_000)?.view.climbAheadM).toBeNull();
    expect(said.find((each) => each.atMs === 160_000)?.cue).toEqual({
      family: 'event',
      kind: 'back-in-line',
    });
    expect(count(said, 'dropped')).toBe(1);
  });

  it('says both drop kinds during a hard effort, where every other event but the line’s safety is held', () => {
    const climbing = ride({ rider: CLEAN, seconds: 260, climbAheadM: () => 0 });
    const step = (window: LineWindow): RotationStep =>
      roleFrom(
        'off-the-back',
        130_000,
        140_000,
      )({
        ...window,
        step: roleFrom('dropped', 140_000, 150_000)(window),
      });
    const { said } = cuesOver(climbing, { step, warning: warningFrom(130_000) });
    expect(said.find((each) => each.atMs === 130_000)?.cue?.kind).toBe('drop-warning');
    expect(said.find((each) => each.atMs === 140_000)?.cue?.kind).toBe('dropped');
    expect([...CUE_DROP_KINDS]).toEqual(['drop-warning', 'dropped']);
  });

  it('never says a drop kind on a ride with no warning and no dropped role', () => {
    const { said } = cuesOver(windows);
    for (const kind of CUE_DROP_KINDS) expect(kinds(said)).not.toContain(kind);
  });

  it('tells a dropped rider that a soft drop’s line regroups for them over the crest (#3421)', () => {
    // Dropped from 130 s; the line regroups from 140 s.
    const dropped = roleFrom('dropped', 130_000, 200_000);
    const step = (window: LineWindow): RotationStep => {
      const ridden = dropped(window);
      return window.atMs >= 140_000
        ? { ...ridden, state: { ...ridden.state, phase: 'regrouping' } }
        : ridden;
    };
    const { said } = cuesOver(windows, { step });
    expect(
      said
        .filter((each) => each.atMs >= 130_000 && each.atMs < 200_000 && each.cue !== null)
        .map((each) => each.cue?.kind),
    ).toEqual(['dropped', 'regroup']);
  });
});

describe('a drop ride’s cues at every coaching level, and the fade — #3420 with #3422', () => {
  it('remind and quiet say both drop kinds, during a hard effort too', () => {
    const climbing = ride({ rider: CLEAN, seconds: 260, climbAheadM: () => 0 });
    const step = (window: LineWindow): RotationStep =>
      roleFrom(
        'off-the-back',
        130_000,
        140_000,
      )({
        ...window,
        step: roleFrom('dropped', 140_000, 150_000)(window),
      });
    for (const level of CUE_LEVELS) {
      const { said } = cuesOver(climbing, {
        step,
        warning: warningFrom(130_000),
        coaching: { level },
      });
      expect(said.find((each) => each.atMs === 130_000)?.cue?.kind, level).toBe('drop-warning');
      expect(said.find((each) => each.atMs === 140_000)?.cue?.kind, level).toBe('dropped');
    }
  });

  it('at quiet a dropped rider still hears only dropped, and the regroup for them, and nothing is marked', () => {
    const windows = ride({ rider: CLEAN, seconds: 260 });
    // While the rider is dropped the line asks for a pull-off (which Quiet
    // says to a rider in the line) and then regroups (#3421): the dropped
    // rider's filter holds the first and lets the second through.
    const asked = (step: RotationStep, atMs: number): RotationStep =>
      atMs >= 140_000 && atMs < 145_000
        ? { ...step, requests: [{ kind: 'pull-off-due' }] }
        : atMs >= 150_000 && atMs < 155_000
          ? { ...step, state: { ...step.state, phase: 'regrouping' } }
          : step;
    const dropped = roleFrom('dropped', 130_000, 160_000);
    const step = (window: LineWindow): RotationStep => asked(dropped(window), window.atMs);
    const { said } = cuesOver(windows, { step, coaching: { level: 'quiet' } });
    const during = said.filter((each) => each.atMs >= 130_000 && each.atMs < 160_000);
    expect(kinds(during)).toEqual(['dropped', 'regroup']);
    expect(said.every((each) => each.mark === null)).toBe(true);
    // The same ask, on a wheel, is said at Quiet: the alteration bites.
    const onWheel = (window: LineWindow): RotationStep => asked(window.step, window.atMs);
    const heard = cuesOver(windows, { step: onWheel, coaching: { level: 'quiet' } }).said;
    expect(kinds(heard.filter((each) => each.atMs >= 140_000 && each.atMs < 160_000))).toContain(
      'pull-off',
    );
  });

  it('being dropped spoils the rotation, and the re-join from dropped does not end it', () => {
    const windows = ride({ rider: CLEAN, seconds: 900 });
    const clean = cuesOver(windows, { coaching: FADING });
    const backs = selectedAt(clean.said, 'back-in-line');
    const first = backs[0] as number;
    const second = backs[1] as number;
    const fromMs = first + 5_000;
    const toMs = first + 15_000;
    // Dropped on the way up the line, before the rotation's pull; back on a wheel after.
    expect(toMs).toBeLessThan(second);
    const atRejoin = windows.find((window) => window.atMs === toMs);
    expect(['in-line', 'last-wheel', 'second-wheel']).toContain(atRejoin?.step.roles['you']);
    const dropped = cuesOver(windows, {
      coaching: FADING,
      step: roleFrom('dropped', fromMs, toMs),
    });
    const index = (atMs: number) => dropped.said.findIndex((each) => each.atMs === atMs);
    // The re-join is said as back-in-line, and it does not end the rotation.
    expect(dropped.said[index(toMs)]?.cue).toEqual({ family: 'event', kind: 'back-in-line' });
    expect(dropped.states[index(toMs)]?.rotationClean).toBe(false);
    expect(dropped.states[index(toMs)]?.cleanRotations).toBe(1);
    // The rotation under way, with its pull, ends unclean at the next way back in.
    expect(dropped.states[index(second)]?.cleanRotations).toBe(1);
    expect(clean.states[index(second)]?.cleanRotations).toBe(2);
    // So the fade is a rotation later.
    const droppedBacks = selectedAt(dropped.said, 'back-in-line').filter((atMs) => atMs !== toMs);
    expect(selectedAt(dropped.said, 'coaching-fades')).toEqual([
      (droppedBacks[CUE_FADE_CLEAN_ROTATIONS] as number) + ROTATION_WINDOW_MS,
    ]);
  });
});

describe('a wait the rider is told of (the owner’s ruling of 2026-12-01, #3593)', () => {
  const windows = ride({ rider: CLEAN, seconds: 120 });
  /**
   * The line `waiting` from 40 s to 80 s, and the selector told from
   * `toldFromMs` that it is a wait the rider is told of: `null`, never (a soft
   * wait all the way); `undefined`, the view says nothing of it.
   */
  const regroupsSaid = (toldFromMs: number | null | undefined): readonly number[] => {
    let state = startCues(0);
    const said: number[] = [];
    for (const window of windows) {
      const waiting = window.atMs >= 40_000 && window.atMs < 80_000;
      const step = stepCues(state, {
        rotation: waiting
          ? { ...window.step, state: { ...window.step.state, phase: 'waiting' } }
          : window.step,
        line: window.view,
        powerWatts: 200,
        thresholdWatts: null,
        ...(toldFromMs === undefined
          ? {}
          : { waitTold: waiting && toldFromMs !== null && window.atMs >= toldFromMs }),
      });
      state = step.state;
      if (step.cue?.kind === 'regroup') said.push(window.atMs);
    }
    return said;
  };

  it('says regroup once as a wait begins, where the view says nothing of what kind it is', () => {
    expect(regroupsSaid(undefined)).toHaveLength(1);
    expect(regroupsSaid(40_000)).toEqual(regroupsSaid(undefined));
  });

  it('says nothing for a soft wait or a set-off: the line is waiting and the rider is not told', () => {
    expect(regroupsSaid(null)).toEqual([]);
  });

  it('says it once from the window a soft wait becomes a wait past 15 m, and not before', () => {
    const said = regroupsSaid(60_000);
    expect(said).toHaveLength(1);
    expect(said[0]).toBeGreaterThanOrEqual(60_000);
    expect(said[0]).toBeLessThan(60_000 + 3 * ROTATION_WINDOW_MS);
  });
});
