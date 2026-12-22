// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **The Ride screen while a workout runs** — Owner decision D4, #3837.
 *
 * The Ride screen over a stub controller's snapshot, asserted by role and
 * name: with a workout running there is no manual ERG form, no *Lap*, no
 * *Zoom* and no Sensors group, and each comes back once the rider chooses
 * *Keep riding without the workout*. *Pause* and *Stop* are on the screen and
 * operable in every workout state, and the safety notice stands in every state
 * a workout runs in and is said once by the ride's one region. The rides
 * still on this device are one line, and never offered mid-ride. Putting the
 * ERG form away and bringing it back writes nothing to the trainer.
 *
 * What *Keep riding without the workout* does to the trainer and the
 * controller is `workout-one-press.test.tsx`'s, against the real one.
 */

import {
  expandWorkout,
  RAMP_TEST,
  seconds,
  tailorWorkout,
  TEST_OVER_REASON,
  thresholdShare,
  unixSeconds,
  type Workout,
} from '@onyourleft/domain';
import { recordingSessionId } from '@onyourleft/store';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { accessibleName, auditAccessibility, formatViolations } from '../a11y/audit';
import type { RecoverableRide } from '../recording/recovery';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { RIDE_ZOOM_LABEL, RideView } from '../views/RideView';
import { carryOnSentence } from '../workout/carry-on-text';
import {
  WORKOUT_CONTROL_LABEL,
  WORKOUT_CONTROL_SPOKEN,
  WORKOUT_CONTROL_TEXT,
} from '../workout/workout-control-text';

import type { RideSnapshot, RideWorkoutSnapshot, TrainerSnapshot } from './controller';
import { idleSnapshot, ridingSnapshot, stubRideController } from './testing';
import { FINISH_AND_SAVE, KEEP_RIDING_WITHOUT, WorkoutPanel } from './WorkoutPanel';

const plan: Workout = {
  name: 'Three blocks',
  blocks: [
    { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5), label: 'Warm-up' },
    { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.9), label: 'Effort' },
    { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5), label: 'Cool-down' },
  ],
};

/** An ordinary workout at `elapsed` seconds, in the block `nowRiding` names. */
function ordinary(
  elapsed: number,
  nowRiding: string,
  status: RideWorkoutSnapshot['status'] = 'running',
): RideWorkoutSnapshot {
  return {
    name: plan.name,
    status,
    elapsedSeconds: elapsed,
    totalSeconds: 1200,
    holdingWatts: 225,
    nowRiding,
    fault: undefined,
    rescue: undefined,
    timeline: expandWorkout(plan),
  };
}

const ramp = tailorWorkout(RAMP_TEST.template, {});

/** The ramp test at a stage, as the controller reports it. */
function rampAt(stage: 'warm-up' | 'effort' | 'cool-down'): RideWorkoutSnapshot {
  return {
    name: ramp.name,
    status: 'running',
    elapsedSeconds: stage === 'warm-up' ? 120 : stage === 'effort' ? 600 : 480 + 9 * 60 + 30,
    totalSeconds: 480 + 24 * 60 + 600,
    holdingWatts: stage === 'cool-down' ? undefined : 150,
    nowRiding: stage === 'cool-down' ? 'Cool-down, at your own pace' : '1 min at 60%',
    fault: undefined,
    rescue: undefined,
    timeline: expandWorkout(ramp),
    thresholdWatts: 250,
    test:
      stage === 'cool-down'
        ? { kind: 'ramp', stage, endedBy: 'done', over: TEST_OVER_REASON }
        : {
            kind: 'ramp',
            stage,
            endedBy: undefined,
            over: undefined,
            effort: { startsAt: 480, endsAt: 480 + 24 * 60, power: [] },
          },
  };
}

/** Every workout state the walk takes, with whether a workout is still running. */
const STATES: readonly {
  readonly name: string;
  readonly workout: RideWorkoutSnapshot;
  readonly runs: boolean;
}[] = [
  { name: 'a workout’s warm-up', workout: ordinary(60, '5 min at 50%'), runs: true },
  { name: 'a workout’s effort', workout: ordinary(400, '10 min at 90%'), runs: true },
  { name: 'a workout’s cool-down', workout: ordinary(1000, '5 min at 50%'), runs: true },
  { name: 'a test’s warm-up', workout: rampAt('warm-up'), runs: true },
  { name: 'a test’s effort', workout: rampAt('effort'), runs: true },
  { name: 'a test’s cool-down', workout: rampAt('cool-down'), runs: true },
  { name: 'a workout finished', workout: ordinary(1200, 'Finished', 'finished'), runs: false },
];

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
});

async function screen(snapshot: RideSnapshot): Promise<ReturnType<typeof stubRideController>> {
  mounted?.unmount();
  const stub = stubRideController(snapshot);
  mounted = await mount(
    <main>
      <h1>Ride</h1>
      <RideView controller={stub.controller} />
    </main>,
  );
  await settle();
  return stub;
}

const buttonNames = (): string[] =>
  queryAll<HTMLElement>(document, 'button').map((each) => accessibleName(each));

function button(name: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document, 'button').find(
    (each) => accessibleName(each) === name,
  );
  if (found === undefined) throw new Error(`no “${name}”`);
  return found;
}

const headings = (): string[] =>
  queryAll<HTMLElement>(document, 'h2, h3').map((each) => each.textContent ?? '');

/** What D4 puts away while a workout runs, each by role and name. */
function putAway(): Record<'ergForm' | 'lap' | 'zoom' | 'sensors', boolean> {
  return {
    ergForm:
      document.querySelector('input#oyl-erg-target') !== null ||
      buttonNames().includes('Set target') ||
      buttonNames().includes('End ERG'),
    lap: buttonNames().includes('Lap'),
    zoom: buttonNames().includes(RIDE_ZOOM_LABEL),
    sensors: headings().includes('Sensors'),
  };
}

const ALL_SHOWN = { ergForm: true, lap: true, zoom: true, sensors: true };
const NONE_SHOWN = { ergForm: false, lap: false, zoom: false, sensors: false };

/** Operable: in the document, and neither disabled nor `aria-disabled`. */
function operable(name: string): boolean {
  const found = button(name);
  return !found.disabled && found.getAttribute('aria-disabled') !== 'true';
}

const notice = (): Element | null => document.querySelector('[data-oyl-workout-control]');

const audit = (): string => formatViolations(auditAccessibility(document));

describe('while a workout runs: no manual ERG, Lap, Zoom or Sensors — D4, #3837', () => {
  it('puts each away with a workout running, and brings each back after Keep riding without the workout', async () => {
    // The control: a ride with no workout has every one of them.
    const stub = await screen(ridingSnapshot());
    expect(putAway()).toEqual(ALL_SHOWN);

    stub.set({ workout: ordinary(400, '10 min at 90%') });
    await settle();
    expect(putAway()).toEqual(NONE_SHOWN);
    expect(audit()).toBe('');

    // *Keep riding without the workout*, under *More*.
    const more = document.querySelector<HTMLDetailsElement>('[data-oyl-workout-more]');
    if (more === null) throw new Error('no More');
    more.open = true;
    more.dispatchEvent(new Event('toggle'));
    await settle();
    await activateWithKeyboard(button(KEEP_RIDING_WITHOUT));
    expect(stub.calls.endWorkout).toBe(1);
    // The controller drops the workout and the ride records on.
    stub.set({ workout: undefined });
    await settle();
    expect(putAway()).toEqual(ALL_SHOWN);
    expect(notice()).toBeNull();
  });

  it('the tablet layout is on while a workout is loaded, finished or not, and goes on the press — #4589', async () => {
    // `theme.css` §"A WORKOUT ON A LANDSCAPE TABLET" hangs on this attribute.
    // Off at the finish, it would move Pause and Stop with no press at all.
    const layout = (): string | null | undefined =>
      document.querySelector('.oyl-ride')?.getAttribute('data-oyl-workout');
    const stub = await screen(ridingSnapshot());
    expect(layout()).toBeNull();
    stub.set({ workout: ordinary(400, '10 min at 90%') });
    await settle();
    expect(layout()).toBe('');
    stub.set({ workout: ordinary(1200, '5 min at 50%', 'finished') });
    await settle();
    expect(layout()).toBe('');
    stub.set({ workout: undefined });
    await settle();
    expect(layout()).toBeNull();
  });

  it('putting the ERG form away and bringing it back writes nothing to the trainer', async () => {
    const stub = await screen(ridingSnapshot());
    for (const workout of [
      ordinary(400, '10 min at 90%'),
      undefined,
      rampAt('effort'),
      undefined,
    ]) {
      stub.set({ workout });
      await settle();
    }
    expect(stub.calls.setTargetPower).toEqual([]);
    expect(stub.calls.clearTarget).toBe(0);
    expect(stub.calls.requestControl).toBe(0);
    expect(stub.calls.setWorkoutErg).toEqual([]);
    expect(stub.calls.endWorkout).toBe(0);
  });
});

describe('Pause, Stop and the safety notice in every workout state — D4, #3837', () => {
  for (const { name, workout, runs } of STATES) {
    it(`${name}: Pause and Stop are operable, and the notice ${runs ? 'stands' : 'is gone'}`, async () => {
      await screen({ ...ridingSnapshot(), workout });
      expect(operable('Pause')).toBe(true);
      if (workout.test?.stage === 'cool-down') {
        // D1, #3833: a test's cool-down is one screen, and its Stop is
        // *Finish and save ride*, on the screen and operable in its place.
        expect(buttonNames()).not.toContain('Stop');
        expect(operable(FINISH_AND_SAVE)).toBe(true);
      } else {
        expect(operable('Stop')).toBe(true);
      }
      if (runs) {
        expect(notice()?.textContent).toBe(WORKOUT_CONTROL_TEXT);
        // Kept: a safety sentence is never in a closed disclosure.
        expect(notice()?.closest('details')).toBeNull();
        expect(document.body.textContent).toContain(WORKOUT_CONTROL_LABEL);
        expect(putAway()).toEqual(NONE_SHOWN);
      } else {
        expect(notice()).toBeNull();
        // Finished, the screen is the ride's again.
        expect(putAway().lap).toBe(true);
      }
      expect(audit()).toBe('');
    });
  }

  it('paused mid-workout: Resume and Stop, and the notice stands', async () => {
    await screen({
      ...ridingSnapshot(),
      phase: 'paused',
      workout: { ...ordinary(400, '10 min at 90%'), status: 'paused' },
    });
    expect(operable('Resume')).toBe(true);
    expect(operable('Stop')).toBe(true);
    expect(notice()).not.toBeNull();
  });
});

describe('the safety notice is said once — D4, #3837', () => {
  it('by the ride’s one region as the workout starts, and not again on every render', async () => {
    const stub = await screen(ridingSnapshot());
    const region = document.querySelector('[data-oyl-announcer="ride"]');
    if (region === null) throw new Error('no ride region');
    const said: string[] = [];
    const watch = new MutationObserver(() => {
      said.push(region.textContent ?? '');
    });
    watch.observe(region, { childList: true, subtree: true, characterData: true });
    try {
      stub.set({ workout: ordinary(60, '5 min at 50%') });
      await settle();
      // Renders on: the clock moves, the readings change.
      for (let second = 61; second < 70; second += 1) {
        stub.set({ workout: ordinary(second, '5 min at 50%'), elapsedSeconds: 3725 + second });
        await settle();
      }
    } finally {
      watch.disconnect();
    }
    expect(said.filter((each) => each === WORKOUT_CONTROL_SPOKEN)).toHaveLength(1);
    // The notice stood throughout, and is not itself a live region.
    expect(notice()?.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
  });

  it('is not said on a screen that opens with a workout already running (#394’s rule)', async () => {
    await screen({ ...ridingSnapshot(), workout: ordinary(400, '10 min at 90%') });
    expect(notice()).not.toBeNull();
    expect(document.querySelector('[data-oyl-announcer="ride"]')?.textContent).not.toContain(
      WORKOUT_CONTROL_SPOKEN,
    );
  });
});

describe('the notice is hidden while the workout does not have the trainer — owner ruling 2026-12-15', () => {
  const inControl = ridingSnapshot().trainer;
  const lost: TrainerSnapshot = { ...inControl, hasControl: false, lost: 'permission-lost' };
  const running = ordinary(400, '10 min at 90%');

  it('control lost mid-workout: hidden, Pause and Stop still there; back when control is', async () => {
    const stub = await screen({ ...ridingSnapshot(), workout: running });
    expect(notice()?.textContent).toBe(WORKOUT_CONTROL_TEXT);

    stub.set({ trainer: lost, workout: { ...running, status: 'paused' } });
    await settle();
    expect(notice(), 'the notice claimed a control the workout has lost').toBeNull();
    expect(document.body.textContent).not.toContain(`${WORKOUT_CONTROL_LABEL}:`);
    // Still the workout's screen: only the notice goes.
    expect(putAway()).toEqual(NONE_SHOWN);
    expect(operable('Stop')).toBe(true);
    expect(audit()).toBe('');

    stub.set({ trainer: inControl, workout: running });
    await settle();
    expect(notice()?.textContent).toBe(WORKOUT_CONTROL_TEXT);
  });

  for (const stage of ['reconnecting', 'pedal', 'refused'] as const) {
    it(`held for the trainer's link (#2669, ${stage}): hidden`, async () => {
      // `hasControl` left true on purpose: the hold alone must hide it.
      await screen({ ...ridingSnapshot(), workout: { ...running, carryOn: stage } });
      expect(notice()).toBeNull();
      expect(operable('Stop')).toBe(true);
    });
  }

  it('carried on (#2669, resumed) with control: it stands', async () => {
    await screen({ ...ridingSnapshot(), workout: { ...running, carryOn: 'resumed' } });
    expect(notice()?.textContent).toBe(WORKOUT_CONTROL_TEXT);
  });

  it('a workout started without control is not said in control; it is said when control comes', async () => {
    const stub = await screen({ ...ridingSnapshot(), trainer: lost });
    const region = (): string =>
      document.querySelector('[data-oyl-announcer="ride"]')?.textContent ?? '';
    stub.set({ workout: running });
    await settle();
    expect(notice()).toBeNull();
    expect(region()).not.toContain(WORKOUT_CONTROL_SPOKEN);

    stub.set({ trainer: inControl });
    await settle();
    expect(notice()).not.toBeNull();
    expect(region()).toBe(WORKOUT_CONTROL_SPOKEN);
  });
});

describe('a trainer lost inside the notice’s window is held and said, not dropped — #3837 review', () => {
  it('says "Control lost" once the 3 s window after "Workout in control" opens', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let now = 100;
    const trainer = ridingSnapshot().trainer;
    const region = (): string =>
      document.querySelector('[data-oyl-announcer="ride"]')?.textContent ?? '<no region>';
    const panel = (t: TrainerSnapshot, w: RideWorkoutSnapshot | undefined) => (
      <WorkoutPanel
        trainer={t}
        workout={w}
        onStart={() => undefined}
        onEnd={() => undefined}
        announcerClock={() => now}
      />
    );
    const running = ordinary(60, '5 min at 50%');
    mounted = await mount(panel(trainer, undefined));
    await mounted.rerender(panel(trainer, running));
    expect(region()).toBe(WORKOUT_CONTROL_SPOKEN);

    // One second on, inside the notice's window, the trainer takes control back.
    now = 101;
    await mounted.rerender(
      panel(
        { ...trainer, hasControl: false, lost: 'permission-lost' },
        { ...running, status: 'paused' },
      ),
    );
    // Waiting for the window: not said yet, and not dropped.
    expect(region()).toBe(WORKOUT_CONTROL_SPOKEN);

    now = 103.5;
    await act(async () => {
      vi.advanceTimersByTime(3_000);
      await Promise.resolve();
    });
    expect(region()).toMatch(/^Control lost: The trainer took control back/);
  });
});

describe('the notice’s saying after a reconnect and inside the window — review of 25bc075c1', () => {
  const trainer = ridingSnapshot().trainer;
  const lostTrainer: TrainerSnapshot = { ...trainer, hasControl: false, lost: 'permission-lost' };
  const running = ordinary(400, '10 min at 90%');
  const region = (): string =>
    document.querySelector('[data-oyl-announcer="ride"]')?.textContent ?? '<no region>';
  let now = 100;
  const panel = (t: TrainerSnapshot, w: RideWorkoutSnapshot | undefined) => (
    <WorkoutPanel
      trainer={t}
      workout={w}
      onStart={() => undefined}
      onEnd={() => undefined}
      announcerClock={() => now}
    />
  );
  async function windowPasses(): Promise<void> {
    now += 10;
    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
  }

  it('a workout carried on after its trainer came back (#2669): only the resumed sentence is said', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    now = 100;
    mounted = await mount(panel(trainer, running));
    now = 110;
    await mounted.rerender(
      panel(lostTrainer, { ...running, status: 'paused', carryOn: 'reconnecting' }),
    );
    now = 120;
    await mounted.rerender(panel(lostTrainer, { ...running, status: 'paused', carryOn: 'pedal' }));
    expect(region()).toBe(carryOnSentence('pedal'));
    now = 130;
    await mounted.rerender(panel(trainer, { ...running, carryOn: 'resumed' }));
    // The notice is back on the screen, and the resumed sentence stands in for
    // its saying: nothing more is said after a reconnect.
    expect(region()).toBe(carryOnSentence('resumed'));
    await windowPasses();
    expect(region()).toBe(carryOnSentence('resumed'));
  });

  it('a waiting “Workout in control” is withdrawn when the notice goes inside the window', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    now = 100;
    mounted = await mount(panel(trainer, running));
    // t0: control lost, and said.
    now = 110;
    await mounted.rerender(panel(lostTrainer, { ...running, status: 'paused' }));
    expect(region()).toMatch(/^Control lost: /);
    const lostSaid = region();
    // t0 + 1: control taken back; the notice's sentence waits for the window.
    now = 111;
    await mounted.rerender(panel(trainer, running));
    expect(region()).toBe(lostSaid);
    // t0 + 2: Keep riding without the workout — the notice is gone.
    now = 112;
    await mounted.rerender(panel(trainer, undefined));
    await windowPasses();
    expect(region(), 'said a notice no longer on the screen').toBe(lostSaid);
  });
});

describe('the rides still on this device — D4, #3837', () => {
  /** One interrupted ride the device is still holding. */
  function holding(snapshot: RideSnapshot): RideSnapshot {
    const ride: RecoverableRide = {
      id: recordingSessionId('left-behind'),
      kind: 'interrupted',
      startedAt: unixSeconds(1_700_000_000),
      lastWrittenAt: unixSeconds(1_700_000_720),
      spannedSeconds: 720,
      spanned: '12:00',
      canContinue: true,
      alreadySaved: false,
      damaged: [],
    };
    return { ...snapshot, recoverable: [ride] };
  }

  it('on the idle screen: offered, its notice one line — the heading, then the rides', async () => {
    await screen(holding(idleSnapshot()));
    const heading = queryAll<HTMLElement>(document, 'h3').find(
      (each) => each.textContent === 'Rides still on this device',
    );
    expect(heading).toBeDefined();
    // One line of notice: nothing between the heading and the list of rides.
    expect(heading?.nextElementSibling?.tagName).toBe('UL');
    expect(document.body.textContent).toContain('An interrupted ride, up to 12:00 long.');
    expect(audit()).toBe('');
  });

  it('with a ride recording: not rendered', async () => {
    await screen(holding(ridingSnapshot()));
    expect(document.body.textContent).not.toContain('Rides still on this device');
    expect(buttonNames()).not.toContain('Continue this ride');
  });

  it('with a workout running: not rendered either', async () => {
    await screen(holding({ ...ridingSnapshot(), workout: ordinary(400, '10 min at 90%') }));
    expect(document.body.textContent).not.toContain('Rides still on this device');
  });

  it('with a ride paused: not rendered', async () => {
    await screen(holding({ ...ridingSnapshot(), phase: 'paused' }));
    expect(document.body.textContent).not.toContain('Rides still on this device');
  });
});
