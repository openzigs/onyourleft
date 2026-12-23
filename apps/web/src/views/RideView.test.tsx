// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * What the ride screen *says*, which is where three of #49's criteria are won
 * or lost.
 *
 * `ride/controller.test.ts` proves the state machine against the #44 simulator
 * and the real store. This file proves the projection: that a requested
 * setpoint never reads as an active one, that a lost control permission is on
 * the screen rather than in a console, that one press of Stop does not stop a
 * ride, and that closing the tab mid-ride is refused.
 *
 * The assertions on wording are deliberately literal. "Holding" is the word the
 * first acceptance criterion is about, and a test that matched
 * `/\\d+\\s*W/` would pass against every one of the four states.
 */

import { act } from 'react';
import { describe, expect, it, afterEach, vi } from 'vitest';

import {
  beatsPerMinute,
  expandWorkout,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import { stubAnalysis } from '../analysis/testing';
import { workoutStub } from '../workouts/testing';
import { deviceId } from '@onyourleft/sensors';
import { createSimulator } from '@onyourleft/sensors/simulator';
import {
  athleteId as toAthleteId,
  recordingSessionId,
  workoutId,
  type UnitSystem,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';

import { idleSnapshot, ridingSnapshot, stubRideController } from '../ride/testing';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../testing/mount';

import {
  createRideController,
  MANUAL_ERG_DURING_WORKOUT,
  RIDE_NOTIFICATION_REFUSED,
  type RideWorkoutSnapshot,
} from '../ride/controller';
import type { RecordingCheckpointStore } from '../recording/recorder';
import { accessibleName } from '../a11y/audit';
import { formatDuration } from '../format';
import { UnitsProvider } from '../units/context';
import { workoutGraphText } from '../workout/workout-graph';
import { RIDE_WITH_REPLANS } from '../workout/replan-text';
import { DISCARDED_TEXT, RideView } from './RideView';
import { END_RIDE_TEXT } from '../ride/EndRideQuestion';
import { rideBack, RideBackContext } from '../shell/ride-back';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function show(
  stub: ReturnType<typeof stubRideController>,
  units?: UnitSystem,
): Promise<Mounted> {
  // Wrapped in the provider only when a test names a preference, so every
  // existing case still exercises the no-provider path a rider who has never
  // chosen gets — which is the same default, by construction.
  const view = <RideView controller={stub.controller} />;
  const result = await mount(
    units === undefined ? view : <UnitsProvider units={units}>{view}</UnitsProvider>,
  );
  await settle();
  mounted = result;
  return result;
}

function buttonNamed(label: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document, 'button').find(
    (button) => button.textContent?.trim() === label,
  );
  if (found === undefined) {
    throw new Error(
      `no button labelled "${label}". Present: ${queryAll<HTMLButtonElement>(document, 'button')
        .map((button) => button.textContent?.trim())
        .join(', ')}`,
    );
  }
  return found;
}

describe('a browser that cannot pair', () => {
  it('explains instead of rendering controls that cannot work', async () => {
    mounted = await mount(<RideView controller={undefined} />);
    await settle();

    expect(document.body.textContent).toContain('cannot pair Bluetooth sensors');
    // Not a disabled button: `design/Button.tsx` records why a disabled control
    // is the wrong way to say this — it leaves the tab order, so a keyboard
    // user never reaches it and never hears the reason.
    expect(queryAll(document, 'button')).toEqual([]);
  });
});

describe('criterion 1 — requested versus confirmed', () => {
  it('never says "Holding" while a setpoint is outstanding', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({
      trainer: { ...ridingSnapshot().trainer, target: { kind: 'none' }, requested: watts(300) },
    });
    await show(stub);

    expect(document.body.textContent).toContain('Asked for 300 W');
    expect(document.body.textContent).toContain('waiting for the trainer to confirm');
    expect(document.body.textContent).not.toContain('Holding');
  });

  it('says "Holding" once, and only once, the trainer has confirmed', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    expect(document.body.textContent).toContain('Holding 250 W');
  });

  it('does not claim a target the app can no longer verify', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({
      trainer: {
        ...ridingSnapshot().trainer,
        hasControl: false,
        target: { kind: 'unknown', attempted: watts(250) },
        lost: 'link-lost',
      },
    });
    await show(stub);

    expect(document.body.textContent).toContain('may still be holding 250 W');
    expect(document.body.textContent).toContain('this app can no longer tell');
    expect(document.body.textContent).not.toContain('Holding 250 W');
  });

  it('quotes the trainer’s own limits, so the rider is not guessing', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    expect(document.body.textContent).toContain('0 W to 2000 W in steps of 5 W');
  });

  it('does not read an empty box as a 0 W target', async () => {
    // ⚠️ `Number('') === 0`, and 0 W is a *legal* ERG setpoint — so an empty
    // field submitted straight through would silently tell the trainer to
    // free-wheel. The browser's own validation catches a negative (the `min`
    // attribute comes from the device); nothing catches this one.
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    const input = document.querySelector<HTMLInputElement>('#oyl-erg-target');
    await typeInto(input as HTMLInputElement, '');
    await activateWithKeyboard(buttonNamed('Set target'));

    expect(stub.calls.setTargetPower).toEqual([]);
    expect(document.body.textContent).toContain('Enter a target in watts');
    // Nothing was thrown into the render: the tree is intact.
    expect(document.querySelector('#oyl-erg-target')).not.toBeNull();
  });

  it('clears the complaint once a real target follows it', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    const input = document.querySelector<HTMLInputElement>('#oyl-erg-target');
    await typeInto(input as HTMLInputElement, '');
    await activateWithKeyboard(buttonNamed('Set target'));
    expect(document.body.textContent).toContain('Enter a target in watts');

    await typeInto(input as HTMLInputElement, '200');
    await activateWithKeyboard(buttonNamed('Set target'));

    expect(stub.calls.setTargetPower).toEqual([200]);
    // The complaint must not sit under a target that was in fact sent.
    expect(document.body.textContent).not.toContain('Enter a target in watts');
  });

  it('leaves a negative to the browser, whose refusal comes from the device range', async () => {
    // The `min` attribute is the trainer's own minimum, so a negative never
    // reaches the handler at all — the form does not submit. Asserted rather
    // than assumed, because it is the reason the handler does not need to cope
    // with one.
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    const input = document.querySelector<HTMLInputElement>('#oyl-erg-target');
    expect(input?.getAttribute('min')).toBe('0');
    await typeInto(input as HTMLInputElement, '-50');
    await activateWithKeyboard(buttonNamed('Set target'));

    expect(stub.calls.setTargetPower).toEqual([]);
  });

  it('sends the typed target through the controller unchanged', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    const input = document.querySelector<HTMLInputElement>('#oyl-erg-target');
    expect(input).not.toBeNull();
    await typeInto(input as HTMLInputElement, '265');
    await activateWithKeyboard(buttonNamed('Set target'));

    expect(stub.calls.setTargetPower).toEqual([265]);
  });
});

describe('criterion 2 — control loss is on the screen', () => {
  it('names what happened and offers to ask for control again', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({
      trainer: {
        ...ridingSnapshot().trainer,
        hasControl: false,
        target: { kind: 'none' },
        lost: 'permission-lost',
      },
    });
    await show(stub);

    expect(document.body.textContent).toContain('The trainer took control back');
    // A live region, so a rider who is looking at the road hears it.
    expect(queryAll(document, '[role="status"]').length).toBeGreaterThan(0);

    await activateWithKeyboard(buttonNamed('Ask the trainer for control'));
    expect(stub.calls.requestControl).toBe(1);
  });

  it('hides the ERG form on a trainer whose feature bit says it has none', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ trainer: { ...ridingSnapshot().trainer, canSetPower: false } });
    await show(stub);

    expect(document.body.textContent).toContain('does not accept a power target');
    expect(document.querySelector('#oyl-erg-target')).toBeNull();
  });
});

describe('criterion 3 — an unavailable metric shows no number', () => {
  it('renders a dash and the silence, never the last reading', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    const heartRate = queryAll(document, '.oyl-metric--stale');
    expect(heartRate).toHaveLength(1);
    expect(heartRate[0]?.textContent).toContain('no reading for 12 s');
    expect(heartRate[0]?.querySelector('.oyl-reading__value')?.textContent).toBe('—');
    // #1012: no unit beside a dash — a unit says there is a number.
    expect(heartRate[0]?.querySelector('.oyl-reading__unit')).toBeNull();
    // And the live ones do show their numbers, so the assertion above is not
    // passing because nothing renders at all.
    expect(document.body.textContent).toContain('248');
  });

  it('says every metric and its state in words, for a reader moving through the grid', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    // ⚠️ Read from the text a screen reader is given, not from an `aria-label`:
    // `aria-label` is prohibited on a `span`, whose role is `generic`, and is
    // ignored by real assistive technology. The visible spans are `aria-hidden`
    // so this sentence is heard once and not beside its own fragments.
    const announced = queryAll(document, '.oyl-metric .oyl-visually-hidden').map((node) =>
      node.textContent?.trim(),
    );
    expect(announced).toContain('Power: 248 W');
    // Speed is the one metric whose canonical unit is not the one it is shown
    // in: the fixture's 9.4 m/s is 33.84 km/h, rendered to one decimal. The
    // conversion and the decimal count both come from `format.ts`, which #143
    // gave this caller — before that the grid carried its own copy of both and
    // `format.ts` had no production consumer at all. A `* 3.6` or a
    // `.toFixed(0)` reappearing here fails this line.
    expect(announced).toContain('Speed: 33.8 km/h');
    // A reader must not hear "Heart rate: dash".
    expect(announced).toContain('Heart rate: unavailable — no reading for 12 s');
    // And nothing in the cell is announced twice.
    expect(queryAll(document, '.oyl-metric__reading[aria-hidden="true"]')).toHaveLength(
      announced.length,
    );
  });
});

describe('#422 — the controls that end a recording come before the clock', () => {
  it('renders Pause and Stop ahead of the clock line, in the document', async () => {
    // ⚠️ Layout, asserted in a suite that performs none — so this pins the
    // ORDER and `browser/rideview.browser.spec.ts` measures what the order is
    // worth: 82 px, which is the difference between Pause / Stop clearing a
    // 720 px WebView by 105 px and by 23. The clock wraps to one line or two
    // in a font nobody here chooses, and everything after it moves with it.
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    const clock = document.querySelector('.oyl-ride__clock');
    if (clock === null) {
      throw new Error('the live group renders no clock line');
    }
    for (const label of ['Pause', 'Stop']) {
      const position = buttonNamed(label).compareDocumentPosition(clock);
      expect(position & Node.DOCUMENT_POSITION_FOLLOWING, label).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
  });
});

describe('#692 — nothing whose height changes during a ride sits above Pause and Stop', () => {
  it('renders Pause and Stop ahead of the metric cards and of every standing notice in the Live group', async () => {
    // ⚠️ The ORDER, asserted where no layout happens; what it is worth is
    // `browser/rideview.browser.spec.ts` §"#692" — #526's notice above
    // Pause put it 77.9 px under the fold on the owner's tablet in the shell.
    const stub = stubRideController(ridingSnapshot());
    await show(stub);
    stub.set({ notificationNotice: RIDE_NOTIFICATION_REFUSED, storage: 'quota-exceeded' });
    await settle();

    const live = document.querySelector('.oyl-ride__group--live');
    const cards = live?.querySelector('.oyl-metric-grid');
    // Direct children only: #647's notice stands BESIDE the heading, above
    // everything, and it is one line upright and two in landscape by design.
    const notices = [...(live?.querySelectorAll(':scope > .oyl-status') ?? [])];
    if (cards === null || cards === undefined) {
      throw new Error('the live group renders no metric cards');
    }
    expect(notices.map((each) => each.querySelector('.oyl-status__label')?.textContent)).toEqual([
      'No notification: ',
      'Device full: ',
    ]);
    for (const label of ['Pause', 'Stop']) {
      for (const after of [cards, ...notices]) {
        const position = buttonNamed(label).compareDocumentPosition(after);
        expect(position & Node.DOCUMENT_POSITION_FOLLOWING, label).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING,
        );
      }
    }
  });
});

describe('criterion 6 — one click cannot end a ride', () => {
  it('arms a confirmation instead of stopping', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    await activateWithKeyboard(buttonNamed('Stop'));

    expect(stub.calls.armStop).toBe(1);
    expect(stub.calls.confirmStop).toBe(0);
  });

  it('stops only from the confirmation, which is a different control', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ stopArmed: true });
    await show(stub);

    expect(document.body.textContent).toContain('Save it to your activities, or discard it');
    await activateWithKeyboard(buttonNamed('Save ride'));
    expect(stub.calls.confirmStop).toBe(1);
  });

  it('lets the rider back out', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ stopArmed: true });
    await show(stub);

    await activateWithKeyboard(buttonNamed('Keep riding'));
    expect(stub.calls.cancelStop).toBe(1);
    expect(stub.calls.confirmStop).toBe(0);
  });
});

/**
 * #1430 — ending a ride takes two steps, and no one press of the running
 * screen ends it. Driven through the REAL controller, over a store harness:
 * the guarantee is the controller's (`confirmStop` refuses without an arm),
 * and what is asserted is what the controller says of the ride after each
 * single press, not which stub method was counted.
 */
describe('#1430 — one press of the running screen cannot end a ride', () => {
  const names = (): string[] =>
    queryAll<HTMLButtonElement>(document, 'button').map((each) => (each.textContent ?? '').trim());
  const lapShown = (): boolean => names().includes('Lap');

  /**
   * Settle until `done` holds — #1889. Pressing Start, Pause or Resume writes
   * to the store before the screen hears of it, and how many turns that takes
   * depends on the machine. A fixed count of settles read the screen too early
   * under load; this waits for the state and fails naming it (as
   * `ActivitiesView.test.tsx` does), with no timeout raised.
   */
  async function until(done: () => boolean, what: string): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (done()) return;
      await settle();
    }
    throw new Error(`never: ${what}. Present: ${names().join(', ')}`);
  }

  let harness: StoreHarness | undefined;

  afterEach(async () => {
    await harness?.destroy();
    harness = undefined;
  });

  /**
   * The ride screen over the real controller, before Start is pressed. When
   * `held` is given, the recorder's first write (the one Start waits on)
   * does not finish until it resolves.
   */
  async function onTheScreen(held?: Promise<void>) {
    harness = createStoreHarness();
    await seedAthletes(harness);
    const store = harness;
    const { transport, bench } = createSimulator({ devices: [] });
    const controller = createRideController({
      transport,
      store: {
        putRecordingSession: async (record) => {
          await held;
          return store.write(async (inner) => inner.putRecordingSession(record));
        },
        appendRecordingChunk: async (chunk) =>
          store.write(async (inner) => inner.appendRecordingChunk(chunk)),
        readRecordingSessions: async (owner) =>
          store.write(async (inner) => inner.readRecordingSessions(owner)),
        recoverRecording: async (owner, id) =>
          store.write(async (inner) => inner.recoverRecording(owner, id)),
        deleteRecordingSession: async (owner, id) =>
          store.write(async (inner) => inner.deleteRecordingSession(owner, id)),
      },
      athleteId: ATHLETE_A,
      newSessionId: () => recordingSessionId('ride-1430'),
      now: () => bench.now,
    });
    mounted = await mount(<RideView controller={controller} />);
    await settle();
    return { controller, bench };
  }

  async function riding(paused: boolean) {
    const { controller, bench } = await onTheScreen();
    await activateWithKeyboard(buttonNamed('Start recording'));
    // #1889: the screen shows Pause and Stop the moment the phase is
    // `recording`, but *Lap* only once the recorder has started — after its
    // store write. Pressing Start does not wait for that write, so a loaded
    // machine let this function return, and the row be read, before *Lap*
    // was there. Wait for what the rider is waiting for.
    await until(() => lapShown(), 'Lap on the running screen after Start recording');
    for (let second = 0; second < 3; second += 1) {
      bench.advance(seconds(1));
      await controller.tick(bench.now);
    }
    if (paused) {
      await activateWithKeyboard(buttonNamed('Pause'));
      // The pause is written to the recorder before the screen hears of it:
      // wait until the screen offers Resume, which is how the rider hears.
      await until(() => names().includes('Resume'), 'Resume on the paused screen after Pause');
    }
    await settle();
    return { controller, bench };
  }

  async function putAway(controller: { dispose(): void }): Promise<void> {
    controller.dispose();
    mounted?.unmount();
    mounted = undefined;
    await harness?.destroy();
    harness = undefined;
  }

  it.each([
    ['recording', false],
    ['paused', true],
  ] as const)(
    'leaves a %s ride in progress after one press of any control on the screen',
    async (phase, paused) => {
      let { controller } = await riding(paused);
      const pressed = names();
      // The row the issue is about is all there: Lap, Pause or Resume, Stop.
      expect(pressed).toEqual(expect.arrayContaining(['Lap', paused ? 'Resume' : 'Pause', 'Stop']));
      for (const [index, name] of pressed.entries()) {
        if (index > 0) {
          // Each control is pressed once, on a ride of its own.
          await putAway(controller);
          ({ controller } = await riding(paused));
        }
        await activateWithKeyboard(buttonNamed(name));
        await settle();
        const after = controller.getSnapshot();
        expect(after.phase, `one press of ${name} ended the ${phase} ride`).not.toBe('stopped');
        expect(['recording', 'paused']).toContain(after.phase);
      }
      await putAway(controller);
    },
  );

  it('puts Pause or Resume between Lap and Stop, recording and paused alike', async () => {
    for (const paused of [false, true]) {
      const { controller } = await riding(paused);
      const row = queryAll<HTMLButtonElement>(
        document,
        '.oyl-ride__group--live .oyl-ride__actions button',
      ).map((each) => (each.textContent ?? '').trim());
      expect(row).toEqual(['Lap', paused ? 'Resume' : 'Pause', 'Stop']);
      await putAway(controller);
    }
  });

  it('shows Lap once the recorder has started, not with the phase: Pause and Stop come first (#1889)', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { controller, bench } = await onTheScreen(held);
    await activateWithKeyboard(buttonNamed('Start recording'));
    // Start is pressed and the recorder's first write is not done. The first
    // tick publishes the controller's phase, `recording`: the screen offers
    // Pause and Stop, but a lap cannot be taken yet, so Lap is not there.
    // This is the window the order test above used to read inside, under load.
    bench.advance(seconds(1));
    await controller.tick(bench.now);
    await until(() => names().includes('Pause'), 'Pause after Start recording');
    expect(names()).not.toContain('Lap');
    release();
    await until(lapShown, 'Lap once the first write is done');
    const row = queryAll<HTMLButtonElement>(
      document,
      '.oyl-ride__group--live .oyl-ride__actions button',
    ).map((each) => (each.textContent ?? '').trim());
    expect(row).toEqual(['Lap', 'Pause', 'Stop']);
    await putAway(controller);
  });

  it('hands focus to Keep riding after Stop, and back to Stop after Keep riding — by keyboard', async () => {
    const { controller } = await riding(false);
    await activateWithKeyboard(buttonNamed('Stop'));
    await settle();
    expect(controller.getSnapshot().stopArmed).toBe(true);
    expect(document.activeElement).toBe(buttonNamed('Keep riding'));
    // The confirmation is reached from there by keyboard too.
    expect(buttonNamed('Save ride').tabIndex).toBe(0);

    await activateWithKeyboard(buttonNamed('Keep riding'));
    await settle();
    expect(controller.getSnapshot().stopArmed).toBe(false);
    expect(document.activeElement).toBe(buttonNamed('Stop'));
    expect(controller.getSnapshot().phase).toBe('recording');
    controller.dispose();
  });

  it('#2349: Discard ride, asked twice, deletes the ride from this device — read back, nothing is left to offer', async () => {
    const { controller } = await riding(false);
    await activateWithKeyboard(buttonNamed('Stop'));
    await settle();
    await activateWithKeyboard(buttonNamed('Discard ride'));
    await settle();
    // Asked once more, and focus is on the answer that does NOT delete.
    expect(document.body.textContent).toContain(END_RIDE_TEXT.discardWarning);
    expect(document.activeElement).toBe(buttonNamed('Keep riding'));
    expect(controller.getSnapshot().phase).toBe('recording');
    await activateWithKeyboard(buttonNamed('Discard ride'));
    await until(
      () => controller.getSnapshot().saveState === 'discarded',
      'the ride discarded after the second Discard ride',
    );
    await settle();
    expect(document.body.textContent).toContain(DISCARDED_TEXT.gone);
    // Read back on a fresh connection: the recording is not on the device.
    const found = await harness?.read(async (store) =>
      store.recoverRecording(ATHLETE_A, recordingSessionId('ride-1430')),
    );
    expect(found).toBeUndefined();
    // And a new ride may start, with nothing offered back.
    await activateWithKeyboard(buttonNamed('Start a new ride'));
    await until(() => names().includes('Start recording'), 'Start recording after a new ride');
    expect(controller.getSnapshot().recoverable).toEqual([]);
    await putAway(controller);
  });

  it('announces the confirmation once: one live region, kept across the ride’s ticks', async () => {
    const { controller, bench } = await riding(false);
    await activateWithKeyboard(buttonNamed('Stop'));
    await settle();
    const live = (): Element[] =>
      queryAll(document, '[role="status"], [role="alert"], [aria-live]').filter((each) =>
        (each.textContent ?? '').includes('Save it to your activities, or discard it'),
      );
    expect(live()).toHaveLength(1);
    const region = live()[0];
    // Focus lands on Keep riding, which is not described by the sentence: a
    // description would have it read a second time.
    expect(buttonNamed('Keep riding').getAttribute('aria-describedby')).toBeNull();
    for (let second = 0; second < 3; second += 1) {
      bench.advance(seconds(1));
      await controller.tick(bench.now);
    }
    await settle();
    // The same node: a region re-mounted on a tick is announced again.
    expect(live()).toHaveLength(1);
    expect(live()[0]).toBe(region);
    controller.dispose();
  });
});

describe('#2349 — ending a ride asks: Save ride, Discard ride or Keep riding', () => {
  const answers = (): string[] =>
    queryAll<HTMLButtonElement>(document, '[data-oyl-end-ride] button').map((button) =>
      (button.textContent ?? '').trim(),
    );

  it('offers Keep riding first, then Save ride and Discard ride, and Save ride is the save', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ stopArmed: true });
    await show(stub);
    expect(answers()).toEqual(['Keep riding', 'Save ride', 'Discard ride']);
    expect(document.body.textContent).toContain(END_RIDE_TEXT.ask);
    await activateWithKeyboard(buttonNamed('Save ride'));
    expect(stub.calls.confirmStop).toBe(1);
    expect(stub.calls.armDiscard).toBe(0);
    expect(stub.calls.confirmDiscard).toBe(0);
  });

  it('offers no Save ride for a ride with nothing recorded, only Discard and Keep riding', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ stopArmed: true, sampleCount: 0 });
    await show(stub);
    expect(answers()).toEqual(['Keep riding', 'Discard ride']);
    expect(document.body.textContent).toContain(END_RIDE_TEXT.askNothingRecorded);
  });

  it('asks once more on Discard ride, and only the second Discard ride discards', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ stopArmed: true });
    await show(stub);
    await activateWithKeyboard(buttonNamed('Discard ride'));
    expect(stub.calls.armDiscard).toBe(1);
    expect(stub.calls.confirmDiscard).toBe(0);

    stub.set({ discardArmed: true });
    await settle();
    // The confirmation is FIRST, so it never stands where the first Discard did.
    expect(answers()).toEqual(['Discard ride', 'Keep riding']);
    expect(document.body.textContent).toContain(END_RIDE_TEXT.discardWarning);
    await activateWithKeyboard(buttonNamed('Discard ride'));
    expect(stub.calls.confirmDiscard).toBe(1);
    expect(stub.calls.confirmStop).toBe(0);
  });

  it('says “Not deleted”, never a failed save, when the discard throws (#2349’s review)', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ stopArmed: true, discardArmed: true });
    // The controller fails closed and rethrows: its snapshot says a discard
    // that did not go through, and the screen must say that, and catch.
    stub.controller.confirmDiscard = async () => {
      stub.set({
        phase: 'stopped',
        stopArmed: false,
        discardArmed: false,
        saveState: 'discarded',
        leftover: true,
      });
      return Promise.reject(new Error('the device is unwell'));
    };
    await show(stub);
    await activateWithKeyboard(buttonNamed('Discard ride'));
    await settle();
    expect(document.body.textContent).toContain('Not deleted');
    expect(document.body.textContent).toContain(DISCARDED_TEXT.leftover);
    expect(document.body.textContent).not.toContain('could not be added to your activities');
  });

  it('is said through one live region when it opens', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ stopArmed: true });
    await show(stub);
    const live = queryAll(document, '[role="status"]').filter((each) =>
      (each.textContent ?? '').includes(END_RIDE_TEXT.ask),
    );
    expect(live).toHaveLength(1);
  });

  it('keeps riding on Escape, from anywhere on the page', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ stopArmed: true });
    await show(stub);
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await Promise.resolve();
    });
    expect(stub.calls.cancelStop).toBe(1);
    expect(stub.calls.confirmStop).toBe(0);
    expect(stub.calls.confirmDiscard).toBe(0);
  });

  it('hears nothing on Escape while the question is closed', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await Promise.resolve();
    });
    expect(stub.calls.cancelStop).toBe(0);
  });

  it('takes Android’s back while a ride is on: it opens the question, and is Keep riding once it is open', async () => {
    const back = rideBack();
    const stub = stubRideController(ridingSnapshot());
    mounted = await mount(
      <RideBackContext value={back}>
        <RideView controller={stub.controller} />
      </RideBackContext>,
    );
    await settle();
    await act(async () => {
      expect(back.press()).toBe(true);
      await Promise.resolve();
    });
    expect(stub.calls.armStop).toBe(1);
    stub.set({ stopArmed: true });
    await settle();
    await act(async () => {
      expect(back.press()).toBe(true);
      await Promise.resolve();
    });
    expect(stub.calls.cancelStop).toBe(1);
    // Never an answer that ends the ride.
    expect(stub.calls.confirmStop).toBe(0);
    expect(stub.calls.confirmDiscard).toBe(0);
  });

  it('takes no back press with no ride on', async () => {
    const back = rideBack();
    const stub = stubRideController(idleSnapshot());
    mounted = await mount(
      <RideBackContext value={back}>
        <RideView controller={stub.controller} />
      </RideBackContext>,
    );
    await settle();
    expect(back.press()).toBe(false);
    expect(stub.calls.armStop).toBe(0);
  });

  it('says a discarded ride is gone, and offers the next ride', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'discarded' });
    await show(stub);
    expect(document.body.textContent).toContain(DISCARDED_TEXT.gone);
    expect(buttonNamed('Start a new ride')).toBeDefined();
  });

  it('says a discard whose delete failed left the ride here, not that it is gone — whatever the storage says', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'discarded', leftover: true, storage: 'failed' });
    await show(stub);
    expect(document.body.textContent).toContain(DISCARDED_TEXT.leftover);
    expect(document.body.textContent).not.toContain(DISCARDED_TEXT.gone);
    expect(document.body.textContent).not.toContain('Do not close it yet');
    expect(buttonNamed('Start a new ride')).toBeDefined();
  });
});

// Criterion 5 — closing the tab mid-ride — is asserted in
// `../ride/RideSession.test.tsx`, through `AppShell` and across a route change.
// The guard is no longer this component's, and a copy of the assertion mounted
// on `RideView` alone would pass while the shipping app let a tab close mid-ride
// from any other page.

describe('pairing is on Devices; this screen says what is connected (#659)', () => {
  it('offers no pairing control at all, and links to Devices instead', async () => {
    // The owner's ruling: pairing lives on Devices. A button here would be a
    // second pairing surface, and the Ride screen's own buttons are exactly
    // what #659 moved.
    await show(stubRideController(idleSnapshot()));

    const buttons = queryAll<HTMLButtonElement>(document, 'button').map((button) =>
      (button.textContent ?? '').trim(),
    );
    expect(buttons.filter((label) => /^(pair|forget)/i.test(label))).toEqual([]);
    // #1442: with nothing paired the Sensors group says so and leaves the way
    // to Devices to the banner; once something is paired it is its link.
    expect(queryAll(document, '.oyl-ride__group--sensors a')).toEqual([]);
    const stub = stubRideController(ridingSnapshot());
    mounted?.unmount();
    await show(stub);
    const links = queryAll<HTMLAnchorElement>(document, '.oyl-ride__group--sensors a');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['#/devices']);
  });

  /** Every link to Devices on the screen, by its text. */
  function waysToDevices(): string[] {
    return queryAll<HTMLAnchorElement>(document, 'a[href="#/devices"]').map((link) =>
      (link.textContent ?? '').trim(),
    );
  }

  it('has ONE way to Devices with nothing paired — #1442', async () => {
    // It had three at once: the banner's *Pair a sensor*, the Trainer card's
    // *Devices* and the Sensors group's *Pair a trainer or a sensor on Devices*.
    await show(stubRideController(idleSnapshot()));
    expect(waysToDevices()).toEqual(['Pair a trainer or a sensor']);
  });

  it('has ONE way to Devices with a sensor paired and no trainer — #1442', async () => {
    const stub = stubRideController(idleSnapshot());
    stub.set({
      sensors: [
        {
          id: deviceId('strap'),
          name: 'HRM 04B1',
          role: 'heart-rate',
          capabilities: ['heart-rate'],
          state: 'connected',
        },
      ],
    });
    await show(stub);
    expect(document.querySelector('.oyl-trainer-card')).not.toBeNull();
    expect(waysToDevices()).toEqual(['Pair or forget devices on Devices']);
  });

  it('says each connected device and its state in words', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({
      sensors: [
        ...ridingSnapshot().sensors,
        {
          id: deviceId('strap'),
          name: 'HRM 04B1',
          role: 'heart-rate',
          capabilities: ['heart-rate'],
          state: 'disconnected',
        },
      ],
    });
    await show(stub);

    const rows = queryAll(document, '.oyl-ride__group--sensors li').map((row) => row.textContent);
    expect(rows).toEqual([
      'KICKR 1F2A: Connected',
      'HRM 04B1: Link lost — wake it or bring it closer, then forget it and pair it again',
    ]);
  });

  it('sends a rider with nothing paired to Devices from the banner', async () => {
    await show(stubRideController(idleSnapshot()));
    const notice = queryAll(document, '.oyl-ride__group--live a');
    expect(notice.map((link) => link.getAttribute('href'))).toContain('#/devices');
  });
});

describe('#1012 — one sensor banner, and the readings as Readings', () => {
  const banners = (): Element[] => queryAll(document, '[data-oyl-sensor-banner]');

  for (const [name, snapshot] of [
    ['before a ride', idleSnapshot()],
    ['while recording', { ...idleSnapshot(), phase: 'recording' as const, elapsedSeconds: 30 }],
  ] as const) {
    it(`with nothing paired ${name}, says so ONCE, with one Pair a trainer or a sensor link to Devices and no tiles`, async () => {
      await show(stubRideController(snapshot));

      expect(banners()).toHaveLength(1);
      const banner = banners()[0];
      expect(banner?.textContent).toContain(
        'No sensors: A ride with no sensors records elapsed time and nothing else.',
      );
      const links = queryAll<HTMLAnchorElement>(banner ?? document, 'a');
      expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
        ['Pair a trainer or a sensor', '#/devices'],
      ]);
      // #1021: the link's NAME says what it pairs, so a link list or a Tab
      // does not announce a bare "Pair, link" (WCAG 2.4.4).
      const pair = links[0];
      if (pair === undefined) {
        throw new Error('no Pair link');
      }
      expect(accessibleName(pair)).toBe('Pair a trainer or a sensor');
      // Drawn as a button, and a secondary one: the screen's primary is the
      // ride's own next step (#668).
      expect(links[0]?.className).toContain('oyl-button--secondary');
      // The four tiles are gone, and with them "no sensor paired" four times.
      expect(document.querySelector('.oyl-metric-grid')).toBeNull();
      expect(document.body.textContent).not.toContain('no sensor paired');
      // And the notice that stood under Start recording is not a second banner.
      expect(
        queryAll(document, '.oyl-status__label').map((label) => label.textContent),
      ).not.toContain('No sensors: ');
    });
  }

  it('stands after the ride controls, where the readings would be', async () => {
    await show(stubRideController(idleSnapshot()));
    const banner = banners()[0];
    if (banner === undefined) {
      throw new Error('no banner');
    }
    const position = buttonNamed('Start recording').compareDocumentPosition(banner);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is not shown once anything is paired — even a device still connecting', async () => {
    // A connecting device supplies no channel yet, so every reading is
    // `unpaired`; the rider HAS paired something, and the banner would say not.
    const stub = stubRideController(idleSnapshot());
    stub.set({
      sensors: [
        {
          id: deviceId('kickr'),
          name: 'KICKR 1F2A',
          role: 'trainer',
          capabilities: ['power', 'cadence', 'speed'],
          state: 'connecting',
        },
      ],
    });
    await show(stub);

    expect(banners()).toEqual([]);
    expect(queryAll(document, '.oyl-metric')).toHaveLength(4);
  });

  it('draws every live number as a Reading at the metric size, with its unit beside it', async () => {
    await show(stubRideController(ridingSnapshot()));

    const cards = queryAll(document, '.oyl-metric');
    expect(cards).toHaveLength(4);
    for (const card of cards) {
      expect(card.querySelector('.oyl-reading.oyl-reading--metric')).not.toBeNull();
    }
    const power = document.querySelector('.oyl-metric--live .oyl-reading');
    expect(power?.querySelector('.oyl-reading__value')?.textContent).toBe('248');
    expect(power?.querySelector('.oyl-reading__unit')?.textContent).toBe('W');
    // The unit is the reading's now, so it is not said again under it.
    expect(document.querySelector('.oyl-metric--live .oyl-metric__note')).toBeNull();
    expect(document.querySelector('.oyl-metric-grid')?.classList).toContain(
      'oyl-metric-grid--live',
    );
  });
});

describe('the storage notice', () => {
  it('says nothing while checkpoints are landing', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);
    expect(document.body.textContent).not.toContain('no room left');
  });

  it('tells the rider not to close the tab when the device is full', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ storage: 'quota-exceeded' });
    await show(stub);

    expect(document.body.textContent).toContain('no room left');
    expect(document.body.textContent).toContain('do not close');
  });

  it('is softer about a transient failure, which retries on its own', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ storage: 'failed' });
    await show(stub);

    expect(document.body.textContent).toContain('next checkpoint will try again');
  });
});

describe('the notice a stopped ride ends on', () => {
  it('says the ride is safe once the last checkpoint has landed', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped' });
    await show(stub);

    expect(document.body.textContent).toContain('every second of it is saved');
    expect(document.body.textContent).toContain('Closing the tab is safe now');
  });

  it('does not say the tab is safe to close when the last checkpoint failed', async () => {
    // ⚠️ Both notices are on screen at once: this one and `StorageNotice`. Two
    // live regions, one saying the device is full and the other saying the ride
    // is saved and the tab is safe — and the rider acts on the reassuring one.
    // The final flush happens inside `confirmStop` and can be refused.
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', storage: 'quota-exceeded' });
    await show(stub);

    expect(document.body.textContent).not.toContain('Closing the tab is safe now');
    expect(document.body.textContent).toContain('Do not close it yet');
    // And the notice that explains why is still there, so the two agree.
    expect(document.body.textContent).toContain('no room left');
  });

  it('says the same about a transient failure, which is equally unsaved', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', storage: 'failed' });
    await show(stub);

    expect(document.body.textContent).not.toContain('Closing the tab is safe now');
    expect(document.body.textContent).toContain('only in this tab');
  });

  /**
   * ⚠️ **These four were added because a mutation SURVIVED.** Deleting the
   * failed-save branch left the suite green: the branches were written and
   * nothing asserted any of them, so a rider whose ride never reached their
   * activities would still have been told it was saved. That is precisely the
   * defect the whole change exists to fix, reintroduced one layer up.
   */
  it('says a working copy was left behind when the checkpoint could not be removed', async () => {
    // ⚠️ Added because a mutation survived: the branch was written and nothing
    // asserted it. A rider who is not told will meet the leftover on the next
    // visit, read it as a ride that failed to save, and press Save — writing a
    // second copy of a ride that is already in their activities.
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'saved', savedActivityId: undefined, leftover: true });
    await show(stub);

    // Still the good news first: the ride IS saved.
    expect(document.body.textContent).toContain('saved to your activities');
    expect(document.body.textContent).toContain('working copy');
    expect(document.body.textContent).toContain('discarding it changes nothing');
  });

  it('says nothing about a working copy when there is not one', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'saved', leftover: false });
    await show(stub);
    expect(document.body.textContent).not.toContain('working copy');
  });

  it('says the ride is in the activities once it actually is', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'saved' });
    await show(stub);
    expect(document.body.textContent).toContain('saved to your activities');
    expect(document.body.textContent).toContain('Closing the tab is safe now');
  });

  it('does not claim the activities have it while the save is still running', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'saving' });
    await show(stub);
    expect(document.body.textContent).toContain('Adding it to your activities');
    expect(document.body.textContent).not.toContain('Closing the tab is safe now');
  });

  it('leads with the ride being safe when the save failed, then says why', async () => {
    // The ride is NOT lost — the checkpoint is deliberately kept — and leading
    // with the failure would read as a lost ride.
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'failed', saveError: 'the device is full' });
    await show(stub);
    const text = document.body.textContent ?? '';
    expect(text).toContain('every second of it is on this device');
    expect(text).toContain('could not be added to your activities');
    expect(text).toContain('the device is full');
    expect(text).toContain('offered back');
    expect(text).not.toContain('Closing the tab is safe now');
  });

  it('says nothing was recorded rather than claiming a save', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'empty' });
    await show(stub);
    expect(document.body.textContent).toContain('Nothing was recorded');
  });
});

describe('#548 — a stopped ride is followed by a way to start another', () => {
  const offered = (): boolean =>
    queryAll<HTMLButtonElement>(document, 'button').some(
      (button) => button.textContent?.trim() === 'Start a new ride',
    );

  it('offers it once the ride is saved, and asks the controller when pressed', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'saved' });
    await show(stub);

    await activateWithKeyboard(buttonNamed('Start a new ride'));
    await settle();
    expect(stub.calls.startNewRide).toBe(1);
    // Nothing else was asked of the controller on the way.
    expect(stub.calls.start).toBe(0);
  });

  it.each(['empty', 'unavailable'] as const)(
    'offers it when the save ended %s, which leaves nothing only in this tab',
    async (saveState) => {
      const stub = stubRideController(ridingSnapshot());
      stub.set({ phase: 'stopped', saveState });
      await show(stub);
      expect(offered()).toBe(true);
    },
  );

  it.each([
    { saveState: 'saving' },
    { saveState: 'failed', saveError: 'the device is full' },
    { saveState: 'saved', storage: 'failed' },
    { saveState: 'saved', storage: 'quota-exceeded' },
  ] as const)('does not offer it while the ride exists only in this tab: %o', async (state) => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', ...state });
    await show(stub);
    expect(offered()).toBe(false);
  });

  it('tells the rider when the controller refuses the press, rather than doing nothing', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'saved' });
    const refusing = { ...stub.controller, startNewRide: async () => Promise.resolve(false) };
    mounted = await mount(<RideView controller={refusing} />);
    await settle();
    expect(document.body.textContent).not.toContain('could not be started');

    await activateWithKeyboard(buttonNamed('Start a new ride'));
    await settle();
    expect(document.body.textContent).toContain('A new ride could not be started yet');
    // Said in a live region, so a screen-reader rider hears it too.
    const notice = queryAll<HTMLElement>(document, '[role="status"], [role="alert"]').find((node) =>
      node.textContent?.includes('could not be started'),
    );
    expect(notice).toBeDefined();
  });

  it('keeps the start control on the idle screen it returns to', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ phase: 'stopped', saveState: 'saved' });
    await show(stub);
    stub.set(idleSnapshot());
    await settle();
    expect(offered()).toBe(false);
    await activateWithKeyboard(buttonNamed('Start recording'));
    await settle();
    expect(stub.calls.start).toBe(1);
  });
});

describe('#565 review — the stop window, driven through the real controller', () => {
  /**
   * `confirmStop` sets `stopped` and only then releases the trainer, flushes
   * the final checkpoint and saves. The 1 Hz tick re-renders the screen all
   * that time, and before #565's review the snapshot could not say the stop
   * was still settling: `saveState` held the previous ride's `unavailable`, so
   * the screen offered *Start a new ride* (which the controller then silently
   * refused) and told the rider "Closing the tab is safe now" before the last
   * write had landed. The checkpoint store is held here so the window stays
   * open long enough to look at.
   */
  let harness: StoreHarness;
  const offered = (): boolean =>
    queryAll<HTMLButtonElement>(document, 'button').some(
      (button) => button.textContent?.trim() === 'Start a new ride',
    );

  afterEach(async () => {
    await harness.destroy();
  });

  it('offers no new ride and never calls the tab safe to close until the stop has settled', async () => {
    harness = createStoreHarness();
    await seedAthletes(harness);
    let held: Promise<void> | undefined;
    let release = (): void => undefined;
    const gate = async (): Promise<void> => {
      if (held !== undefined) {
        await held;
      }
    };
    const store: RecordingCheckpointStore = {
      putRecordingSession: async (record) => {
        await gate();
        return harness.write(async (inner) => inner.putRecordingSession(record));
      },
      appendRecordingChunk: async (chunk) => {
        await gate();
        return harness.write(async (inner) => inner.appendRecordingChunk(chunk));
      },
      readRecordingSessions: async (owner) =>
        harness.write(async (inner) => inner.readRecordingSessions(owner)),
      recoverRecording: async (owner, id) =>
        harness.write(async (inner) => inner.recoverRecording(owner, id)),
      deleteRecordingSession: async (owner, id) =>
        harness.write(async (inner) => inner.deleteRecordingSession(owner, id)),
    };
    const { transport, bench } = createSimulator({ devices: [] });
    let rides = 0;
    const controller = createRideController({
      transport,
      store,
      athleteId: ATHLETE_A,
      newSessionId: () => {
        rides += 1;
        return recordingSessionId(`ride-${String(rides)}`);
      },
      now: () => bench.now,
    });
    mounted = await mount(<RideView controller={controller} />);
    await settle();

    await activateWithKeyboard(buttonNamed('Start recording'));
    await settle();
    for (let second = 0; second < 3; second += 1) {
      bench.advance(seconds(1));
      await controller.tick(bench.now);
    }
    await settle();

    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    controller.armStop();
    const stopping = controller.confirmStop();
    await settle();
    // Straight away, before anything else re-renders the screen…
    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(document.body.textContent).toContain('Do not close the tab yet');
    expect(offered()).toBe(false);

    // …and still so on every tick of the 1 Hz clock while the stop is held.
    bench.advance(seconds(1));
    await controller.tick(bench.now);
    await settle();
    const text = document.body.textContent;
    expect(offered()).toBe(false);
    expect(text).not.toContain('Closing the tab is safe now');
    expect(text).toContain('Do not close the tab yet');

    held = undefined;
    release();
    await stopping;
    await settle();
    expect(offered()).toBe(true);
    expect(document.body.textContent).toContain('Closing the tab is safe now');
    controller.dispose();
  });
});

describe('the ride clock', () => {
  it('reads as hours only once there are some', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3_725)).toBe('1:02:05');
    expect(formatDuration(-1)).toBe('0:00');
  });

  it('is on the screen alongside moving time, each as a reading under its term (#1029)', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    // #1029: two big readings rather than one body-sized line. A term and its
    // reading, so the pair is read "Elapsed 1:02:05", and the digits are a
    // `design/Reading.tsx` — the one place a number's size is decided.
    const times = queryAll(document, '.oyl-ride__group--live dl.oyl-ride__clock > div').map(
      (pair) => ({
        term: pair.querySelector('dt')?.textContent,
        reading: pair.querySelector('dd .oyl-reading .oyl-reading__value')?.textContent,
      }),
    );
    expect(times).toEqual([
      { term: 'Elapsed', reading: '1:02:05' },
      { term: 'Moving', reading: '1:00:00' },
      // #2072: the time of day, in small type as the seconds recorded are.
      { term: 'Clock', reading: undefined },
      { term: 'Recorded', reading: undefined },
    ]);
    expect(document.querySelector('.oyl-ride__time--recorded dd')?.textContent).toBe(
      '3725 seconds',
    );
  });

  it('shows the device’s time of day beside them, HH:MM, as the HUD does (#2072)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(2026, 10, 4, 18, 42, 10));
      await show(stubRideController(ridingSnapshot()));

      const clock = queryAll(document, '.oyl-ride__clock > .oyl-ride__time').find(
        (pair) => pair.querySelector('dt')?.textContent === 'Clock',
      );
      expect(clock?.querySelector('dd')?.textContent).toBe('18:42');
      expect(clock?.classList.contains('oyl-ride__time--small')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('#1029 — the screen with nothing paired fills its width', () => {
  it('draws the Trainer group as one card with no control of its own, not a status line', async () => {
    await show(stubRideController(idleSnapshot()));

    const trainer = document.querySelector('.oyl-ride__group--trainer');
    const card = trainer?.querySelector(':scope > .oyl-trainer-card');
    if (card === null || card === undefined) {
      throw new Error('the Trainer group renders no card with no trainer paired');
    }
    expect(card.textContent).toContain('No trainer:');
    expect(card.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
    // #1442: the banner is the way to Devices; this card only says where.
    expect(card.textContent).toContain('Pair a smart trainer on Devices');
    expect(queryAll(card, 'a, button')).toEqual([]);
    expect(trainer?.querySelector('.oyl-status')).toBeNull();
  });

  it('offers the other ways to ride, after every group, while nothing is paired before a ride', async () => {
    await show(stubRideController(idleSnapshot()));

    const groups = queryAll(document, '.oyl-ride > .oyl-ride__group').map(
      (group) => group.querySelector('h2')?.textContent,
    );
    expect(groups).toEqual(['Live', 'Trainer', 'Sensors', 'Other ways to ride']);
    const other = document.querySelector('.oyl-ride__group--other');
    const links = queryAll<HTMLAnchorElement>(other ?? document, '.oyl-ride-card a');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Choose a route', '#/game'],
      // #2889
      ['Choose a start', '#/ride/open-world'],
      ['Choose a workout', '#/workouts'],
    ]);
    // Free ride is this screen, so it is not offered here.
    expect(other?.textContent).not.toContain('Free ride');
  });

  it('offers them neither once a sensor is paired nor once a ride has started', async () => {
    const stub = stubRideController({ ...idleSnapshot(), sensors: ridingSnapshot().sensors });
    await show(stub);
    expect(document.querySelector('.oyl-ride__group--other')).toBeNull();

    stub.set({ sensors: [], phase: 'recording' });
    await settle();
    expect(document.querySelector('.oyl-ride__group--live .oyl-ride__actions')).not.toBeNull();
    expect(document.querySelector('.oyl-ride__group--other')).toBeNull();
  });
});

describe('the live metrics follow the rider\u2019s units (#238)', () => {
  it('announces a speed in mph for an imperial rider', async () => {
    // The same 9.4 m/s the metric case above reads as 33.8 km/h. 9.4 m/s is
    // 21.03 mph.
    const stub = stubRideController(ridingSnapshot());
    await show(stub, 'imperial');

    const announced = queryAll(document, '.oyl-metric .oyl-visually-hidden').map((node) =>
      node.textContent?.trim(),
    );
    expect(announced).toContain('Speed: 21.0 mph');
    // Power is a watt in both systems, and the sentence beside it must not
    // have moved.
    expect(announced).toContain('Power: 248 W');
  });
});

/**
 * #422 — the three groups `theme.css` §`.oyl-ride` lays out.
 *
 * jsdom performs no layout, so nothing here says where a group IS;
 * `browser/rideview.browser.spec.ts` measures that. What this pins is what the
 * stylesheet is given to place, because a column rule cannot help a control
 * that was rendered outside the column — and the control this is about is the
 * one the owner's tablet hid: the workout.
 */
describe('the screen is three groups, in the order it always was (#422)', () => {
  function headingsIn(selector: string): (string | null)[] {
    return queryAll(document, `${selector} h2, ${selector} h3`).map((each) => each.textContent);
  }

  it('groups the live metrics with the controls that act on the recording', async () => {
    await show(stubRideController(ridingSnapshot()));

    expect(headingsIn('.oyl-ride__group--live')).toEqual(['Live']);
    expect(
      queryAll(document, '.oyl-ride__group--live button').map((each) => each.textContent),
      // #1318: *Lap*, on a ride with no course under it — first since #1430,
      // so Pause stands between it and Stop. #1433: *Zoom* after them, at the
      // end of their row and outside the row of three.
      // #1432: and the touch lock, last.
    ).toEqual(['Lap', 'Pause', 'Stop', 'Zoom', 'Lock']);
  });

  it('puts the workout in the TRAINER group, beside the control it depends on', async () => {
    // ⚠️ `WorkoutPanel` will not offer a workout until the trainer has granted
    // control, and the two were a screen apart on a landscape tablet. They are
    // one group so that a layout cannot separate them again.
    await show(stubRideController(ridingSnapshot()));

    const trainer = document.querySelector('.oyl-ride__group--trainer');
    expect(headingsIn('.oyl-ride__group--trainer')).toEqual(['Trainer', 'Ride a workout']);
    expect(trainer?.querySelector('.oyl-trainer__state')).not.toBeNull();
  });

  it('keeps what is connected in a group of its own', async () => {
    await show(stubRideController(ridingSnapshot()));

    expect(headingsIn('.oyl-ride__group--sensors')).toEqual(['Sensors']);
    // #659: a list and a link, not buttons — pairing moved to Devices.
    expect(queryAll(document, '.oyl-ride__group--sensors li')).toHaveLength(1);
    expect(queryAll(document, '.oyl-ride__group--sensors a[href="#/devices"]')).toHaveLength(1);
  });

  it('leaves nothing outside the three, and leaves them in document order', async () => {
    // The order a screen reader and the tab key meet them in is unchanged from
    // the single column: live, trainer, sensors.
    await show(stubRideController(ridingSnapshot()));

    const groups = queryAll(document, '.oyl-ride > *');
    expect(groups.map((each) => each.className)).toEqual([
      'oyl-ride__group oyl-ride__group--live',
      'oyl-ride__group oyl-ride__group--trainer',
      'oyl-ride__group oyl-ride__group--sensors',
    ]);
    const everyButton = queryAll(document, 'button');
    expect(everyButton.length).toBeGreaterThan(0);
    expect(everyButton.every((each) => each.closest('.oyl-ride__group') !== null)).toBe(true);
  });
});

describe('#526 — a refused notification permission is said in words', () => {
  it('tells the rider the ride is still recording and why there is no notification', async () => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ notificationNotice: RIDE_NOTIFICATION_REFUSED });
    await show(stub);

    expect(document.body.textContent).toContain(RIDE_NOTIFICATION_REFUSED);
    // Still a ride with its controls: the refusal stops nothing.
    buttonNamed('Pause');
  });

  it('says nothing when nothing was refused', async () => {
    const stub = stubRideController(ridingSnapshot());
    await show(stub);

    expect(document.body.textContent).not.toContain('Recording ride” notification');
  });
});

describe('a running workout owns the target — #605', () => {
  const blocks = [{ kind: 'steady' as const, seconds: seconds(600), target: thresholdShare(0.6) }];
  const workout = {
    name: 'Sweet spot',
    status: 'running' as const,
    elapsedSeconds: 120,
    totalSeconds: 600,
    holdingWatts: 150,
    nowRiding: '10 min at 60%',
    fault: undefined,
    rescue: undefined,
    timeline: expandWorkout({ name: 'Sweet spot', blocks }),
  };

  it('does not offer the ERG form while a workout is loaded, and says why', async () => {
    const stub = stubRideController({ ...ridingSnapshot(), workout });
    await show(stub);

    expect(document.querySelector('#oyl-erg-target')).toBeNull();
    expect(document.body.textContent).toContain(MANUAL_ERG_DURING_WORKOUT);
    expect(buttonNamed('End workout and save')).toBeDefined();
    expect(queryAll(document, 'button').map((each) => each.textContent?.trim())).not.toContain(
      'End ERG',
    );
  });

  it('still says what the trainer may be holding when a workout loses its link — #605 review', async () => {
    const riding = ridingSnapshot();
    const stub = stubRideController({
      ...riding,
      workout,
      trainer: {
        ...riding.trainer,
        hasControl: false,
        lost: 'link-lost',
        target: { kind: 'unknown', attempted: 150 } as typeof riding.trainer.target,
      },
    });
    await show(stub);

    const text = document.body.textContent ?? '';
    expect(text).toContain('The trainer may still be holding 150 W — this app can no longer tell.');
    expect(text).not.toContain(MANUAL_ERG_DURING_WORKOUT);
    expect(text).not.toContain('Holding 150 W.');
  });

  /**
   * #605's re-review. The refusal is shown whenever a workout is LOADED and
   * control is held — and a loaded workout is not always setting anything.
   * The words are written out rather than read off the constant, so a
   * rewording that makes them false again is a red test here.
   */
  const ergParagraph = (): string =>
    (document.querySelector('.oyl-trainer__erg')?.textContent ?? '').replace(/\s+/g, ' ');

  it('says the refusal truthfully for a workout that has finished and is still loaded', async () => {
    const stub = stubRideController({
      ...ridingSnapshot(),
      workout: { ...workout, status: 'finished' as const, elapsedSeconds: 600 },
    });
    await show(stub);

    expect(document.querySelector('#oyl-erg-target')).toBeNull();
    expect(ergParagraph()).toBe(
      'ERG, optional: Holding 250 W. End the workout to set a target by hand.',
    );
  });

  it('says it truthfully for a paused workout once control has come back after a lost link', async () => {
    const riding = ridingSnapshot();
    const stub = stubRideController({
      ...riding,
      workout: { ...workout, status: 'paused' as const },
      trainer: {
        ...riding.trainer,
        hasControl: true,
        lost: undefined,
        target: { kind: 'none' },
      },
    });
    await show(stub);

    expect(document.querySelector('#oyl-erg-target')).toBeNull();
    expect(ergParagraph()).toBe(
      'ERG, optional: No target set. The trainer is following your effort. End the workout to set a target by hand.',
    );
  });

  it('offers it again once the workout is gone — the control', async () => {
    const stub = stubRideController({ ...ridingSnapshot(), workout });
    await show(stub);
    stub.set({ workout: undefined });
    await settle();

    expect(document.querySelector('#oyl-erg-target')).not.toBeNull();
    expect(document.body.textContent).not.toContain(MANUAL_ERG_DURING_WORKOUT);
  });
});

describe('#1240 — the Ride screen builds the heart-rate hold context from the rider’s own thresholds', () => {
  const OWNER = toAthleteId('athlete-hold');
  const record = {
    id: workoutId('hold-w'),
    createdBy: OWNER,
    name: 'Hold',
    workout: {
      name: 'Hold',
      blocks: [{ kind: 'steady' as const, seconds: seconds(600), target: thresholdShare(0.6) }],
    },
    createdAt: unixSeconds(1),
    updatedAt: unixSeconds(1),
  };

  async function startFor(thresholds: {
    thresholdPower?: number;
    thresholdHeartRate?: number;
  }): Promise<ReturnType<typeof stubRideController>> {
    const stub = stubRideController(ridingSnapshot());
    const analysis = stubAnalysis(OWNER, [], {
      id: OWNER,
      displayName: 'A',
      createdAt: unixSeconds(1),
      ...(thresholds.thresholdPower === undefined
        ? {}
        : { thresholdPower: watts(thresholds.thresholdPower) }),
      ...(thresholds.thresholdHeartRate === undefined
        ? {}
        : { thresholdHeartRate: beatsPerMinute(thresholds.thresholdHeartRate) }),
    });
    mounted = await mount(
      <RideView
        controller={stub.controller}
        workouts={workoutStub(OWNER, [record])}
        analysis={analysis}
      />,
    );
    await settle();
    await activateWithKeyboard(buttonNamed('Ride Hold'));
    await settle();
    return stub;
  }

  it('own power and heart rate: the workout starts with a hold context from them, assumed nothing', async () => {
    const stub = await startFor({ thresholdPower: 250, thresholdHeartRate: 170 });
    expect(stub.calls.startWorkoutWith).toStrictEqual([
      {
        thresholdPower: 250,
        heartRateHold: {
          thresholdHeartRate: 170,
          assumed: { power: false, heartRate: false },
        },
        // #1244: no switch was offered, so re-plans are off.
        choices: {},
      },
    ]);
  });

  it('a stored threshold power above the maximum: no workout can be started against it', async () => {
    // A row saved before the maximum existed. The Ride screen reads it as
    // not set, so it offers no *Ride* and says to set a threshold first.
    const stub = stubRideController(ridingSnapshot());
    mounted = await mount(
      <RideView
        controller={stub.controller}
        workouts={workoutStub(OWNER, [record])}
        analysis={stubAnalysis(OWNER, [], {
          id: OWNER,
          displayName: 'A',
          createdAt: unixSeconds(1),
          thresholdPower: watts(2000),
        })}
      />,
    );
    for (let turn = 0; turn < 5; turn += 1) await settle();

    expect(
      queryAll(mounted.container, 'button').some((each) => each.textContent === 'Ride Hold'),
    ).toBe(false);
    expect(mounted.container.textContent).toContain(
      'Set your threshold power on the Analysis screen first',
    );
    expect(stub.calls.startWorkoutWith).toStrictEqual([]);
  });

  it('own power without a heart rate: no context, so every hold block rides steady and says why', async () => {
    const stub = await startFor({ thresholdPower: 250 });
    expect(stub.calls.startWorkoutWith).toStrictEqual([
      { thresholdPower: 250, heartRateHold: undefined, choices: {} },
    ]);
  });
});

describe('#1244 — re-plans on the Ride screen: the switch, and Keep the plan', () => {
  const OWNER = toAthleteId('athlete-replan');
  const record = {
    id: workoutId('replan-w'),
    createdBy: OWNER,
    name: 'Tempo',
    workout: {
      name: 'Tempo',
      blocks: [{ kind: 'steady' as const, seconds: seconds(600), target: thresholdShare(0.6) }],
    },
    createdAt: unixSeconds(1),
    updatedAt: unixSeconds(1),
  };
  const theSwitch = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('input[role="switch"]');

  async function showFor(
    stub: ReturnType<typeof stubRideController>,
    thresholds: { thresholdHeartRate?: number } = { thresholdHeartRate: 170 },
  ): Promise<void> {
    mounted = await mount(
      <RideView
        controller={stub.controller}
        workouts={workoutStub(OWNER, [record])}
        analysis={stubAnalysis(OWNER, [], {
          id: OWNER,
          displayName: 'A',
          createdAt: unixSeconds(1),
          thresholdPower: watts(250),
          ...(thresholds.thresholdHeartRate === undefined
            ? {}
            : { thresholdHeartRate: beatsPerMinute(thresholds.thresholdHeartRate) }),
        })}
      />,
    );
    await settle();
  }

  it('offers no switch when the controller says no re-plan could happen', async () => {
    await showFor(stubRideController(ridingSnapshot()));
    expect(theSwitch()).toBeNull();
  });

  it('offers no switch without the rider’s own threshold heart rate — H1', async () => {
    await showFor(stubRideController(ridingSnapshot(), true), {});
    expect(theSwitch()).toBeNull();
  });

  it('starts a workout with re-plans off unless the rider turned the switch on', async () => {
    const stub = stubRideController(ridingSnapshot(), true);
    await showFor(stub);
    expect(theSwitch()?.checked).toBe(false);
    await activateWithKeyboard(buttonNamed('Ride Tempo'));
    await settle();
    expect(stub.calls.startWorkoutWith.map((each) => each.choices)).toStrictEqual([{}]);

    await activateWithKeyboard(theSwitch() as HTMLElement);
    // #1329: switched on, the button reads "Ride, with re-plans".
    await activateWithKeyboard(buttonNamed(`${RIDE_WITH_REPLANS}: Tempo`));
    await settle();
    expect(stub.calls.startWorkoutWith.map((each) => each.choices)).toStrictEqual([
      {},
      { replans: true },
    ]);
  });

  it('hands Keep the plan to the controller', async () => {
    const stub = stubRideController({
      ...ridingSnapshot(),
      workout: {
        name: 'Tempo',
        status: 'running',
        elapsedSeconds: 60,
        totalSeconds: 600,
        holdingWatts: 150,
        nowRiding: '10 min at 60%',
        fault: undefined,
        rescue: undefined,
        timeline: expandWorkout(record.workout),
        replan: {
          waiting: { revision: 1, sentence: 'Main set ended early, so the cool-down is next.' },
          kept: false,
          notice: undefined,
        },
      },
    });
    await showFor(stub);
    await activateWithKeyboard(buttonNamed('Keep the plan'));
    expect(stub.calls.keepThePlan).toBe(1);
  });

  it('hands Switch re-plans off to the controller, and offers it only while re-plans are on', async () => {
    const running = (replan: NonNullable<RideWorkoutSnapshot['replan']> | undefined) => ({
      ...ridingSnapshot(),
      workout: {
        name: 'Tempo',
        status: 'running' as const,
        elapsedSeconds: 60,
        totalSeconds: 600,
        holdingWatts: 150,
        nowRiding: '10 min at 60%',
        fault: undefined,
        rescue: undefined,
        timeline: expandWorkout(record.workout),
        ...(replan === undefined ? {} : { replan }),
      },
    });
    const on = stubRideController(
      running({ waiting: undefined, kept: false, notice: undefined, off: false }),
    );
    await showFor(on);
    await activateWithKeyboard(buttonNamed('Switch re-plans off'));
    expect(on.calls.switchReplansOff).toBe(1);
    expect(on.calls.endWorkout).toBe(0);
    mounted?.unmount();

    // A workout started with the switch off has no re-plans to switch off.
    await showFor(stubRideController(running(undefined)));
    expect([...document.querySelectorAll('button')].map((each) => each.textContent)).not.toContain(
      'Switch re-plans off',
    );
  });
});

/**
 * #1307: the running workout's graph is the Ride screen's own group, after
 * the trainer group — `theme.css` §"THE WORKOUT'S GRAPH ON THE RIDE SCREEN"
 * decides where it is drawn, and `browser/rideview.browser.spec.ts` measures
 * that. ⚠️ jsdom does no layout: what is held here is the document.
 */
describe('#1307 — the running workout’s graph, in a group of its own', () => {
  const workout = (
    overrides: Partial<NonNullable<ReturnType<typeof ridingSnapshot>['workout']>> = {},
  ): NonNullable<ReturnType<typeof ridingSnapshot>['workout']> => ({
    name: 'Sweet spot',
    status: 'running',
    elapsedSeconds: 150,
    totalSeconds: 600,
    holdingWatts: 150,
    nowRiding: '10 min at 60%',
    fault: undefined,
    rescue: undefined,
    thresholdWatts: 250,
    trace: [{ at: 150, target: 150, power: 152, heartRate: undefined, range: undefined }],
    timeline: expandWorkout({
      name: 'Sweet spot',
      blocks: [{ kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) }],
    }),
    ...overrides,
  });

  const riding = (running: ReturnType<typeof workout> | undefined) => {
    const stub = stubRideController(ridingSnapshot());
    stub.set({ workout: running });
    return stub;
  };

  const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
  const after = (earlier: Element | null | undefined, later: Element | null | undefined): boolean =>
    earlier !== null &&
    earlier !== undefined &&
    later !== null &&
    later !== undefined &&
    (earlier.compareDocumentPosition(later) & FOLLOWING) === FOLLOWING;

  it('draws the graph from the snapshot the sentences are written from', async () => {
    const running = workout();
    await show(riding(running));
    const graph = document.querySelector(
      '.oyl-ride__group--graph [data-oyl-workout-graph="panel"] [role="img"]',
    );
    expect(graph?.getAttribute('aria-label')).toBe(workoutGraphText(running));
    expect(graph?.getAttribute('aria-label')).toContain(
      'Target the trainer last confirmed: 150 W.',
    );
    expect(graph?.querySelector('.oyl-workout-graph__now')?.getAttribute('data-fraction')).toBe(
      '0.2500',
    );
    expect(graph?.querySelector('.oyl-workout-graph__power')).not.toBeNull();
    expect(queryAll(document, '[data-oyl-workout-graph]')).toHaveLength(1);
  });

  it('puts it after the trainer group, with Sensors put away (D4): every control and sentence first', async () => {
    await show(riding(workout()));
    const group = document.querySelector('.oyl-ride__group--graph');
    const trainer = document.querySelector('.oyl-ride__group--trainer');
    // A direct child of the grid: `theme.css` places it by that.
    expect(group?.parentElement?.classList.contains('oyl-ride')).toBe(true);
    expect(trainer?.contains(group ?? null)).toBe(false);
    expect(after(document.querySelector('.oyl-ride__group--live'), group)).toBe(true);
    expect(after(trainer, group)).toBe(true);
    // D4, #3837: Sensors is put away while the workout runs, so nothing follows it.
    expect(document.querySelector('.oyl-ride__group--sensors')).toBeNull();
    // The workout's own control and sentences are before it, where they were.
    expect(after(buttonNamed('End workout and save'), group)).toBe(true);
    const sentences = queryAll(document, '.oyl-ride__group--trainer p').map(
      (each) => each.textContent ?? '',
    );
    // #3658: the Now card says which block of how many after the same words.
    expect(
      sentences.filter((each) => each.startsWith('Now: 10 min at 60% · block 1 of ')),
    ).toHaveLength(1);
    expect(sentences).toContain('Holding 150 W.');
    // And it adds nothing to the tab order.
    expect(queryAll(group ?? document, 'button, a, input, select, [tabindex]')).toEqual([]);
  });

  it('draws what the trainer holds when that is not what the plan asks — #1297', async () => {
    // 60 % of 250 W is 150 W; the trainer confirmed 180 W.
    await show(riding(workout({ holdingWatts: 180 })));
    expect(
      document.querySelector('.oyl-ride__group--graph [role="img"]')?.getAttribute('aria-label'),
    ).toContain('Target the trainer last confirmed: 180 W, where the plan asks for 150 W.');
  });

  it('draws no graph, and no empty group, with no workout', async () => {
    await show(riding(undefined));
    expect(document.querySelector('.oyl-ride__group--graph')).toBeNull();
    expect(document.querySelector('[data-oyl-workout-graph]')).toBeNull();
  });

  it('keeps the whole plan on the screen once it is ridden, and the live lanes go — #3669', async () => {
    await show(riding(workout({ status: 'finished' })));
    const group = document.querySelector('.oyl-ride__group--graph');
    const lanes = queryAll(document, '[data-oyl-workout-graph] [data-oyl-lane]');
    expect(lanes.map((lane) => lane.getAttribute('data-oyl-lane'))).toEqual(['plan']);
    expect(group?.querySelector('.oyl-workout-graph__caption')?.textContent).toMatch(
      /^Workout complete · /,
    );
    expect(
      group?.querySelector('[class*="__now"], .oyl-workout-graph__elapsed'),
      'a mark of now on a workout that is over',
    ).toBeNull();
    // Sensors come back with the end of the workout, after it (D4, #3837).
    expect(document.querySelector('.oyl-ride__group--sensors')).not.toBeNull();
  });

  it('keeps drawing it while the workout is paused', async () => {
    await show(riding(workout({ status: 'paused' })));
    expect(document.querySelector('.oyl-ride__group--graph [role="img"]')).not.toBeNull();
  });
});
