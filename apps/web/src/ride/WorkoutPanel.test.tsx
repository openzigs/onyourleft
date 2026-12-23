// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The ride screen's workout panel (#14).
 *
 * What is asserted here is what a rider is *told* and *offered*: the controller
 * tests prove the loop, and this proves the screen never offers a control that
 * would fail — which is #48's rule and, for a trainer, a safety one.
 */

import {
  CADENCE_SILENT_REASON,
  createErgRescue,
  expandWorkout,
  revolutionsPerMinute,
  seconds,
  TREND_WINDOW,
  thresholdShare,
  unixSeconds,
  watts,
  type WorkoutBlock,
  type WorkoutRescue,
} from '@onyourleft/domain';
import { athleteId as toAthleteId, workoutId, type WorkoutRecord } from '@onyourleft/store';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { writeMasterMuted } from '../game/audio-mix';
import { recordingOutput } from '../game/audio-testing';
import { DEFAULT_CUES, writeCuePreference } from '../game/cue-preference';
import type { PreferenceStorage } from '../game/hud/announce-preference';
import { workoutStub } from '../workouts/testing';
import {
  activateWithKeyboard,
  chooseOption,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../testing/mount';

import {
  REPLAN_SWITCH_LABEL,
  replanDisclosure,
  replanDisclosureSentences,
} from '../workout/replan-disclosure';
import {
  PLAN_KEPT,
  REPLAN_DISCARDED,
  REPLAN_OFF_BUTTON,
  REPLAN_UNAVAILABLE,
  REPLANS_OFF,
  REPLANS_ON_BADGE,
  RIDE_WITH_REPLANS,
} from '../workout/replan-text';

import type { RideWorkoutSnapshot, TrainerSnapshot } from './controller';
import { ASKING_FOR_CONTROL, START, WORKOUT_TRAINER_PROMISE, WorkoutPanel } from './WorkoutPanel';

const ATHLETE = toAthleteId('athlete-a');

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const blocks: readonly WorkoutBlock[] = [
  { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
];

const record = (name = 'Sweet spot'): WorkoutRecord => ({
  id: workoutId('w1'),
  createdBy: ATHLETE,
  name,
  workout: { name, blocks },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
});

/**
 * ⚠️ **The `as TrainerSnapshot` this used to carry is gone, and its removal is
 * a finding rather than tidying** (#362). `canSimulate` was already in this
 * literal before `TrainerSnapshot` had the field — the assertion suppressed the
 * excess-property check, so a fixture describing a field the type did not have
 * compiled silently. Giving the snapshot its real field made the assertion
 * unnecessary, which is what `@typescript-eslint/no-unnecessary-type-assertion`
 * then said out loud.
 */
const trainer = (overrides: Partial<TrainerSnapshot> = {}): TrainerSnapshot => ({
  paired: true,
  controllable: true,
  controlChoice: { kind: 'none' },
  canSetPower: true,
  canSimulate: false,
  powerRange: undefined,
  hasControl: true,
  target: { kind: 'none' },
  requested: undefined,
  lost: undefined,
  refusal: undefined,
  releaseFault: undefined,
  easedOffTo: undefined,
  ergRescue: undefined,
  ergHeld: undefined,
  ...overrides,
});

const running = (overrides: Partial<RideWorkoutSnapshot> = {}): RideWorkoutSnapshot => ({
  name: 'Sweet spot',
  status: 'running',
  elapsedSeconds: 120,
  totalSeconds: 600,
  holdingWatts: 150,
  nowRiding: '10 min at 60%',
  fault: undefined,
  rescue: undefined,
  timeline: expandWorkout({ name: 'Sweet spot', blocks }),
  ...overrides,
});

async function render(props: Partial<Parameters<typeof WorkoutPanel>[0]> = {}) {
  const view = await mount(
    <WorkoutPanel
      trainer={trainer()}
      workout={undefined}
      port={workoutStub(ATHLETE, [record()])}
      thresholdPower={watts(250)}
      onStart={() => undefined}
      onEnd={() => undefined}
      {...props}
    />,
  );
  await settle();
  mounted = view;
  return view;
}

function buttonSaying(root: ParentNode, text: string): HTMLElement | undefined {
  return queryAll<HTMLButtonElement>(root, 'button').find((button) =>
    (button.textContent ?? '').includes(text),
  );
}

describe('what the panel will not offer', () => {
  it('renders nothing at all with no controllable trainer', async () => {
    const view = await render({ trainer: trainer({ controllable: false }) });
    expect(view.container.textContent).toBe('');
  });

  it('offers Ride without control, under the sentence saying what Ride does to the trainer — #3616', async () => {
    // ⚠️ This case asserted "Ask the trainer for control first" and no Ride
    // until #3616: the owner's ruling of 2026-12-01 is that the workout's Ride
    // asks for control itself, as the game's has since #503. The silent failure
    // it guarded — a workout whose clock runs against a trainer refusing every
    // target — is now refused in the controller (`rideWorkout` starts nothing
    // unless control is granted; `controller.test.ts` §"#3616"), and what makes
    // the press the rider's own request is the sentence before it.
    const view = await render({ trainer: trainer({ hasControl: false }) });
    expect(view.container.textContent).not.toContain('Ask the trainer for control first');
    const promise = queryAll(view.container, '[data-oyl-kept-visible]').find(
      (each) => each.textContent === WORKOUT_TRAINER_PROMISE,
    );
    expect(promise, 'the promise, kept on the screen').toBeDefined();
    expect(buttonSaying(view.container, 'Ride Sweet spot')).toBeDefined();
  });

  it('refuses without a threshold rather than substituting one', async () => {
    // A workout's targets are shares of threshold, so a default would put a
    // made-up number on a trainer.
    const view = await render({ thresholdPower: undefined });
    expect(view.container.textContent).toContain('Set your threshold power');
    expect(buttonSaying(view.container, 'Ride ')).toBeUndefined();
  });

  it('says so when nothing is saved', async () => {
    const view = await render({ port: workoutStub(ATHLETE) });
    expect(view.container.textContent).toContain('No workouts saved on this device yet');
  });

  it('still offers the ride when the library cannot be read', async () => {
    const stub = workoutStub(ATHLETE, [record()]);
    stub.failNextList();
    const view = await render({ port: stub });
    expect(view.container.textContent).toContain('You can still ride without one');
  });
});

describe('starting one', () => {
  it('names the workout on its own button, and hands the record back', async () => {
    const started: string[] = [];
    const view = await render({
      onStart: (chosen) => {
        started.push(chosen.name);
      },
    });
    await activateWithKeyboard(buttonSaying(view.container, 'Ride Sweet spot') as HTMLElement);
    expect(started).toEqual(['Sweet spot']);
  });

  it('describes each workout before a rider commits to it', async () => {
    const view = await render();
    expect(view.container.textContent).toContain('10 min at 60%');
  });
});

describe('one press, and where it starts — #3616', () => {
  const withWarmUp = (): WorkoutRecord => ({
    ...record('Openers'),
    workout: {
      name: 'Openers',
      blocks: [
        {
          kind: 'ramp',
          seconds: seconds(600),
          from: thresholdShare(0.45),
          to: thresholdShare(0.7),
          label: 'Warm-up',
        },
        { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.9), label: 'Tempo' },
        { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5), label: 'Cool-down' },
      ],
    },
  });

  /** Open *Start later in it* as a rider does, by its summary; nothing is in it closed. */
  async function openStartLater(root: ParentNode): Promise<void> {
    const details = root.querySelector<HTMLDetailsElement>('[data-oyl-start-at]');
    expect(details?.querySelector('select'), 'nothing inside while closed').toBeNull();
    await activateWithKeyboard(details?.querySelector('summary') as HTMLElement);
    await settle();
  }

  /** A press the test answers when it chooses, as a trainer asked for control does. */
  function heldPress() {
    const pressed: { name: string; choices: unknown }[] = [];
    let answer: (() => void) | undefined;
    return {
      pressed,
      answer: () => answer?.(),
      onStart: (chosen: WorkoutRecord, choices: unknown) => {
        pressed.push({ name: chosen.name, choices });
        return new Promise<void>((resolve) => {
          answer = resolve;
        });
      },
    };
  }

  it('says it is asking the trainer while the press is answered, and ignores a second press', async () => {
    const held = heldPress();
    const view = await render({ trainer: trainer({ hasControl: false }), onStart: held.onStart });
    const ride = buttonSaying(view.container, 'Ride Sweet spot') as HTMLElement;
    await activateWithKeyboard(ride);
    expect(view.container.textContent).toContain(ASKING_FOR_CONTROL);
    await activateWithKeyboard(ride);
    expect(held.pressed).toHaveLength(1);
    held.answer();
    await settle();
    expect(view.container.textContent).not.toContain(ASKING_FOR_CONTROL);
    // Answered, a press is a press again.
    await activateWithKeyboard(ride);
    expect(held.pressed).toHaveLength(2);
  });

  it('does not say it is asking when control is already held', async () => {
    const held = heldPress();
    const view = await render({ onStart: held.onStart });
    await activateWithKeyboard(buttonSaying(view.container, 'Ride Sweet spot') as HTMLElement);
    expect(held.pressed).toHaveLength(1);
    expect(view.container.textContent).not.toContain(ASKING_FOR_CONTROL);
  });

  it('offers Skip warm-up beside Ride, which starts at the second step', async () => {
    const started: unknown[] = [];
    const view = await render({
      port: workoutStub(ATHLETE, [withWarmUp()]),
      onStart: (_, choices) => {
        started.push(choices);
      },
    });
    await activateWithKeyboard(buttonSaying(view.container, 'Skip warm-up') as HTMLElement);
    expect(started).toEqual([{ startAt: 600 }]);
  });

  it('offers no Skip warm-up for a workout that does not open with one', async () => {
    const view = await render();
    expect(buttonSaying(view.container, 'Skip warm-up')).toBeUndefined();
  });

  it('starts at a step chosen under Start later in it', async () => {
    const started: unknown[] = [];
    const view = await render({
      port: workoutStub(ATHLETE, [withWarmUp()]),
      onStart: (_, choices) => {
        started.push(choices);
      },
    });
    await openStartLater(view.container);
    const select = view.container.querySelector<HTMLSelectElement>('[data-oyl-start-at] select');
    expect([...(select?.options ?? [])].map((option) => option.textContent)).toEqual([
      'Step 2: Tempo, 10:00 in',
      'Step 3: Cool-down, 20:00 in',
      'A time into it',
    ]);
    await chooseOption(select as HTMLSelectElement, '1200');
    await activateWithKeyboard(buttonSaying(view.container, 'Ride from 20:00') as HTMLElement);
    expect(started).toEqual([{ startAt: 1200 }]);
  });

  it('starts at a time typed in minutes, and offers no Ride for one outside the workout', async () => {
    const started: unknown[] = [];
    const view = await render({
      port: workoutStub(ATHLETE, [withWarmUp()]),
      onStart: (_, choices) => {
        started.push(choices);
      },
    });
    await openStartLater(view.container);
    const select = view.container.querySelector<HTMLSelectElement>('[data-oyl-start-at] select');
    await chooseOption(select as HTMLSelectElement, 'time');
    const minutes = view.container.querySelector<HTMLInputElement>('[data-oyl-start-at] input');
    // 25 minutes long: minute 25 is its end.
    await typeInto(minutes as HTMLInputElement, '25');
    expect(buttonSaying(view.container, 'Ride from')).toBeUndefined();
    expect(view.container.textContent).toContain('Type whole minutes, from 0 to 24.');
    await typeInto(minutes as HTMLInputElement, '12');
    await activateWithKeyboard(buttonSaying(view.container, 'Ride from 12:00') as HTMLElement);
    expect(started).toEqual([{ startAt: 720 }]);
  });

  it('carries the re-plan choice into a start later in the workout', async () => {
    const started: unknown[] = [];
    const view = await render({
      replansAvailable: true,
      port: workoutStub(ATHLETE, [withWarmUp()]),
      onStart: (_, choices) => {
        started.push(choices);
      },
    });
    const replanSwitch = queryAll<HTMLInputElement>(view.container, 'input[role="switch"]')[0];
    await activateWithKeyboard(replanSwitch as HTMLElement);
    await activateWithKeyboard(buttonSaying(view.container, 'Skip warm-up') as HTMLElement);
    expect(started).toEqual([{ replans: true, startAt: 600 }]);
  });
});

describe('the workout’s sounds, as Settings left them — #3663', () => {
  it('plays the block notes and no tone with only the master on, chosen after the panel mounted', async () => {
    const values = new Map<string, string>();
    const store: PreferenceStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
    const output = recordingOutput();
    const twoBlocks: readonly WorkoutBlock[] = [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.95) },
    ];
    const timeline = expandWorkout({ name: 'Sweet spot', blocks: twoBlocks });
    const panel = (workout: RideWorkoutSnapshot | undefined, power: number) => (
      <WorkoutPanel
        trainer={trainer()}
        workout={workout}
        port={workoutStub(ATHLETE, [record()])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
        power={power}
        sounds={output}
        announcements={store}
      />
    );
    const view = await render({ sounds: output, announcements: store, power: 150 });
    // The rider turns sounds on in Settings while this panel is mounted, and
    // touches nothing else: the defaults of the tone and the block notes.
    writeCuePreference(store, { ...DEFAULT_CUES, enabled: true });
    await act(async () => {
      buttonSaying(view.container, 'Ride Sweet spot')?.click();
      await Promise.resolve();
    });
    expect(output.calls).toEqual([{ kind: 'resume' }]);
    await view.rerender(panel(running({ elapsedSeconds: 30, timeline }), 150));
    await view.rerender(panel(running({ elapsedSeconds: 31, timeline }), 190));
    await view.rerender(
      panel(running({ elapsedSeconds: 600, nowRiding: '5 min at 95%', timeline }), 230),
    );
    await settle();
    expect(output.calls.filter((call) => call.kind === 'playCue')).toEqual([
      expect.objectContaining({ cue: 'interval' }),
    ]);
    expect(output.count('startTone')).toBe(0);
    expect(output.count('setTone')).toBe(0);
  });
});

/**
 * #3664 — the countdown's three notes, driven through the real panel with a
 * fake audio port: snapshots at 4 Hz, as the controller hands them over.
 */
describe('the countdown’s notes before a block changes — #3664', () => {
  const twoBlocks: readonly WorkoutBlock[] = [
    { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
    { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.95) },
  ];
  const timeline = expandWorkout({ name: 'Sweet spot', blocks: twoBlocks });

  async function riding(choice = { ...DEFAULT_CUES, enabled: true }) {
    const values = new Map<string, string>();
    const store: PreferenceStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    };
    writeCuePreference(store, choice);
    const output = recordingOutput();
    const view = await render({ sounds: output, announcements: store, power: 150 });
    await act(async () => {
      buttonSaying(view.container, 'Ride Sweet spot')?.click();
      await Promise.resolve();
    });
    const at = async (
      elapsedSeconds: number,
      overrides: Partial<RideWorkoutSnapshot> = {},
      control = true,
    ): Promise<void> => {
      await view.rerender(
        <WorkoutPanel
          trainer={trainer({ hasControl: control })}
          workout={running({
            elapsedSeconds,
            timeline,
            nowRiding: elapsedSeconds >= 600 ? '5 min at 95%' : '10 min at 60%',
            ...overrides,
          })}
          port={workoutStub(ATHLETE, [record()])}
          thresholdPower={watts(250)}
          onStart={() => undefined}
          onEnd={() => undefined}
          power={150}
          sounds={output}
          announcements={store}
        />,
      );
    };
    const played = (): readonly string[] =>
      output.calls.flatMap((call) => (call.kind === 'playCue' ? [call.cue] : []));
    return { at, played, view, output, store };
  }

  /** Every quarter second from `from` to `to`, elapsed. */
  const quarters = (from: number, to: number): number[] =>
    Array.from({ length: Math.round((to - from) * 4) + 1 }, (_, index) => from + index / 4);

  it('plays exactly three notes and then the block notes, at 4 Hz through the change', async () => {
    const { at, played } = await riding();
    for (const elapsed of quarters(594, 601)) {
      await at(elapsed);
    }
    await settle();
    expect(played()).toEqual(['countdown', 'countdown', 'countdown', 'interval']);
  });

  it('plays nothing more once paused at 2 s left, and "1" once on resuming', async () => {
    const { at, played } = await riding();
    for (const elapsed of quarters(596.5, 598)) {
      await at(elapsed);
    }
    expect(played()).toEqual(['countdown', 'countdown']);
    // Paused at 598 (2 s left) for a while: its clock stands still.
    for (let frame = 0; frame < 8; frame += 1) {
      await at(598, { status: 'paused' });
    }
    expect(played()).toEqual(['countdown', 'countdown']);
    // Resumed: "2" again is not played twice; "1" is, once.
    for (const elapsed of quarters(598, 599.75)) {
      await at(elapsed);
    }
    expect(played()).toEqual(['countdown', 'countdown', 'countdown']);
  });

  it('plays nothing more once the workout ends or the trainer is lost inside the last three seconds', async () => {
    const ended = await riding();
    await ended.at(597.5);
    await ended.at(598.25, { status: 'finished' });
    await ended.at(599.25, { status: 'finished' });
    expect(ended.played()).toEqual(['countdown']);
    mounted?.unmount();
    mounted = undefined;

    const lost = await riding();
    await lost.at(597.5);
    await lost.at(598.25, {}, false);
    await lost.at(599.25, {}, false);
    expect(lost.played()).toEqual(['countdown']);
  });

  it('plays one note, not three, over a gap from 3.2 s left to 0.8 s left', async () => {
    const { at, played } = await riding();
    await at(596.8);
    await at(599.2);
    expect(played()).toEqual(['countdown']);
  });

  it('plays three notes again when a later workout reaches the same boundary in one mount', async () => {
    const { at, played, view, output, store } = await riding();
    for (const elapsed of quarters(596, 601)) {
      await at(elapsed);
    }
    // The rider ends the workout after the change, then rides the plan again.
    await view.rerender(
      <WorkoutPanel
        trainer={trainer({ hasControl: true })}
        workout={undefined}
        port={workoutStub(ATHLETE, [record()])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
        power={150}
        sounds={output}
        announcements={store}
      />,
    );
    await act(async () => {
      buttonSaying(view.container, 'Ride Sweet spot')?.click();
      await Promise.resolve();
    });
    for (const elapsed of quarters(596, 601)) {
      await at(elapsed);
    }
    await settle();
    expect(played().filter((cue) => cue === 'countdown')).toHaveLength(6);
  });

  it('plays no countdown with its switch off, and the block notes still', async () => {
    const { at, played } = await riding({ ...DEFAULT_CUES, enabled: true, countdown: false });
    for (const elapsed of quarters(596, 601)) {
      await at(elapsed);
    }
    await settle();
    expect(played()).toEqual(['interval']);
  });
});

describe('while one is running', () => {
  it('reports the block, the clock and what the trainer confirmed', async () => {
    const view = await render({ workout: running() });
    const text = view.container.textContent ?? '';
    expect(text).toContain('Riding');
    expect(text).toContain('2 min of 10 min');
    expect(text).toContain('10 min at 60%');
    expect(text).toContain('Holding 150 W');
  });

  it('says why the trainer holds more than the block asks, when the target was raised — #1305', async () => {
    const view = await render({
      workout: running({ holdingWatts: 100, raisedFromWatts: 75, nowRiding: '10 min at 30%' }),
    });
    const text = view.container.textContent ?? '';
    expect(text).toContain(
      'Holding 100 W. This block asks for 75 W, which is less than the lowest target this trainer accepts.',
    );
  });

  it('says nothing about a raise when the workout’s own number was written — #1305', async () => {
    const view = await render({ workout: running() });
    const text = view.container.textContent ?? '';
    expect(text).toContain('Holding 150 W.');
    expect(text).not.toContain('This block asks for');
  });

  it('says the trainer has not confirmed rather than quoting a number it has not', async () => {
    // ⚠️ `TrainerPanel.tsx`'s rule, applied here: the word "Holding" is the
    // guarantee, and it may not appear before the machine has answered.
    const view = await render({ workout: running({ holdingWatts: undefined }) });
    const text = view.container.textContent ?? '';
    expect(text).toContain('has not confirmed a target yet');
    expect(text).not.toContain('Holding');
  });

  it('does not say "Holding" once the link is lost — #605 review', async () => {
    // `holdingWatts` is the writer's last acknowledged write and outlives a
    // lost link; with control gone this app cannot say what the machine holds.
    const view = await render({
      workout: running(),
      trainer: trainer({
        hasControl: false,
        lost: 'link-lost',
        target: { kind: 'unknown', attempted: watts(150) } as TrainerSnapshot['target'],
      }),
    });
    const text = view.container.querySelector('section')?.textContent ?? '';
    expect(text).toContain('The trainer was last set to 150 W.');
    expect(text).not.toContain('Holding');
  });

  it('tells a paused rider it will pick up, not that it stopped', async () => {
    // A paused workout keeps every offset. Telling a rider it stopped would
    // invite them to restart a session they have not lost.
    const view = await render({ workout: running({ status: 'paused' }) });
    const text = view.container.textContent ?? '';
    expect(text).toContain('pick up where you left off');
    expect(text).not.toContain('Stopped');
  });

  it('surfaces a refused write without ending the workout', async () => {
    const view = await render({
      workout: running({ fault: 'The trainer refused that target.' }),
    });
    expect(view.container.textContent).toContain('The trainer refused that target');
    expect(buttonSaying(view.container, 'End workout')).toBeDefined();
  });

  it('says where a workout carried across a trainer reconnect stands, under End workout — #2669', async () => {
    const said = {
      reconnecting: 'Trainer disconnected. Reconnecting…',
      pedal: 'Trainer reconnected. Start pedalling and the workout carries on',
      refused: 'it would not give control back',
      resumed: 'Trainer reconnected, workout resumed.',
    } as const;
    for (const carryOn of ['reconnecting', 'pedal', 'refused', 'resumed'] as const) {
      const view = await render({ workout: running({ carryOn }) });
      const text = view.container.textContent ?? '';
      expect(text).toContain(said[carryOn]);
      const end = buttonSaying(view.container, 'End workout');
      expect(end, 'no way to end the workout').toBeDefined();
      const notice = [...view.container.querySelectorAll('.oyl-status')].find((each) =>
        (each.textContent ?? '').includes(said[carryOn]),
      );
      expect(
        end !== undefined &&
          notice !== undefined &&
          (end.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        'the notice is not after End workout',
      ).toBe(true);
      view.unmount();
      mounted = undefined;
    }
  });

  it('says nothing about a reconnect when no trainer has dropped', async () => {
    const view = await render({ workout: running() });
    expect(view.container.textContent).not.toContain('Trainer reconnected');
    expect(view.container.textContent).not.toContain('Reconnecting');
  });

  it('offers a way out', async () => {
    let ended = 0;
    const view = await render({
      workout: running(),
      onEnd: () => {
        ended += 1;
      },
    });
    await activateWithKeyboard(buttonSaying(view.container, 'End workout') as HTMLElement);
    expect(ended).toBe(1);
  });

  it('does not offer the library while one is running', async () => {
    const view = await render({ workout: running() });
    expect(buttonSaying(view.container, 'Ride Sweet spot')).toBeUndefined();
  });
});

describe('why the target is eased — #585', () => {
  /**
   * The rescue's own steps, from the real latch rather than typed here, so
   * the sentences asserted are the ones `erg-safety.ts` actually produces.
   */
  function rescueSteps(): { stalled: WorkoutRescue; silent: WorkoutRescue } {
    const rescue = createErgRescue();
    const stall = [
      { at: seconds(4), cadence: revolutionsPerMinute(30) },
      { at: seconds(10), cadence: revolutionsPerMinute(4) },
    ];
    const stalled = rescue.judge(stall, seconds(10));
    const silent = rescue.judge(stall, seconds(10 + TREND_WINDOW + 1));
    if (stalled.kind === 'full' || silent.kind === 'full') throw new Error('expected a rescue');
    return { stalled, silent };
  }

  /**
   * The panel's own section. ⚠️ Not the container: the ride's one announcement
   * region is rendered first inside it and says the stall too, so a
   * container-wide "does not contain" would read the region's LAST sentence.
   */
  const shown = (root: ParentNode): string => {
    const section = root.querySelector('section');
    if (section === null) return '';
    // ⚠️ Since #605 the way back and the way out sit in a CLOSED `<details>`
    // under the sentence, and `textContent` reads a closed disclosure's body
    // as though it were on screen. What is SHOWN is the summary alone, so a
    // closed disclosure is read as its summary here (#605's review).
    const copy = section.cloneNode(true) as HTMLElement;
    for (const details of queryAll<HTMLDetailsElement>(copy, 'details')) {
      if (details.open) continue;
      for (const child of [...details.children]) {
        if (child.tagName !== 'SUMMARY') child.remove();
      }
    }
    return copy.textContent ?? '';
  };

  /** What the rider reads once they open *How the target comes back*. */
  const disclosed = (root: ParentNode): string =>
    root.querySelector('section details')?.textContent ?? '';

  const easedNotice = (root: ParentNode) =>
    queryAll<HTMLElement>(root, '*').find((element) =>
      (element.textContent ?? '').startsWith('Eased'),
    );

  it('says the stall, then the silent sensor, then nothing once the target is back', async () => {
    const { stalled, silent } = rescueSteps();
    expect(silent.reason).toBe(CADENCE_SILENT_REASON);

    const view = await render({ workout: running() });
    expect(shown(view.container)).not.toContain('Eased');

    await view.rerender(
      <WorkoutPanel
        trainer={trainer()}
        workout={running({ rescue: stalled })}
        port={workoutStub(ATHLETE, [record()])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
      />,
    );
    let text = shown(view.container);
    expect(text).toContain(stalled.reason);
    // The floor's way back is two steps, and the way out is the panel's button
    // — both behind the disclosure since #605, so NOT shown until it is opened.
    expect(text).not.toContain('steps up to a lighter target first');
    expect(text).not.toContain('Press End workout and save to leave it.');
    expect(disclosed(view.container)).toContain('steps up to a lighter target first');
    expect(disclosed(view.container)).toContain('Press End workout and save to leave it.');
    expect(easedNotice(view.container)).toBeDefined();

    await view.rerender(
      <WorkoutPanel
        trainer={trainer()}
        workout={running({ rescue: silent })}
        port={workoutStub(ATHLETE, [record()])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
      />,
    );
    text = shown(view.container);
    expect(text).toContain(CADENCE_SILENT_REASON);
    expect(text).not.toContain(stalled.reason);

    await view.rerender(
      <WorkoutPanel
        trainer={trainer()}
        workout={running({ rescue: undefined })}
        port={workoutStub(ATHLETE, [record()])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
      />,
    );
    expect(shown(view.container)).not.toContain('Eased');
    expect(shown(view.container)).not.toContain(CADENCE_SILENT_REASON);
  });
});

describe('what a stalled rider sees first — #605', () => {
  const STALLED: WorkoutRescue = {
    kind: 'floor',
    reason: 'Pedalling has stopped, so the target has been dropped to the trainer’s lowest.',
  };

  it('shows ONE sentence, with the way back and the way out behind a closed disclosure', async () => {
    const view = await render({ workout: running({ rescue: STALLED }) });
    const sentence = view.container.querySelector('section .oyl-status__sentence');
    expect(sentence?.textContent).toBe(`Eased: ${STALLED.reason}`);
    const details = view.container.querySelector('section .oyl-status details');
    expect(details).not.toBeNull();
    expect((details as HTMLDetailsElement).open).toBe(false);
    expect(details?.textContent).toContain('Press End workout and save to leave it.');
  });

  it('puts End workout before the notice, and the reading after both', async () => {
    const view = await render({ workout: running({ rescue: STALLED }) });
    const section = view.container.querySelector('section');
    const end = buttonSaying(section ?? view.container, 'End workout');
    const notice = section?.querySelector('.oyl-status');
    const holding = queryAll<HTMLElement>(section ?? view.container, 'p').find((each) =>
      (each.textContent ?? '').startsWith('Holding'),
    );
    if (end === undefined || notice === null || notice === undefined || holding === undefined) {
      throw new Error('the running section is missing a part');
    }
    const follows = (a: Node, b: Node): boolean =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(end, notice)).toBe(true);
    expect(follows(notice, holding)).toBe(true);
  });
});

describe('a workout ridden to its end — #3669', () => {
  const DONE = { ridden: 1, cutShort: 0, skipped: 0, eased: 0, of: 1 };
  const card = (root: Element): Element | null => root.querySelector('[data-oyl-workout-done]');

  it('puts the complete card after End workout, and draws no Now card and no band', async () => {
    const view = await render({
      workout: running({
        status: 'finished',
        elapsedSeconds: 600,
        nowRiding: undefined,
        done: DONE,
      }),
    });
    const end = buttonSaying(view.container, 'End workout');
    const done = card(view.container);
    if (end === undefined || done === null) throw new Error('the finished section lacks a part');
    expect(
      (end.compareDocumentPosition(done) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      'the card is before the control',
    ).toBe(true);
    expect(view.container.querySelector('[data-oyl-workout-now]')).toBeNull();
    expect(view.container.querySelector('[data-oyl-target-band]')).toBeNull();
  });

  it.each(['running', 'paused'] as const)('draws no card while %s', async (status) => {
    const view = await render({ workout: running({ status }) });
    expect(card(view.container)).toBeNull();
    expect(view.container.querySelector('[data-oyl-workout-now]')).not.toBeNull();
  });

  // A workout the rider ENDS is `threshold-end.store.test.tsx` §"#3669": what
  // decides it is what the real controller publishes, which no prop here can say.
});

describe('what a workout puts under More, so its own card stays on the screen — #4589', () => {
  const VENDOR: Partial<TrainerSnapshot> = {
    controlChoice: {
      kind: 'fitness-machine',
      service: '00001826-0000-1000-8000-00805f9b34fb',
      controlPoint: '00002ad9-0000-1000-8000-00805f9b34fb',
      vendorAlsoPresent: true,
    },
  };

  const soundsOn = (): PreferenceStorage => {
    const storage = new Map<string, string>();
    const kept: PreferenceStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        storage.set(key, value);
      },
    };
    writeCuePreference(kept, { ...DEFAULT_CUES, enabled: true });
    return kept;
  };

  const moreOf = (root: ParentNode): HTMLDetailsElement | null =>
    root.querySelector<HTMLDetailsElement>('[data-oyl-workout-more]');

  it('the sounds and the control-point sentence are one press away, and Switch ERG off is never put away', async () => {
    const view = await render({
      announcements: soundsOn(),
      sounds: recordingOutput(),
      trainer: trainer(VENDOR),
      workout: running({ ergSwitch: 'on' }),
      onErgSwitch: () => undefined,
      onEndAndSave: () => undefined,
    });
    const ergOff = buttonSaying(view.container, 'Switch ERG off');
    expect(ergOff, 'Switch ERG off').toBeDefined();
    expect(ergOff?.closest('details')).toBeNull();
    expect(buttonSaying(view.container, 'Mute sounds')).toBeUndefined();
    expect(view.container.textContent).not.toContain('manufacturer’s own control point');

    const more = moreOf(view.container);
    if (more === null) throw new Error('no More');
    more.open = true;
    more.dispatchEvent(new Event('toggle'));
    await settle();
    expect(buttonSaying(more, 'Mute sounds')).toBeDefined();
    expect(more.querySelector('input[type="range"]')).not.toBeNull();
    expect(more.textContent).toContain('manufacturer’s own control point');
    // Last, away from where a rider muting a sound is about to press.
    expect(queryAll<HTMLButtonElement>(more, 'button').at(-1)?.textContent).toBe(
      'Keep riding without the workout',
    );
  });

  it('says nothing of a mute with the ride’s sounds off: there is none to undo there — #4685', async () => {
    const storage = soundsOn();
    writeMasterMuted(storage, true);
    const props = { sounds: recordingOutput(), workout: running(), onEndAndSave: () => undefined };
    const on = await render({ ...props, announcements: storage });
    expect(moreOf(on.container)?.textContent).toBe('More · Sounds muted');
    on.unmount();
    writeCuePreference(storage, { ...DEFAULT_CUES, enabled: false });
    const off = await render({ ...props, announcements: storage });
    expect(moreOf(off.container)?.textContent).toBe('More');
  });

  it('is there for the sounds alone, and not at all with nothing to put in it', async () => {
    // A threshold test's effort offers no *Keep riding without the workout*;
    // the mute must still be on the ride (WCAG 2.2 SC 1.4.2).
    const view = await render({
      announcements: soundsOn(),
      sounds: recordingOutput(),
      workout: running(),
    });
    expect(moreOf(view.container)).not.toBeNull();
    view.unmount();
    const silent = await render({ workout: running() });
    expect(moreOf(silent.container)).toBeNull();
  });
});

describe('the Now card, in #605’s order — #3658', () => {
  it('comes after End workout and the notices, and before the band', async () => {
    const storage = new Map<string, string>();
    const announcements = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    };
    writeCuePreference(announcements, { ...DEFAULT_CUES, enabled: true });
    const view = await render({
      announcements,
      sounds: recordingOutput(),
      workout: running({
        fault: 'The trainer did not accept the last target.',
        thresholdWatts: 250,
        hasControl: true,
        targetConfirmed: true,
        live: { power: 150, heartRate: undefined, cadence: 90 },
      }),
    });
    const section = view.container.querySelector('section');
    const end = buttonSaying(section ?? view.container, 'End workout');
    const notice = section?.querySelector('.oyl-status');
    const card = section?.querySelector('[data-oyl-workout-now]');
    const band = section?.querySelector('[data-oyl-target-band]');
    if (
      end === undefined ||
      notice === null ||
      notice === undefined ||
      card === null ||
      card === undefined ||
      band === null ||
      band === undefined
    ) {
      throw new Error('the running section is missing a part');
    }
    const follows = (a: Node, b: Node): boolean =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(end, notice)).toBe(true);
    expect(follows(notice, card)).toBe(true);
    // #4589: the sounds a rider turned on are under *More*, not in the column.
    expect(section?.querySelector('[role="group"][aria-label="Sounds"]')).toBeNull();
    expect(follows(card, band)).toBe(true);
    // Every sentence the section read before is in the card.
    expect(card.textContent).toContain('Now: 10 min at 60%');
    expect(card.textContent).toContain('Holding 150 W.');
    expect(card.textContent).toContain('Riding — 2 min of 10 min');
  });
});

describe('the running workout as a picture is not this panel’s — #1307', () => {
  it('draws no graph: the Ride screen draws it, in a group after this one', async () => {
    // `views/RideView.test.tsx` §"#1307" holds where it IS drawn. Here: the
    // panel keeps every sentence it had and holds no picture, so nothing
    // stands between *End workout* and the sentences under it.
    const view = await render({ workout: running() });
    const text = view.container.textContent ?? '';
    expect(text).toContain('Now: 10 min at 60%');
    expect(text).toContain('Holding 150 W.');
    expect(view.container.querySelector('[data-oyl-workout-graph]')).toBeNull();
    // #1434: the one picture here is the block's target band, and it is
    // after every sentence the panel had.
    const images = [...view.container.querySelectorAll('[role="img"]')];
    expect(images).toHaveLength(1);
    expect(images[0]?.closest('[data-oyl-target-band]')).not.toBeNull();
    const holding = [...view.container.querySelectorAll('p')].find((each) =>
      each.textContent?.startsWith('Holding 150 W.'),
    );
    expect(holding).toBeDefined();
    expect(
      (holding?.compareDocumentPosition(images[0] as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe('re-plans during the ride — #1244', () => {
  const SENTENCE =
    'Next block shortened by 2 minutes, because your heart rate stayed above the range you chose.';
  const waiting = (overrides: Partial<NonNullable<RideWorkoutSnapshot['replan']>> = {}) =>
    running({
      replan: {
        waiting: { revision: 1, sentence: SENTENCE },
        kept: false,
        notice: undefined,
        ...overrides,
      },
    });
  const theSwitch = (root: ParentNode): HTMLInputElement | undefined =>
    queryAll<HTMLInputElement>(root, 'input[role="switch"]')[0];

  describe('the per-ride switch', () => {
    it('is not shown where no re-plan could happen', async () => {
      const view = await render();
      expect(theSwitch(view.container)).toBeUndefined();
      expect(view.container.textContent).not.toContain('instance');
    });

    /** The disclosure's sentences as the panel shows them, in order. */
    const shownDisclosure = (root: ParentNode): readonly string[] =>
      queryAll(root, '[data-oyl-replan-disclosure] p').map((each) => each.textContent ?? '');

    it('is shown, off, named as the owner named it, with #1245’s whole disclosure under it', async () => {
      const view = await render({ replansAvailable: true });
      const input = theSwitch(view.container);
      expect(input?.checked).toBe(false);
      expect(input?.closest('label')?.textContent).toBe('Re-plan during the ride');
      expect(REPLAN_SWITCH_LABEL).toBe('Re-plan during the ride');
      // Every sentence of `replanDisclosure()`, in its order, BEFORE the
      // switch is on — the same strings the privacy policy is held to.
      const disclosure = replanDisclosure();
      expect(shownDisclosure(view.container)).toEqual(replanDisclosureSentences(disclosure));
      expect(shownDisclosure(view.container)).toHaveLength(9);
    });

    it('describes the switch by the headline, and hides none of it behind a disclosure widget', async () => {
      const view = await render({ replansAvailable: true });
      const input = theSwitch(view.container);
      const described = view.container.querySelector(
        `#${input?.getAttribute('aria-describedby') ?? ''}`,
      );
      expect(described?.textContent).toBe(replanDisclosure().headline);
      const block = view.container.querySelector('[data-oyl-replan-disclosure]');
      expect(block?.closest('details')).toBeNull();
      // There BEFORE the switch is on: not hidden, and nothing in it hidden.
      expect(theSwitch(view.container)?.checked).toBe(false);
      expect(block?.closest('[hidden], [aria-hidden="true"]')).toBeNull();
      expect(block?.querySelector('details, [hidden], [aria-hidden="true"]')).toBeNull();
      // After the switch, so a rider reads on from the control.
      expect(
        (input as HTMLElement).compareDocumentPosition(block as Element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('stops saying "This is off" once it is on, and keeps every other sentence', async () => {
      const view = await render({ replansAvailable: true });
      const disclosure = replanDisclosure();
      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      expect(theSwitch(view.container)?.checked).toBe(true);
      expect(shownDisclosure(view.container)).toEqual(
        replanDisclosureSentences(disclosure).filter((each) => each !== disclosure.offUntilOn),
      );
      expect(view.container.textContent).not.toContain('This is off');
      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      expect(view.container.textContent).toContain(disclosure.offUntilOn);
    });

    it('shows none of the disclosure where there is no switch', async () => {
      const view = await render();
      expect(shownDisclosure(view.container)).toEqual([]);
    });

    it('comes BEFORE the workouts, with the headline; the other eight sentences come after them — #1329', async () => {
      const view = await render({ replansAvailable: true });
      const ride = buttonSaying(view.container, 'Ride Sweet spot') as HTMLElement;
      const input = theSwitch(view.container) as HTMLElement;
      const follows = (a: Element, b: Element) =>
        (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      expect(follows(input, ride)).toBe(true);
      const headline = view.container.querySelector('#oyl-replan-disclosure-headline') as Element;
      expect(follows(input, headline)).toBe(true);
      expect(follows(headline, ride)).toBe(true);
      const rest = queryAll(view.container, '[data-oyl-replan-disclosure="rest"] p');
      expect(rest).toHaveLength(8);
      expect(follows(ride, rest[0] as Element)).toBe(true);
    });

    it('is not shown where no workout can be started', async () => {
      // #3616: a trainer that has not granted control is no longer such a
      // place — the workout's Ride asks for control — so the switch is there.
      const noControl = await render({
        replansAvailable: true,
        trainer: trainer({ hasControl: false }),
      });
      expect(theSwitch(noControl.container)).toBeDefined();
      noControl.unmount();
      const noWorkouts = await render({ replansAvailable: true, port: workoutStub(ATHLETE) });
      expect(theSwitch(noWorkouts.container)).toBeUndefined();
      noWorkouts.unmount();
      const noThreshold = await render({ replansAvailable: true, thresholdPower: undefined });
      expect(theSwitch(noThreshold.container)).toBeUndefined();
    });

    it('starts a workout with re-plans off unless the rider turned it on', async () => {
      const started: unknown[] = [];
      const view = await render({
        replansAvailable: true,
        onStart: (_, choices) => {
          started.push(choices);
        },
      });
      await activateWithKeyboard(buttonSaying(view.container, 'Ride Sweet spot') as HTMLElement);
      expect(started).toEqual([{}]);

      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      expect(theSwitch(view.container)?.checked).toBe(true);
      // #1329: on, the button reads "Ride, with re-plans", the name after it.
      await activateWithKeyboard(
        buttonSaying(view.container, `${RIDE_WITH_REPLANS}: Sweet spot`) as HTMLElement,
      );
      expect(started).toEqual([{}, { replans: true }]);
    });

    it('is off again for the next workout: a choice is for one ride', async () => {
      const props = {
        trainer: trainer(),
        port: workoutStub(ATHLETE, [record()]),
        thresholdPower: watts(250),
        onStart: () => undefined,
        onEnd: () => undefined,
        replansAvailable: true,
      };
      const view = await render(props);
      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      expect(theSwitch(view.container)?.checked).toBe(true);
      await view.rerender(<WorkoutPanel {...props} workout={running()} />);
      await settle();
      expect(theSwitch(view.container)).toBeUndefined();
      await view.rerender(<WorkoutPanel {...props} workout={undefined} />);
      await settle();
      expect(theSwitch(view.container)?.checked).toBe(false);
    });
  });

  describe('Keep the plan', () => {
    it('shows the sentence, when it starts, and the one control while a move waits', async () => {
      let kept = 0;
      const view = await render({
        workout: waiting(),
        onKeepPlan: () => {
          kept += 1;
        },
      });
      expect(view.container.textContent).toContain(
        `Plan change: ${SENTENCE} It starts with the next block.`,
      );
      const button = buttonSaying(view.container, 'Keep the plan');
      expect(button?.textContent).toBe('Keep the plan');
      // A ride-time control: the 48 px floor (`design/ride-time-controls.ts`).
      expect(button?.classList.contains('oyl-button--ride')).toBe(true);
      await activateWithKeyboard(button as HTMLElement);
      expect(kept).toBe(1);
    });

    it('puts the sentence before the control, and both after End workout', async () => {
      const view = await render({ workout: waiting(), onKeepPlan: () => undefined });
      const text = view.container.textContent ?? '';
      expect(text.indexOf('End workout')).toBeLessThan(text.indexOf(SENTENCE));
      expect(text.indexOf(SENTENCE)).toBeLessThan(text.indexOf('Keep the plan'));
    });

    it('is not offered when no move is waiting', async () => {
      const view = await render({
        workout: waiting({ waiting: undefined }),
        onKeepPlan: () => undefined,
      });
      expect(buttonSaying(view.container, 'Keep the plan')).toBeUndefined();
      expect(view.container.textContent).not.toContain('Plan change');
    });

    it('is not offered for a workout with no re-plans at all', async () => {
      const view = await render({ workout: running(), onKeepPlan: () => undefined });
      expect(buttonSaying(view.container, 'Keep the plan')).toBeUndefined();
    });

    it('answers the press in a live region, and shows the control no more', async () => {
      const view = await render({
        workout: waiting({ waiting: undefined, kept: true }),
        onKeepPlan: () => undefined,
      });
      const answer = queryAll(view.container, '[role="status"]').find((each) =>
        (each.textContent ?? '').includes(PLAN_KEPT),
      );
      expect(answer).toBeDefined();
      expect(buttonSaying(view.container, 'Keep the plan')).toBeUndefined();
    });

    it('does not make the waiting sentence a second live region: the announcer says it', async () => {
      const view = await render({ workout: waiting(), onKeepPlan: () => undefined });
      const live = queryAll(view.container, '[role="status"], [aria-live]').filter(
        (each) =>
          (each.textContent ?? '').includes(SENTENCE) && !each.hasAttribute('data-oyl-announcer'),
      );
      expect(live).toEqual([]);
    });
  });

  describe('switching re-plans off while the workout runs — ADR 0048 D-7', () => {
    const on = () => waiting({ waiting: undefined });

    it('offers the control beside End workout while re-plans are on, as a ride-time control', async () => {
      let pressed = 0;
      const view = await render({
        workout: on(),
        onReplansOff: () => {
          pressed += 1;
        },
      });
      const off = buttonSaying(view.container, REPLAN_OFF_BUTTON);
      const end = buttonSaying(view.container, 'End workout');
      expect(off?.textContent).toBe('Switch re-plans off');
      expect(off?.classList.contains('oyl-button--ride')).toBe(true);
      // The same row as the other control that ends something, and after it.
      expect(off?.parentElement).toBe(end?.parentElement);
      expect(off?.parentElement?.classList.contains('oyl-workout-controls')).toBe(true);
      expect(
        (end as HTMLElement).compareDocumentPosition(off as HTMLElement) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      await activateWithKeyboard(off as HTMLElement);
      expect(pressed).toBe(1);
    });

    it('offers it with a move waiting too, above the plan change and its Keep the plan', async () => {
      const view = await render({
        workout: waiting(),
        onReplansOff: () => undefined,
        onKeepPlan: () => undefined,
      });
      const text = view.container.textContent ?? '';
      expect(text.indexOf(REPLAN_OFF_BUTTON)).toBeGreaterThan(text.indexOf('End workout'));
      expect(text.indexOf(REPLAN_OFF_BUTTON)).toBeLessThan(text.indexOf(SENTENCE));
      expect(buttonSaying(view.container, 'Keep the plan')).toBeDefined();
    });

    it('is not offered for a workout with no re-plans, or with nobody to hand the press to', async () => {
      const none = await render({ workout: running(), onReplansOff: () => undefined });
      expect(buttonSaying(none.container, REPLAN_OFF_BUTTON)).toBeUndefined();
      none.unmount();
      const unhandled = await render({ workout: on() });
      expect(buttonSaying(unhandled.container, REPLAN_OFF_BUTTON)).toBeUndefined();
    });

    it('once off, says so in a live region in place of the control, and offers no way back', async () => {
      const view = await render({
        workout: waiting({ waiting: undefined, off: true }),
        onReplansOff: () => undefined,
        onKeepPlan: () => undefined,
      });
      expect(buttonSaying(view.container, REPLAN_OFF_BUTTON)).toBeUndefined();
      expect(queryAll(view.container, 'input[role="switch"]')).toEqual([]);
      const said = queryAll(view.container, '[role="status"]').find((each) =>
        (each.textContent ?? '').includes(REPLANS_OFF),
      );
      expect(said).toBeDefined();
      // #1329: the re-plan lines' own label, not the default "Note:".
      expect(said?.querySelector('.oyl-status__label')?.textContent).toBe('Plan change: ');
      expect(buttonSaying(view.container, 'End workout')).toBeDefined();
      expect(buttonSaying(view.container, 'Keep the plan')).toBeUndefined();
    });

    it('says nothing about being off while it is on', async () => {
      const view = await render({ workout: on(), onReplansOff: () => undefined });
      expect(view.container.textContent).not.toContain(REPLANS_OFF);
    });
  });

  describe('the switch’s state where Ride is pressed, and at the start of every ride', () => {
    const onLine = (root: ParentNode): string | undefined =>
      queryAll(root, '[data-oyl-replans-on]')[0]?.textContent ?? undefined;

    it('says beside the heading that it is on, only while it is on', async () => {
      const view = await render({ replansAvailable: true });
      expect(onLine(view.container)).toBeUndefined();
      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      expect(onLine(view.container)).toBe(REPLANS_ON_BADGE);
      // Text, in a paragraph of its own, before the switch and the first
      // control that starts a workout (#1329: the switch is above the list).
      const badge = queryAll(view.container, '[data-oyl-replans-on]')[0] as HTMLElement;
      expect(badge.tagName).toBe('P');
      const ride = buttonSaying(view.container, RIDE_WITH_REPLANS) as HTMLElement;
      expect(badge.compareDocumentPosition(ride) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const input = theSwitch(view.container) as HTMLElement;
      expect(badge.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      expect(onLine(view.container)).toBeUndefined();
    });

    it('leaves the heading’s own name alone: the badge is beside the heading, not in it', async () => {
      const view = await render({ replansAvailable: true });
      const heading = () => view.container.querySelector('h3');
      expect(heading()?.textContent).toBe('Ride a workout');
      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      // ⚠️ Still exactly this: a heading is what a screen-reader user moves by.
      expect(heading()?.textContent).toBe('Ride a workout');
      expect(heading()?.getAttribute('aria-label')).toBeNull();
      expect(heading()?.querySelector('[data-oyl-replans-on]')).toBeNull();
      // Straight after the heading, on its line: the heading's next sibling.
      expect(heading()?.nextElementSibling?.textContent).toBe(REPLANS_ON_BADGE);
      expect(heading()?.parentElement?.classList.contains('oyl-workout-heading')).toBe(true);
      // #1329: and the switch straight after the heading's row.
      expect(
        heading()?.parentElement?.nextElementSibling?.classList.contains('oyl-workout-replans'),
      ).toBe(true);
    });

    it('never says it where there is no switch', async () => {
      const view = await render();
      expect(onLine(view.container)).toBeUndefined();
    });

    // #1329, the owner's ruling of 2026-11-05: on every Ride button too, so a
    // rider far down a long list, where the badge has scrolled away, still
    // reads it on the control they press.
    describe('on every Ride button, while it is on', () => {
      const buttons = (root: ParentNode) => queryAll<HTMLButtonElement>(root, 'li button');
      /** What is on the screen: the button's text less what is off it. */
      const seen = (button: HTMLElement): string => {
        const copy = button.cloneNode(true) as HTMLElement;
        for (const hidden of queryAll(copy, '.oyl-visually-hidden')) hidden.remove();
        return copy.textContent ?? '';
      };
      /** Its accessible name: every word in it, the hidden ones included. */
      const named = (button: HTMLElement): string => button.textContent ?? '';
      const two = () =>
        workoutStub(ATHLETE, [record(), { ...record('Over-unders'), id: workoutId('w2') }]);

      it('reads "Ride, with re-plans" on each one, and only while the switch is on', async () => {
        const view = await render({ replansAvailable: true, port: two() });
        const off = ['Ride Over-unders', 'Ride Sweet spot'];
        expect(buttons(view.container).map(seen).sort()).toEqual(off);
        expect(buttons(view.container).map(named).sort()).toEqual(off);
        await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
        expect(buttons(view.container).map(seen)).toEqual([RIDE_WITH_REPLANS, RIDE_WITH_REPLANS]);
        await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
        expect(buttons(view.container).map(seen).sort()).toEqual(off);
        expect(buttons(view.container).map(named).sort()).toEqual(off);
      });

      it('keeps each workout’s name in its button’s name, after what is seen (SC 2.5.3)', async () => {
        const view = await render({ replansAvailable: true, port: two() });
        await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
        expect(buttons(view.container).map(named).sort()).toEqual([
          `${RIDE_WITH_REPLANS}: Over-unders`,
          `${RIDE_WITH_REPLANS}: Sweet spot`,
        ]);
        for (const button of buttons(view.container)) {
          expect(named(button).startsWith(seen(button))).toBe(true);
          expect(button.getAttribute('aria-label')).toBeNull();
        }
      });

      it('says it on the button whose press starts that workout with re-plans', async () => {
        const started: { readonly name: string; readonly replans: boolean }[] = [];
        const view = await render({
          replansAvailable: true,
          port: two(),
          onStart: (chosen, choices) => {
            started.push({ name: chosen.name, replans: choices.replans === true });
          },
        });
        await activateWithKeyboard(buttonSaying(view.container, 'Ride Over-unders') as HTMLElement);
        await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
        const labelled = buttonSaying(view.container, `${RIDE_WITH_REPLANS}: Over-unders`);
        expect(seen(labelled as HTMLElement)).toBe(RIDE_WITH_REPLANS);
        await activateWithKeyboard(labelled as HTMLElement);
        expect(started).toEqual([
          { name: 'Over-unders', replans: false },
          { name: 'Over-unders', replans: true },
        ]);
      });

      it('never says it where there is no switch, though the rider could not have turned it on', async () => {
        const view = await render({ port: two() });
        expect(buttons(view.container).map(named).sort()).toEqual([
          'Ride Over-unders',
          'Ride Sweet spot',
        ]);
        expect(view.container.textContent).not.toContain(RIDE_WITH_REPLANS);
      });
    });

    it('is off again when a ride starts, and when one ends, though no workout was started', async () => {
      const props = {
        trainer: trainer(),
        port: workoutStub(ATHLETE, [record()]),
        thresholdPower: watts(250),
        onStart: () => undefined,
        onEnd: () => undefined,
        replansAvailable: true,
      };
      const view = await render({ ...props, rideInProgress: false });
      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      expect(theSwitch(view.container)?.checked).toBe(true);
      // The ride starts: the choice made before it is not carried into it.
      await view.rerender(<WorkoutPanel {...props} workout={undefined} rideInProgress />);
      await settle();
      expect(theSwitch(view.container)?.checked).toBe(false);
      expect(onLine(view.container)).toBeUndefined();
      // Switched on during the ride, with no workout started; the ride ends.
      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      expect(theSwitch(view.container)?.checked).toBe(true);
      await view.rerender(<WorkoutPanel {...props} workout={undefined} rideInProgress={false} />);
      await settle();
      expect(theSwitch(view.container)?.checked).toBe(false);
    });

    it('stays as the rider set it while the ride goes on', async () => {
      const props = {
        trainer: trainer(),
        port: workoutStub(ATHLETE, [record()]),
        thresholdPower: watts(250),
        onStart: () => undefined,
        onEnd: () => undefined,
        replansAvailable: true,
        rideInProgress: true,
      };
      const view = await render(props);
      await activateWithKeyboard(theSwitch(view.container) as HTMLElement);
      await view.rerender(<WorkoutPanel {...props} workout={undefined} power={200} />);
      await settle();
      expect(theSwitch(view.container)?.checked).toBe(true);
    });
  });

  describe('a waiting move a pause or a lost trainer discarded', () => {
    it('says so in one sentence, with no control and no waiting sentence', async () => {
      const view = await render({
        workout: waiting({ waiting: undefined, discarded: 1 }),
        onKeepPlan: () => undefined,
      });
      expect(view.container.textContent).toContain(`Plan change: ${REPLAN_DISCARDED}`);
      expect(view.container.textContent).not.toContain(SENTENCE);
      expect(buttonSaying(view.container, 'Keep the plan')).toBeUndefined();
    });

    it('is not a second live region: the announcer says it', async () => {
      const view = await render({ workout: waiting({ waiting: undefined, discarded: 1 }) });
      const live = queryAll(view.container, '[role="status"], [aria-live]').filter(
        (each) =>
          (each.textContent ?? '').includes(REPLAN_DISCARDED) &&
          !each.hasAttribute('data-oyl-announcer'),
      );
      expect(live).toEqual([]);
    });

    it('says nothing of it when no move was discarded', async () => {
      const view = await render({ workout: waiting() });
      expect(view.container.textContent).not.toContain(REPLAN_DISCARDED);
    });
  });

  it('shows the one short line after a request that failed, and nothing else', async () => {
    const view = await render({
      workout: waiting({ waiting: undefined, notice: REPLAN_UNAVAILABLE }),
    });
    expect(view.container.textContent).toContain(REPLAN_UNAVAILABLE);
    expect(buttonSaying(view.container, 'Keep the plan')).toBeUndefined();
  });

  it('renders only this module’s own words: nothing but the sentence the snapshot carries', async () => {
    // The snapshot is the only thing a proposal could reach a screen through,
    // and `controller.test.ts` §"no model text renders" holds what is in it.
    const view = await render({ workout: waiting({ waiting: undefined }) });
    expect(view.container.textContent).not.toContain('because');
  });
});

/*
 * #3739: which controls are the screen's one press, and so kept on the
 * screen when their place is under the fold (`FoldDock.tsx`). Where they are
 * drawn is `ride-chooser.browser.spec.ts` §"#3739"'s.
 */
describe('the ready-to-ride card’s Start while re-plans are on — #1329, #3836', () => {
  const replanning = {
    idle: true,
    replansAvailable: true,
    offered: { status: 'offered', record: record('Tempo from Workouts') } as const,
  };
  const buttonNames = (root: ParentNode): string[] =>
    queryAll<HTMLButtonElement>(root, 'button').map((each) => each.textContent ?? '');

  it('reads "Ride, with re-plans" while the switch is on, and starts with re-plans', async () => {
    const started: boolean[] = [];
    const view = await render({
      ...replanning,
      onStart: (_chosen, choices) => {
        started.push(choices.replans === true);
      },
    });
    expect(buttonNames(view.container)).toContain(START);
    const input = queryAll<HTMLInputElement>(view.container, 'input[role="switch"]')[0];
    await activateWithKeyboard(input as HTMLElement);
    const names = buttonNames(view.container);
    expect(names).toContain(RIDE_WITH_REPLANS);
    expect(names).not.toContain(START);
    await activateWithKeyboard(buttonSaying(view.container, RIDE_WITH_REPLANS) as HTMLElement);
    expect(started).toEqual([true]);
  });
});

describe('the screen’s one press, kept on the screen — #3739', () => {
  const docked = (button: HTMLElement | undefined): boolean =>
    button?.closest('[data-oyl-dock-place]') !== null && button !== undefined;

  it('keeps the offered workout’s Ride, and no saved workout’s', async () => {
    const offered: WorkoutRecord = {
      ...record('Tempo from Workouts'),
      id: workoutId('built-in:tempo'),
    };
    const view = await render({ offered: { status: 'offered', record: offered } });
    const rides = queryAll<HTMLButtonElement>(view.container, 'button').filter((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
    expect(rides.map((button) => button.textContent)).toEqual([
      'Ride Tempo from Workouts',
      'Ride Sweet spot',
    ]);
    expect(rides.map(docked)).toEqual([true, false]);
    // In the row's line, beside its Skip warm-up, not a block of its own.
    expect(rides[0]?.closest('[data-oyl-dock-place]')?.tagName).toBe('SPAN');
  });

  it('keeps no Ride with nothing offered', async () => {
    const view = await render();
    expect(queryAll(view.container, '[data-oyl-dock-place]')).toHaveLength(0);
  });

  it('keeps End workout, with the controls on its row', async () => {
    const view = await render({ workout: running() });
    const end = buttonSaying(view.container, 'End workout');
    expect(docked(end)).toBe(true);
    expect(end?.closest('[data-oyl-dock-place]')?.querySelector('.oyl-workout-controls')).toBe(
      end?.parentElement,
    );
  });
});
