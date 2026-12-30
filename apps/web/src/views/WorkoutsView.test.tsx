// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The workouts screen (#14) — the library and the builder.
 *
 * What is asserted here rather than in `build.ts` and `library.ts` is what a
 * *rider* is told and what gets written: the two pure modules decide, and this
 * file proves the screen reports the decision rather than something adjacent
 * to it.
 *
 * The claim running through it, and it is `RoutesView.test.tsx`'s: **the screen
 * reports what was written, never what was asked for.** A screen that showed a
 * target it did not store is one where a rider rides a different session from
 * the one on the page — and here the difference reaches a trainer.
 */

import { athleteId as toAthleteId, workoutId, type WorkoutRecord } from '@onyourleft/store';
import {
  beatsPerMinute,
  seconds,
  thresholdShare,
  unixSeconds,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { afterEach, describe, expect, it } from 'vitest';

import { accessibleName } from '../a11y/audit';
import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { RIDE_SIZE_CLASS } from '../design/Button';
import {
  activateWithKeyboard,
  chooseOption,
  mount,
  queryAll,
  settle,
  submitForm,
  typeInto,
  type Mounted,
} from '../testing/mount';
import { liveRegionsSaying, timesSaid } from '../testing/said-once';
import type { DownloadableFile, SaveFile } from '../transfer/store-port';
import {
  markChangedBySync,
  SYNC_CHANGED_WORKOUTS_STORAGE_KEY,
  workoutsChangedBySync,
} from '../workouts/changed-by-sync';
import { hrefForRidingSaved } from '../workouts/saved-ride';
import { WORKOUT_LIST_LIMIT } from '../workouts/store-port';
import { workoutStub, type WorkoutStub } from '../workouts/testing';
import { scriptedAppFiles } from '../testing/app-files';
import { WorkoutsView } from './WorkoutsView';

const ATHLETE = toAthleteId('athlete-a');

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function workout(overrides: Partial<WorkoutRecord> = {}): WorkoutRecord {
  const blocks: readonly WorkoutBlock[] = [
    { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
  ];
  return {
    id: workoutId('workout-1'),
    createdBy: ATHLETE,
    name: 'Sweet spot',
    workout: { name: 'Sweet spot', blocks },
    createdAt: unixSeconds(1_700_000_000),
    updatedAt: unixSeconds(1_700_000_000),
    ...overrides,
  };
}

/**
 * `selected` is the id in `#/workouts/selected/<id>` — #670. A saved workout's
 * own facts and controls are drawn once it is chosen, in the detail pane.
 */
async function render(
  stub: WorkoutStub | undefined,
  now = 1_700_000_500,
  selected?: string,
): Promise<Mounted> {
  const view = await mount(<WorkoutsView port={stub} now={() => now} selected={selected} />);
  await settle();
  mounted = view;
  return view;
}

async function renderWithSave(
  stub: WorkoutStub,
  saved: DownloadableFile[],
  now = 1_700_000_500,
): Promise<Mounted> {
  const view = await mount(
    <WorkoutsView
      port={stub}
      now={() => now}
      selected="workout-1"
      save={(file) => {
        saved.push(file);
        return Promise.resolve('downloads');
      }}
    />,
  );
  await settle();
  mounted = view;
  return view;
}

/**
 * The form a field belongs to.
 *
 * ⚠️ `closest('form')` rather than `form:has(#id)` — jsdom's selector engine
 * does not implement `:has()`, and it returns `null` for it rather than
 * throwing, so the version using it failed at `dispatchEvent` with a message
 * about `null` and said nothing about selectors.
 */
function formOf(input: HTMLElement): HTMLFormElement {
  const form = input.closest('form');
  if (form === null) throw new Error('that field is not in a form');
  return form;
}

function buttonSaying(root: ParentNode, text: string): HTMLElement | undefined {
  return queryAll<HTMLButtonElement>(root, 'button').find((button) =>
    (button.textContent ?? '').includes(text),
  );
}

function field(root: ParentNode, id: string): HTMLInputElement {
  const input = root.querySelector<HTMLInputElement>(`#${id}`);
  if (input === null) throw new Error(`no field ${id} on this screen`);
  return input;
}

describe('the library', () => {
  it('lists a saved workout by name, length and shape', async () => {
    const view = await render(workoutStub(ATHLETE, [workout()]), undefined, 'workout-1');
    const text = view.container.textContent ?? '';
    expect(text).toContain('Sweet spot');
    expect(text).toContain('10 min');
    expect(text).toContain('10 min at 60%');
  });

  it('states its own read budget rather than reading everything', async () => {
    // ⚠️ An unbounded read on a growing library is a screen that gets slower
    // every month until somebody notices.
    const stub = workoutStub(ATHLETE, [workout()]);
    await render(stub);
    expect(stub.lastLimit()).toBe(WORKOUT_LIST_LIMIT);
  });

  it('says so when there is nothing saved', async () => {
    const view = await render(workoutStub(ATHLETE));
    expect(view.container.textContent).toContain('No workouts saved on this device yet');
  });

  it('still renders when the local store throws', async () => {
    // There is no network to be offline from: a store that throws is what that
    // failure looks like on this device, and the screen says so rather than
    // rendering nothing.
    const stub = workoutStub(ATHLETE, [workout()]);
    stub.failNextList();
    const view = await render(stub);
    expect(view.container.textContent).toContain('not a connection problem');
  });

  it('says what a browser with no local store can and cannot do', async () => {
    const view = await render(undefined);
    expect(view.container.textContent).toContain('Nothing has been lost');
  });
});

describe('a saved workout’s card — #3665', () => {
  const hourAndFive = workout({
    id: workoutId('workout-65'),
    name: 'An hour and five',
    workout: {
      name: 'An hour and five',
      blocks: [
        { kind: 'steady', seconds: seconds(3600), target: thresholdShare(0.6) },
        { kind: 'steady', seconds: seconds(300), target: thresholdShare(1.8) },
      ],
    },
  });

  function card(view: Mounted, id: string): HTMLElement {
    const link = view.container.querySelector(`[data-oyl-list="saved"] a[data-oyl-select="${id}"]`);
    const found = link?.closest<HTMLElement>('li');
    if (found === null || found === undefined) throw new Error(`no card for ${id}`);
    return found;
  }

  it('shows a 65-minute workout’s length as two value-unit pairs, read as “1 h 5 min”', async () => {
    const view = await render(workoutStub(ATHLETE, [hourAndFive]));
    const shown = card(view, 'workout-65');
    const length = shown.querySelector('.oyl-workout-card__length');
    expect(length?.textContent).toBe('1 h 5 min');
    expect(
      queryAll(length as HTMLElement, '.oyl-reading').map((reading) => [
        reading.querySelector('.oyl-reading__value')?.textContent,
        reading.querySelector('.oyl-reading__unit')?.textContent,
      ]),
    ).toEqual([
      ['1', 'h'],
      ['5', 'min'],
    ]);
    expect(shown.querySelector('.oyl-workout-card__facts')?.textContent).toBe(
      'Hardest 180% of threshold',
    );
  });

  it('draws every card on one scale, so a 180 % peak does not move its threshold rule', async () => {
    const view = await render(workoutStub(ATHLETE, [hourAndFive, workout()]));
    const rules = ['workout-65', 'workout-1'].map(
      (id) => card(view, id).querySelector('svg .oyl-block-chart__rule')?.getAttribute('d') ?? '',
    );
    // 100 % of 150 %: a third of the drawing's height from its top.
    expect(rules).toEqual(['M0 33.33L1000 33.33', 'M0 33.33L1000 33.33']);
  });
});

describe('building a workout', () => {
  it('writes the target a rider typed as a share of threshold, not as the number', async () => {
    // ⚠️ The assertion this screen exists for. `65` on the form is `0.65` in
    // the record, and the same digits stored unconverted would ask a trainer
    // for sixty-five times the rider's threshold.
    const stub = workoutStub(ATHLETE);
    const view = await render(stub);

    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    await typeInto(field(view.container, 'workout-name'), 'Tempo');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();

    const saved = stub.rows()[0];
    expect(saved?.name).toBe('Tempo');
    expect(saved?.workout.blocks).toEqual([{ kind: 'steady', seconds: 600, target: 0.65 }]);
  });

  it('shows a block in the workout before it is saved', async () => {
    const view = await render(workoutStub(ATHLETE));
    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    expect(view.container.textContent).toContain('10 min at 65%');
  });

  it('offers the interval fields only for an intervals block', async () => {
    const view = await render(workoutStub(ATHLETE));
    expect(view.container.querySelector('#block-repeats')).toBeNull();

    const kind = view.container.querySelector<HTMLSelectElement>('#block-kind');
    if (kind === null) throw new Error('no kind picker');
    await chooseOption(kind, 'intervals');
    expect(view.container.querySelector('#block-repeats')).not.toBeNull();
    expect(view.container.querySelector('#block-easy-percent')).not.toBeNull();
  });

  it('hides the target field for a free ride, because there is no target', async () => {
    // ⚠️ A free ride releases the trainer. A form that asked for a target here
    // would be asking a rider to describe the one instruction the player is
    // careful never to send.
    const view = await render(workoutStub(ATHLETE));
    const kind = view.container.querySelector<HTMLSelectElement>('#block-kind');
    if (kind === null) throw new Error('no kind picker');
    await chooseOption(kind, 'free-ride');
    expect(view.container.querySelector('#block-percent')).toBeNull();
  });

  it('shows a refusal and writes nothing', async () => {
    const stub = workoutStub(ATHLETE);
    const view = await render(stub);
    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '900');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);

    expect(view.container.textContent).toContain('20% to 300%');
    expect(view.container.textContent).not.toContain('10 min at 900%');
    expect(stub.rows()).toEqual([]);
  });

  it('shows an Add block refusal inside its own form, beside the button, and a save refusal above the list — #1165', async () => {
    const view = await render(workoutStub(ATHLETE));
    const addForm = (): Element | null =>
      view.container.querySelector('form[aria-label="Add a block"]');
    const warnings = (): string[] =>
      queryAll(view.container, '.oyl-status').map((each) => each.textContent ?? '');

    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '900');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    const refused = queryAll(view.container, '.oyl-status').find((each) =>
      (each.textContent ?? '').includes('20% to 300%'),
    );
    expect(refused?.closest('form')).toBe(addForm());
    // Right before the button pressed, and announced (it is the press's answer).
    expect(refused?.nextElementSibling?.textContent).toBe('Add block');
    expect(refused?.getAttribute('role')).toBe('status');
    expect(warnings()).toHaveLength(1);

    // A save refused next replaces it, above the list, as one message.
    await typeInto(field(view.container, 'workout-name'), 'Empty');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();
    const saveRefused = queryAll(view.container, '.oyl-status').find((each) =>
      (each.textContent ?? '').includes('Add at least one block'),
    );
    expect(saveRefused).toBeDefined();
    expect(saveRefused?.closest('form')).toBeNull();
    expect(warnings()).toHaveLength(1);

    // And a block added clears every refusal.
    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    expect(warnings()).toEqual([]);
  });

  it('a refused Add block followed by a valid one leaves no warning — #1165', async () => {
    const view = await render(workoutStub(ATHLETE));
    const warnings = (): string[] =>
      queryAll(view.container, '.oyl-status').map((each) => each.textContent ?? '');

    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '900');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    expect(warnings()).toHaveLength(1);

    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    expect(warnings()).toEqual([]);
  });

  it('a refused Add block replaces a refused save, so one warning shows, inside the form — #1165', async () => {
    const view = await render(workoutStub(ATHLETE));
    const warnings = (): Element[] => queryAll(view.container, '.oyl-status');

    await typeInto(field(view.container, 'workout-name'), 'Empty');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]?.closest('form')).toBeNull();

    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '900');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]?.closest('form')?.getAttribute('aria-label')).toBe('Add a block');
  });

  it('refuses a heart-rate hold whose range is under 6 bpm, and keeps what was typed — #1241', async () => {
    const stub = workoutStub(ATHLETE);
    const view = await render(stub);
    const kind = view.container.querySelector<HTMLSelectElement>('#block-kind');
    if (kind === null) throw new Error('no kind picker');
    await chooseOption(kind, 'heart-rate-hold');
    await typeInto(field(view.container, 'block-minutes'), '30');
    await typeInto(field(view.container, 'block-percent'), '55');
    await typeInto(field(view.container, 'block-ceiling-percent'), '80');
    await typeInto(field(view.container, 'block-low-bpm'), '130');
    await typeInto(field(view.container, 'block-high-bpm'), '134');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);

    expect(view.container.textContent).toContain('at least 6 bpm above its bottom');
    expect(view.container.textContent).not.toContain('holding 130–134 bpm');
    expect(field(view.container, 'block-low-bpm').value).toBe('130');
    expect(field(view.container, 'block-high-bpm').value).toBe('134');
    expect(field(view.container, 'block-ceiling-percent').value).toBe('80');

    // A ceiling over the ruled 85 % is refused the same way.
    await typeInto(field(view.container, 'block-high-bpm'), '140');
    await typeInto(field(view.container, 'block-ceiling-percent'), '90');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    expect(view.container.textContent).toContain('at most 85% of your threshold');
    expect(field(view.container, 'block-ceiling-percent').value).toBe('90');
    expect(stub.rows()).toEqual([]);
  });

  it('lists a saved heart-rate hold by its range, and quotes no watts — #1241', async () => {
    const view = await render(
      workoutStub(ATHLETE, [
        workout({
          name: 'Endurance hold',
          workout: {
            name: 'Endurance hold',
            blocks: [
              {
                kind: 'heart-rate-hold',
                seconds: seconds(1800),
                range: { low: beatsPerMinute(130), high: beatsPerMinute(140) },
                startShare: thresholdShare(0.55),
                ceilingShare: thresholdShare(0.8),
              },
            ],
          },
        }),
      ]),
      undefined,
      'workout-1',
    );
    expect(view.container.textContent).toContain('30 min holding 130–140 bpm');
    expect(view.container.textContent).not.toMatch(/\d\s?W\b/);
  });

  it('refuses to save a workout with no blocks', async () => {
    const stub = workoutStub(ATHLETE);
    const view = await render(stub);
    await typeInto(field(view.container, 'workout-name'), 'Empty');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();

    expect(view.container.textContent).toContain('Add at least one block');
    expect(stub.rows()).toEqual([]);
  });

  it('refuses to save a workout with no name', async () => {
    const stub = workoutStub(ATHLETE);
    const view = await render(stub);
    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();

    expect(view.container.textContent).toContain('Give this workout a name');
    expect(stub.rows()).toEqual([]);
  });

  it('lets a block be removed before the workout is saved', async () => {
    const view = await render(workoutStub(ATHLETE));
    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    await activateWithKeyboard(buttonSaying(view.container, 'Remove block 1') as HTMLElement);
    expect(view.container.textContent).toContain('No blocks yet');
  });

  it('keeps the kind after adding a block, and clears everything else', async () => {
    // A rider adding six intervals blocks should not re-pick "Intervals" six
    // times, and a rider who wanted a different kind is one click from it.
    const view = await render(workoutStub(ATHLETE));
    const kind = view.container.querySelector<HTMLSelectElement>('#block-kind');
    if (kind === null) throw new Error('no kind picker');
    await chooseOption(kind, 'free-ride');
    await typeInto(field(view.container, 'block-minutes'), '7');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);

    expect(view.container.querySelector<HTMLSelectElement>('#block-kind')?.value).toBe('free-ride');
    expect(field(view.container, 'block-minutes').value).toBe('');
  });
});

describe('deleting a workout asks first', () => {
  it('names the workout in the confirmation', async () => {
    const view = await render(workoutStub(ATHLETE, [workout()]), undefined, 'workout-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete: Sweet spot') as HTMLElement);
    expect(document.body.textContent).toContain('Delete “Sweet spot”?');
  });

  it('puts the safe answer first, filled and focused, and the delete as danger (#1002)', async () => {
    const view = await render(workoutStub(ATHLETE, [workout()]), undefined, 'workout-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete: Sweet spot') as HTMLElement);
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    const keep = buttonSaying(document.body, 'Keep it') as HTMLElement;
    const remove = buttonSaying(document.body, 'Delete “Sweet spot”') as HTMLElement;
    expect(document.activeElement).toBe(keep);
    expect(keep.className).toBe('oyl-button');
    expect(remove.className).toContain('oyl-button--danger');
  });

  it('keeps it when the rider says so', async () => {
    const stub = workoutStub(ATHLETE, [workout()]);
    const view = await render(stub, undefined, 'workout-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete: Sweet spot') as HTMLElement);
    await activateWithKeyboard(buttonSaying(document.body, 'Keep it') as HTMLElement);
    await settle();
    expect(stub.rows()).toHaveLength(1);
  });

  it('deletes it on the second press, and the row goes', async () => {
    const stub = workoutStub(ATHLETE, [workout()]);
    const view = await render(stub, undefined, 'workout-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete: Sweet spot') as HTMLElement);
    await activateWithKeyboard(buttonSaying(document.body, 'Delete “Sweet spot”') as HTMLElement);
    await settle();
    expect(stub.rows()).toEqual([]);
    // What the shell does when the delete moves the hash back to the list:
    // the builder is drawn again, and the sentence with it.
    await view.rerender(<WorkoutsView port={stub} now={() => 1_700_000_500} />);
    await settle();
    expect(view.container.textContent).toContain('Deleted “Sweet spot”');
  });

  it('takes the workout’s changed-by-sync mark with it, and leaves another workout’s', async () => {
    // Marked as a sync marks them, in this device's own storage.
    markChangedBySync(localStorage, 'workout-1', 1);
    markChangedBySync(localStorage, 'workout-other', 1);
    try {
      const stub = workoutStub(ATHLETE, [workout()]);
      const view = await render(stub, undefined, 'workout-1');
      // Asking is not deleting: the mark is still there at the question.
      await activateWithKeyboard(buttonSaying(view.container, 'Delete: Sweet spot') as HTMLElement);
      expect(workoutsChangedBySync(localStorage).has('workout-1')).toBe(true);
      await activateWithKeyboard(buttonSaying(document.body, 'Delete “Sweet spot”') as HTMLElement);
      await settle();
      expect(stub.rows()).toEqual([]);
      // Read back as the Ride screen reads it.
      expect([...workoutsChangedBySync(localStorage)]).toStrictEqual(['workout-other']);
    } finally {
      localStorage.removeItem(SYNC_CHANGED_WORKOUTS_STORAGE_KEY);
    }
  });
});

describe('#3671 — the builder on a grid, its profile always there', () => {
  const frame = (root: ParentNode): HTMLElement | null =>
    root.querySelector<HTMLElement>('[data-oyl-builder-profile]');
  const rows = (root: ParentNode): HTMLElement[] =>
    queryAll<HTMLElement>(root, '.oyl-builder-blocks__row');

  async function addSteady(view: Mounted, minutes: string, percent: string): Promise<void> {
    await typeInto(field(view.container, 'block-minutes'), minutes);
    await typeInto(field(view.container, 'block-percent'), percent);
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
  }

  it('draws the profile frame before the first block, holding the sentence; the same element then holds the drawing', async () => {
    const view = await render(workoutStub(ATHLETE));
    const before = frame(view.container);
    expect(before).not.toBeNull();
    expect(before?.textContent).toContain('No blocks yet. Add one above.');
    expect(before?.querySelector('[data-oyl-profile-chart]')).not.toBeNull();

    await addSteady(view, '10', '65');
    const after = frame(view.container);
    expect(after).toBe(before);
    expect(after?.textContent).not.toContain('No blocks yet.');
    expect(after?.querySelector('path.oyl-block-chart__band-endurance')).not.toBeNull();
  });

  it('lists each block as a row: number, kind, the domain’s words and Remove; removing the first renumbers the second', async () => {
    const view = await render(workoutStub(ATHLETE));
    await addSteady(view, '10', '60');
    await addSteady(view, '15', '50');
    expect(rows(view.container).map((row) => row.textContent)).toEqual([
      '1Steady10 min at 60%Remove block 1',
      '2Steady15 min at 50%Remove block 2',
    ]);
    // Each row's control is a button named as it always was.
    expect(rows(view.container).map((row) => row.querySelector('button')?.textContent)).toEqual([
      'Remove block 1',
      'Remove block 2',
    ]);

    await activateWithKeyboard(buttonSaying(view.container, 'Remove block 1') as HTMLElement);
    expect(rows(view.container).map((row) => row.textContent)).toEqual([
      '1Steady15 min at 50%Remove block 1',
    ]);
  });

  it('says “Block N added” in one polite live region after each add, N the new block’s place — #4542', async () => {
    const view = await render(workoutStub(ATHLETE));
    const form = view.container.querySelector('form[aria-label="Add a block"]') as HTMLElement;
    const line = (): string | undefined =>
      form.querySelector('[data-oyl-block-added]')?.textContent;
    expect(line()).toBeUndefined();
    await addSteady(view, '10', '60');
    expect(line()).toBe('Block 1 added');
    await addSteady(view, '15', '50');
    expect(line()).toBe('Block 2 added');
    expect(timesSaid(view.container, 'Block 2 added')).toBe(1);
    expect(liveRegionsSaying(view.container, 'Block 2 added')).toBe(1);
    // Focus is not moved off the button that was pressed.
    expect(document.activeElement?.textContent).toBe('Add block');
  });

  it('replaces the “Block N added” line on the next add, so the same words are announced again — #4542', async () => {
    const view = await render(workoutStub(ATHLETE));
    const said = (): Element | null => view.container.querySelector('[data-oyl-block-added]');
    await addSteady(view, '10', '60');
    const one = said();
    await addSteady(view, '15', '50');
    // A new line, not the old one's words changed.
    expect(said()).not.toBe(one);
    const first = said();
    expect(first?.textContent).toBe('Block 2 added');
    await activateWithKeyboard(buttonSaying(view.container, 'Remove block 2') as HTMLElement);
    expect(said()).toBeNull();
    await addSteady(view, '20', '55');
    expect(said()?.textContent).toBe('Block 2 added');
    expect(said()).not.toBe(first);
  });

  it('keeps the “Block N added” region mounted and empty from load, swapping only the line inside it — #4542', async () => {
    const view = await render(workoutStub(ATHLETE));
    const form = view.container.querySelector('form[aria-label="Add a block"]') as HTMLElement;
    const region = (): Element | null => form.querySelector('[data-oyl-block-added-region]');
    const atLoad = region();
    // There from load, a polite live region, and saying and showing nothing.
    expect(atLoad?.getAttribute('role')).toBe('status');
    expect(atLoad?.textContent).toBe('');
    expect(atLoad?.childElementCount).toBe(0);
    await addSteady(view, '10', '60');
    // The same region, now holding the line: the change is INSIDE it.
    expect(region()).toBe(atLoad);
    expect(atLoad?.textContent).toBe('Block 1 added');
    // The line is not a live region of its own, so the words are said once.
    expect(liveRegionsSaying(view.container, 'Block 1 added')).toBe(1);
    await activateWithKeyboard(buttonSaying(view.container, 'Remove block 1') as HTMLElement);
    expect(region()).toBe(atLoad);
    expect(atLoad?.textContent).toBe('');
  });

  it('clears the “Block N added” line when a workout is saved — #4542', async () => {
    const view = await render(workoutStub(ATHLETE));
    const said = (): Element | null => view.container.querySelector('[data-oyl-block-added]');
    await addSteady(view, '10', '60');
    expect(said()?.textContent).toBe('Block 1 added');
    await typeInto(field(view.container, 'workout-name'), 'Tempo');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();
    expect(view.container.textContent).toContain('Saved “Tempo”.');
    // The list is empty after a save, so no line may still name a block in it.
    expect(said()).toBeNull();
    expect(view.container.textContent).not.toContain('Block 1 added');
  });

  it('clears the “Block N added” line when an add is refused, so only the refusal speaks — #4542', async () => {
    const view = await render(workoutStub(ATHLETE));
    const form = view.container.querySelector('form[aria-label="Add a block"]') as HTMLElement;
    const said = (): Element | null => form.querySelector('[data-oyl-block-added]');
    await addSteady(view, '10', '60');
    expect(said()?.textContent).toBe('Block 1 added');
    // Minutes left empty: the add is refused.
    await typeInto(field(view.container, 'block-percent'), '70');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    const regions = queryAll(form, '[role="status"], [aria-live], [role="alert"]').filter(
      (region) => (region.textContent ?? '') !== '',
    );
    expect(regions).toHaveLength(1);
    expect(said()).toBeNull();
    expect(form.textContent).not.toContain('Block 1 added');
  });

  it('clears the “Block N added” line when a workout is chosen, so coming back does not say it again — #4542', async () => {
    const stub = workoutStub(ATHLETE, [workout()]);
    const view = await render(stub);
    const said = (): Element | null => view.container.querySelector('[data-oyl-block-added]');
    await addSteady(view, '10', '60');
    expect(said()?.textContent).toBe('Block 1 added');
    await view.rerender(
      <WorkoutsView port={stub} now={() => 1_700_000_500} selected="workout-1" />,
    );
    await settle();
    await view.rerender(<WorkoutsView port={stub} now={() => 1_700_000_500} />);
    await settle();
    // The block is still in the builder; the line about adding it is not.
    expect(buttonSaying(view.container, 'Remove block 1')).toBeDefined();
    expect(said()).toBeNull();
  });

  it('says the workout’s length and block count beside “This workout”', async () => {
    const view = await render(workoutStub(ATHLETE));
    const head = (): string => view.container.querySelector('.oyl-builder-head')?.textContent ?? '';
    expect(head()).toBe('This workout');
    await addSteady(view, '10', '60');
    expect(head()).toBe('This workout10 min · 1 block');
    await addSteady(view, '35', '50');
    expect(head()).toBe('This workout45 min · 2 blocks');
  });

  it('puts every field of Add a block in one grid, each its label over its box, in DOM order', async () => {
    const view = await render(workoutStub(ATHLETE));
    const grid = view.container.querySelector('form[aria-label="Add a block"] .oyl-form-grid');
    expect(grid).not.toBeNull();
    const cells = queryAll<HTMLElement>(grid as ParentNode, ':scope > .oyl-form-grid__field');
    expect(cells.map((cell) => cell.querySelector('label')?.textContent)).toEqual([
      'Kind',
      'Minutes',
      'Target, % of threshold',
      'Label, optional',
    ]);
    for (const cell of cells) {
      const label = cell.querySelector('label');
      const control = cell.querySelector<HTMLElement>('input, select');
      // A label first, naming its own box, never a placeholder.
      expect(cell.firstElementChild).toBe(label);
      expect(label?.htmlFor).toBe(control?.id);
      expect(control?.getAttribute('placeholder')).toBeNull();
    }
  });
});

describe('#1043 — the block chart', () => {
  // The builder's chart, in the detail pane: the list's cards draw one too, and
  // since #2304 so do the built-ins' cards.
  const builder = (root: ParentNode): ParentNode =>
    root.querySelector('[data-oyl-pane="detail"]') ?? root;
  const chart = (root: ParentNode): Element | null =>
    builder(root).querySelector('[data-oyl-block-chart]');
  const bandsDrawn = (root: ParentNode): string[] =>
    queryAll<SVGPathElement>(builder(root), '[data-oyl-block-chart] path')
      .map((path) => path.getAttribute('class') ?? '')
      .filter((name) => name.includes('__band-'))
      .sort();

  async function addSteady(view: Mounted, minutes: string, percent: string): Promise<void> {
    await typeInto(field(view.container, 'block-minutes'), minutes);
    await typeInto(field(view.container, 'block-percent'), percent);
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
  }

  it('follows the builder as blocks are added and removed', async () => {
    const view = await render(workoutStub(ATHLETE));
    // #3671: the empty frame is drawn before the first block, with no band in it.
    expect(chart(view.container)).not.toBeNull();
    expect(bandsDrawn(view.container)).toEqual([]);

    await addSteady(view, '10', '65');
    expect(bandsDrawn(view.container)).toEqual(['oyl-block-chart__band-endurance']);

    await addSteady(view, '3', '110');
    expect(bandsDrawn(view.container)).toEqual([
      'oyl-block-chart__band-endurance',
      'oyl-block-chart__band-vo2',
    ]);

    await activateWithKeyboard(buttonSaying(view.container, 'Remove block 1') as HTMLElement);
    expect(bandsDrawn(view.container)).toEqual(['oyl-block-chart__band-vo2']);

    await activateWithKeyboard(buttonSaying(view.container, 'Remove block 1') as HTMLElement);
    expect(chart(view.container)).not.toBeNull();
    expect(bandsDrawn(view.container)).toEqual([]);
  });

  it('draws the builder’s chart below Save workout, so it pushes the primary down by nothing — #1050', async () => {
    const view = await render(workoutStub(ATHLETE));
    await addSteady(view, '10', '65');
    const drawn = chart(view.container);
    const save = buttonSaying(view.container, 'Save workout');
    expect(drawn).not.toBeNull();
    expect(save).toBeDefined();
    expect(
      (save as HTMLElement).compareDocumentPosition(drawn as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('draws a saved workout above its blocks table and its actions, hidden from assistive technology — #3666', async () => {
    const view = await render(workoutStub(ATHLETE, [workout()]), undefined, 'workout-1');
    // The chosen workout's own chart, in the detail: since the owner's ruling
    // of 2026-11-04 on #2125 its card in the list draws the same chart too.
    const detail = view.container.querySelector('.oyl-selected');
    if (detail === null) throw new Error('no chosen workout in the detail');
    const drawn = chart(detail);
    expect(drawn).not.toBeNull();
    expect(drawn?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(drawn?.textContent).toBe('');
    expect(bandsDrawn(detail)).toEqual(['oyl-block-chart__band-endurance']);
    // The words it repeats are on the page beside it.
    expect(view.container.textContent).toContain('10 min at 60%');
    // #3666's order: facts, profile, zone key, blocks table, then the actions.
    const order = [
      detail.querySelector('dl'),
      detail.querySelector('[data-oyl-profile-chart]'),
      detail.querySelector('[data-oyl-zone-key]'),
      detail.querySelector('[role="region"] table'),
      buttonSaying(detail, 'Delete'),
    ];
    expect(order.every((element) => element !== null && element !== undefined)).toBe(true);
    for (let index = 0; index + 1 < order.length; index += 1) {
      expect(
        (order[index] as Element).compareDocumentPosition(order[index + 1] as Element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        `element ${String(index)} comes before element ${String(index + 1)}`,
      ).toBeTruthy();
    }
  });
});

describe('#3666 — a saved workout’s blocks as a table', () => {
  const INTERVALS: WorkoutBlock = {
    kind: 'intervals',
    repeats: 5,
    hardSeconds: seconds(120),
    hardTarget: thresholdShare(1.05),
    easySeconds: seconds(120),
    easyTarget: thresholdShare(0.55),
  };
  const BLOCKS: readonly WorkoutBlock[] = [
    { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6), label: 'Warm-up' },
    INTERVALS,
    { kind: 'ramp', seconds: seconds(300), from: thresholdShare(0.9), to: thresholdShare(0.5) },
    { kind: 'free-ride', seconds: seconds(120) },
  ];

  async function table(): Promise<HTMLTableElement> {
    const view = await render(
      workoutStub(ATHLETE, [workout({ workout: { name: 'Sweet spot', blocks: BLOCKS } })]),
      undefined,
      'workout-1',
    );
    const found = view.container.querySelector<HTMLTableElement>('.oyl-selected table');
    if (found === null) throw new Error('no blocks table');
    return found;
  }

  const cells = (row: Element): string[] =>
    [...row.querySelectorAll('td')].map((cell) => cell.textContent ?? '');

  it('has one row per block as written, in order — an intervals block is one row', async () => {
    const rows = [...(await table()).querySelectorAll('tbody tr')].map(cells);
    expect(rows).toEqual([
      ['1', 'Steady: Warm-up', '10 min', '60% of threshold', '2 Endurance'],
      [
        '2',
        'Intervals',
        '20 min',
        '5 × 2 min at 105%, 2 min at 55%',
        '4 Threshold, then 1 Recovery',
      ],
      ['3', 'Ramp', '5 min', '90% to 50% of threshold', '3 Tempo to 1 Recovery'],
      ['4', 'Free ride', '2 min', 'None: the trainer is released', 'None'],
    ]);
  });

  it('is captioned, has column headers, and sits in a named, focusable scroll region', async () => {
    const found = await table();
    expect(found.caption?.textContent).toBe('Blocks, in order');
    expect([...found.querySelectorAll('thead th')].map((th) => th.getAttribute('scope'))).toEqual([
      'col',
      'col',
      'col',
      'col',
      'col',
    ]);
    const region = found.parentElement;
    expect(region?.getAttribute('role')).toBe('region');
    expect(region?.getAttribute('aria-labelledby')).toBe(found.caption?.id);
    expect(region?.getAttribute('tabindex')).toBe('0');
  });

  it('keeps the shape sentence on the route, as the summary ahead of the table', async () => {
    const found = await table();
    const summary = found.closest('.oyl-selected')?.querySelector('.oyl-blocks-summary');
    expect(summary?.textContent).toBe(
      'Shape10 min at 60%, 5 × 2 min at 105%, 2 min at 55%, 5 min ramping 90% to 50%, 2 min free riding',
    );
  });
});

describe('#3666 — Export and Delete, short and on one row', () => {
  it('says one word each, and is named with the workout after it, with no space before the colon', async () => {
    const saved: DownloadableFile[] = [];
    const view = await renderWithSave(workoutStub(ATHLETE, [workout()]), saved);
    const row = view.container.querySelector('.oyl-workout-actions');
    const buttons = queryAll<HTMLButtonElement>(row ?? view.container, 'button');
    expect(buttons.map((button) => accessibleName(button))).toEqual([
      'Export: Sweet spot',
      'Delete: Sweet spot',
    ]);
    for (const [button, word] of [
      [buttons[0], 'Export'],
      [buttons[1], 'Delete'],
    ] as const) {
      // #4663: the name is ONE string. Split over a visible part and a hidden
      // one, the browser reads a space between them: "Export : Sweet spot".
      const hidden = button?.querySelector('.oyl-visually-hidden');
      expect(hidden?.textContent).toBe(`${word}: Sweet spot`);
      expect(button?.firstChild?.textContent).toBe(word);
    }
    // Delete last, and both in the one row after the table.
    expect(buttons[1]?.className).toContain('oyl-workout-actions__delete');
  });

  it('leaves Ride it the detail’s one primary, first and 48 px tall — #3667', async () => {
    const view = await renderWithSave(workoutStub(ATHLETE, [workout()]), []);
    const actions = queryAll<HTMLElement>(view.container, '.oyl-selected .oyl-button');
    expect(actions.map((each) => accessibleName(each))).toEqual([
      'Ride it: Sweet spot',
      'Export: Sweet spot',
      'Delete: Sweet spot',
    ]);
    expect(actions.filter((each) => each.matches(PRIMARY_BUTTON_SELECTOR))).toEqual([actions[0]]);
    expect(actions[0]?.className).toContain(RIDE_SIZE_CLASS);
    expect(actions[0]?.getAttribute('href')).toBe(hrefForRidingSaved(workout().id));
  });
});

describe('what this screen does not claim', () => {
  it('quotes no watts and no load anywhere', async () => {
    // ⚠️ Every such number is a function of the rider's threshold, and this
    // screen deliberately holds none. A workout is threshold-independent, which
    // is the whole reason a target is a share.
    const view = await render(workoutStub(ATHLETE, [workout()]), undefined, 'workout-1');
    const text = view.container.textContent ?? '';
    expect(text).not.toMatch(/\d\s?W\b/);
    expect(text.toLowerCase()).not.toContain('stress');
  });
});

describe('a workout can leave as a file and come back — #202, ADR 0017', () => {
  it('hands the browser a file named after the workout', async () => {
    const saved: DownloadableFile[] = [];
    const view = await renderWithSave(workoutStub(ATHLETE, [workout()]), saved);
    const button = buttonSaying(view.container, 'Export: Sweet spot');
    expect(button).toBeDefined();
    await activateWithKeyboard(button!);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.fileName).toBe('Sweet spot.oylworkout.json');
  });

  it('does not offer an export this build cannot perform', async () => {
    // Offered and inert is worse than absent: a rider presses it, nothing
    // happens, and there is nothing on the screen that says why.
    const view = await render(workoutStub(ATHLETE, [workout()]), undefined, 'workout-1');
    expect(buttonSaying(view.container, 'Export: Sweet spot')).toBeUndefined();
    expect(buttonSaying(view.container, 'Delete: Sweet spot')).toBeDefined();
  });

  it('asks for a file rather than doing nothing when none was chosen', async () => {
    const stub = workoutStub(ATHLETE);
    const view = await render(stub);
    await submitForm(formOf(field(view.container, 'workout-file')));
    expect(view.container.textContent ?? '').toContain('Choose a workout file');
  });
});

/**
 * #3649: the import is a rarely used action, so it is a closed native
 * disclosure under the builder rather than a section always drawn open.
 * Importing a CHOSEN file is read back in the browser gate
 * (`controls.browser.spec.ts` §"#3649"), since jsdom cannot put a file in a
 * picker (`testing/mount.tsx` §`submitForm`).
 */
describe('#3649 — the import, behind a closed disclosure', () => {
  function importDisclosure(root: ParentNode): HTMLDetailsElement {
    const details = field(root, 'workout-file').closest('details');
    if (details === null) throw new Error('the workout file picker is not in a disclosure');
    return details;
  }

  it('is closed on arrival, holds the picker and Import workout, and holds none of the builder', async () => {
    const view = await render(workoutStub(ATHLETE));
    const details = importDisclosure(view.container);
    expect(details.open).toBe(false);
    expect(details.querySelector(':scope > summary')?.textContent).toBe('Import a workout file');
    // A heading may not sit in a summary: the outline has no `h2` here now.
    expect(details.querySelector('summary :is(h1, h2, h3, h4, h5, h6)')).toBeNull();
    expect(buttonSaying(view.container, 'Import workout')?.closest('details')).toBe(details);
    for (const id of ['workout-name', 'block-kind', 'block-minutes', 'block-label']) {
      expect(field(view.container, id).closest('details'), id).toBeNull();
    }
    for (const text of ['Save workout', 'Add block']) {
      expect(buttonSaying(view.container, text)?.closest('details'), text).toBeNull();
    }
    // The ⓘ's sentence is a paragraph inside, beside the sentence about the file.
    const said = queryAll(details, 'p').map((each) => each.textContent ?? '');
    expect(said).toContain('Files from other training apps are not read yet.');
    expect(said.join(' ')).toContain('The file is read on this device and never sent anywhere.');
  });

  it('stays open with a refusal inside it, in a live region, import after import', async () => {
    const view = await render(workoutStub(ATHLETE));
    const details = importDisclosure(view.container);
    await activateWithKeyboard(details.querySelector('summary') as HTMLElement);
    expect(details.open).toBe(true);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await submitForm(formOf(field(view.container, 'workout-file')));
      expect(details.open, `attempt ${String(attempt + 1)}`).toBe(true);
      expect(liveRegionsSaying(details, 'Choose a workout file to import.')).toBe(1);
    }
  });

  it('opens itself while a result is shown, so a re-drawn closed one cannot hide it', async () => {
    const view = await render(workoutStub(ATHLETE));
    const details = importDisclosure(view.container);
    expect(details.open).toBe(false);
    await submitForm(formOf(field(view.container, 'workout-file')));
    expect(details.open).toBe(true);
    expect(liveRegionsSaying(details, 'Choose a workout file to import.')).toBe(1);
  });

  it('is closed again on the next visit: its state is not remembered', async () => {
    const stub = workoutStub(ATHLETE, [workout()]);
    const view = await render(stub);
    await activateWithKeyboard(importDisclosure(view.container).querySelector('summary')!);
    expect(importDisclosure(view.container).open).toBe(true);
    await view.rerender(
      <WorkoutsView port={stub} now={() => 1_700_000_500} selected="workout-1" />,
    );
    await settle();
    await view.rerender(<WorkoutsView port={stub} now={() => 1_700_000_500} />);
    await settle();
    expect(importDisclosure(view.container).open).toBe(false);
  });
});

describe('#670 — a selected workout', () => {
  it('is read on its own when the list did not hold it, rather than called "not found"', async () => {
    // The list is bounded (WORKOUT_LIST_LIMIT); a reload or a shared link can
    // name one past it. A stub whose list leaves it out stands for that.
    const stub = workoutStub(ATHLETE, [workout()]);
    const asked: string[] = [];
    const port: WorkoutStub = {
      ...stub,
      store: {
        ...stub.store,
        listWorkouts: () => Promise.resolve([]),
        getWorkout: (owner, id) => {
          asked.push(id);
          return stub.store.getWorkout(owner, id);
        },
      },
    };
    const view = await render(port, undefined, 'workout-1');
    await settle();
    expect(asked).toEqual(['workout-1']);
    expect(view.container.querySelector('#oyl-selected-heading')?.textContent).toBe('Sweet spot');
  });

  it('says a workout this device does not hold is not found', async () => {
    const view = await render(workoutStub(ATHLETE, [workout()]), undefined, 'nobody-knows');
    await settle();
    expect(view.container.querySelector('#oyl-selected-heading')?.textContent).toBe(
      'Workout not found',
    );
    // #1104 (F-1): saved workouts sync both ways since #1253, so the page no
    // longer says they are never copied between devices.
    expect(view.container.textContent).not.toContain('never copied');
    expect(view.container.textContent).toContain(
      'not yet brought here by a sync with your instance',
    );
    // #670's review (N1): the builder is not drawn under a chosen workout;
    // the list's *Build a workout* is the way back to it, and the primary.
    expect(view.container.querySelector('#workout-name')).toBeNull();
    const build = view.container.querySelector('[data-oyl-pane="list"] a[data-oyl-create]');
    expect(build?.textContent).toBe('Build a workout');
    expect(build?.getAttribute('href')).toBe('#/workouts');
    expect(build?.className).toBe('oyl-button');
  });

  it('says another athlete’s workout is not found, even though this device holds it', async () => {
    // #670's review (N3): the id is on the device, under somebody else.
    const stub = workoutStub(ATHLETE, [workout({ createdBy: toAthleteId('athlete-b') })]);
    const view = await render(stub, undefined, 'workout-1');
    await settle();
    expect(view.container.querySelector('#oyl-selected-heading')?.textContent).toBe(
      'Workout not found',
    );
    // Neither listed nor shown. The built-ins below the list (#2304) hold a
    // "Sweet spot" of their own, so the rider's own part is what is read.
    expect(view.container.querySelector('[data-oyl-list="saved"]')?.textContent).not.toContain(
      'Sweet spot',
    );
    expect(view.container.querySelector('.oyl-selected')?.textContent).not.toContain('Sweet spot');
  });

  it('with nothing chosen, draws the builder, and the list’s way to it is secondary', async () => {
    const view = await render(workoutStub(ATHLETE, [workout()]));
    expect(view.container.querySelector('#workout-name')).not.toBeNull();
    const build = view.container.querySelector('[data-oyl-pane="list"] a[data-oyl-create]');
    expect(build?.className).toBe('oyl-button oyl-button--secondary');
  });

  it('keeps the name typed into the builder across choosing a workout and coming back', async () => {
    // #670's second review: choosing a workout unmounts the builder, and the
    // name box was uncontrolled — the blocks came back and the name did not.
    const stub = workoutStub(ATHLETE, [workout()]);
    const view = await render(stub);
    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    await typeInto(field(view.container, 'workout-name'), 'Tempo');
    await view.rerender(
      <WorkoutsView port={stub} now={() => 1_700_000_500} selected="workout-1" />,
    );
    await settle();
    expect(view.container.querySelector('#workout-name')).toBeNull();
    await view.rerender(<WorkoutsView port={stub} now={() => 1_700_000_500} />);
    await settle();
    expect(field(view.container, 'workout-name').value).toBe('Tempo');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();
    expect(stub.rows().map((row) => row.name)).toContain('Tempo');
  });

  it('does not bring back what the builder last said after a workout is chosen', async () => {
    // #670's second review: the builder's messages outlived a visit to a
    // chosen workout and came back in a re-mounted live region.
    const stub = workoutStub(ATHLETE, [workout()]);
    const view = await render(stub);
    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    await typeInto(field(view.container, 'workout-name'), 'Tempo');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();
    await submitForm(formOf(field(view.container, 'workout-file')));
    expect(view.container.textContent).toContain('Saved “Tempo”.');
    expect(view.container.textContent).toContain('Choose a workout file to import.');
    await view.rerender(
      <WorkoutsView port={stub} now={() => 1_700_000_500} selected="workout-1" />,
    );
    await settle();
    await view.rerender(<WorkoutsView port={stub} now={() => 1_700_000_500} />);
    await settle();
    expect(view.container.textContent).not.toContain('Saved “Tempo”.');
    expect(view.container.textContent).not.toContain('Choose a workout file to import.');
    // #4542: the one region still mounted is the "Block N added" line's,
    // which is there from load and says nothing until an add.
    const regions = queryAll(view.container, '[role="status"], [aria-live]');
    expect(regions.filter((region) => (region.textContent ?? '') !== '')).toEqual([]);
    expect(regions.map((region) => region.hasAttribute('data-oyl-block-added-region'))).toEqual([
      true,
    ]);
  });

  it('does not carry one workout’s confirmation or export note to the next one chosen — #723', async () => {
    // Two panes let a rider go straight from one list link to another, with no
    // stop at the list between. The "Delete …?" and "… is ready" belonged to
    // the first workout and were drawn on the second's page.
    const stub = workoutStub(ATHLETE, [
      workout(),
      workout({ id: workoutId('workout-2'), name: 'Threshold', createdAt: unixSeconds(1) }),
    ]);
    const files: DownloadableFile[] = [];
    const saveFile: SaveFile = (file) => {
      files.push(file);
      return Promise.resolve('downloads');
    };
    const view = await renderWithSave(stub, files);
    await activateWithKeyboard(buttonSaying(view.container, 'Export: Sweet spot') as HTMLElement);
    await activateWithKeyboard(buttonSaying(view.container, 'Delete: Sweet spot') as HTMLElement);
    expect(document.body.textContent).toContain('Delete “Sweet spot”?');
    expect(view.container.textContent).toContain('Sweet spot.oylworkout.json is ready');

    await view.rerender(
      <WorkoutsView port={stub} now={() => 1_700_000_500} selected="workout-2" save={saveFile} />,
    );
    await settle();
    expect(view.container.querySelector('#oyl-selected-heading')?.textContent).toBe('Threshold');
    expect(document.body.textContent).not.toContain('Delete “Sweet spot”?');
    expect(view.container.textContent).not.toContain('is ready');
    expect(buttonSaying(document.body, 'Delete “Sweet spot”')).toBeUndefined();

    // And coming back to the first does not bring them back either.
    await view.rerender(
      <WorkoutsView port={stub} now={() => 1_700_000_500} selected="workout-1" save={saveFile} />,
    );
    await settle();
    expect(document.body.textContent).not.toContain('Delete “Sweet spot”?');
    expect(view.container.textContent).not.toContain('is ready');
    expect(stub.rows()).toHaveLength(2);
  });

  it('empties the name box with the blocks once a workout is saved — #723', async () => {
    // Decided in #723: the builder is a fresh workout after a save. A name
    // left in the box would be inherited by the next workout built here.
    const stub = workoutStub(ATHLETE);
    const view = await render(stub);
    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    await typeInto(field(view.container, 'workout-name'), 'Tempo');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();
    expect(stub.rows().map((row) => row.name)).toEqual(['Tempo']);
    expect(field(view.container, 'workout-name').value).toBe('');
    expect(view.container.textContent).toContain('No blocks yet.');
    expect(view.container.textContent).toContain('Saved “Tempo”.');
  });

  it('gives two workouts saved in the same second ids that cannot collide on another device — #1100', async () => {
    // Saved workouts sync both ways (#1100), so an id is a key on the
    // instance: one minted from the clock collides across devices.
    const stub = workoutStub(ATHLETE);
    const view = await render(stub, 1_700_000_500);
    for (const name of ['Tempo', 'Tempo again']) {
      await typeInto(field(view.container, 'block-minutes'), '10');
      await typeInto(field(view.container, 'block-percent'), '65');
      await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
      await typeInto(field(view.container, 'workout-name'), name);
      await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
      await settle();
    }
    const ids = stub.rows().map((row) => row.id as string);
    expect(ids).toHaveLength(2);
    for (const id of ids) {
      expect(id).toMatch(/^workout-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }
    expect(new Set(ids).size).toBe(2);
  });

  it('keeps the name when a save is refused, so the rider can fix what was wrong — #723', async () => {
    const stub = workoutStub(ATHLETE);
    const view = await render(stub);
    await typeInto(field(view.container, 'workout-name'), 'Tempo');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();
    expect(stub.rows()).toEqual([]);
    expect(field(view.container, 'workout-name').value).toBe('Tempo');
  });

  it('goes back to the list once the chosen workout is deleted', async () => {
    globalThis.location.hash = '#/workouts/selected/workout-1';
    const stub = workoutStub(ATHLETE, [workout()]);
    const view = await render(stub, undefined, 'workout-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete: Sweet spot') as HTMLElement);
    await activateWithKeyboard(buttonSaying(document.body, 'Delete “Sweet spot”') as HTMLElement);
    await settle();
    expect(globalThis.location.hash).toBe('#/workouts');
    globalThis.location.hash = '';
  });
});

/**
 * #670's review (B1): a message rendered twice is invisible to `toContain`;
 * these count what is said, and in how many live regions.
 */
describe('each message is said once, in one live region', () => {
  function saidOnce(root: Element, text: string): void {
    expect(timesSaid(root, text), `“${text}” is on the screen`).toBe(1);
    expect(liveRegionsSaying(root, text), `“${text}” is in live regions`).toBe(1);
  }

  it('after a delete', async () => {
    const stub = workoutStub(ATHLETE, [workout()]);
    const view = await render(stub, undefined, 'workout-1');
    await activateWithKeyboard(buttonSaying(view.container, 'Delete: Sweet spot') as HTMLElement);
    await activateWithKeyboard(buttonSaying(document.body, 'Delete “Sweet spot”') as HTMLElement);
    await settle();
    await view.rerender(<WorkoutsView port={stub} now={() => 1_700_000_500} />);
    await settle();
    saidOnce(view.container, 'Deleted “Sweet spot”.');
  });

  it('after a refused import', async () => {
    const view = await render(workoutStub(ATHLETE));
    await submitForm(formOf(field(view.container, 'workout-file')));
    saidOnce(view.container, 'Choose a workout file to import.');
  });

  it('after a save', async () => {
    const view = await render(workoutStub(ATHLETE));
    await typeInto(field(view.container, 'block-minutes'), '10');
    await typeInto(field(view.container, 'block-percent'), '65');
    await activateWithKeyboard(buttonSaying(view.container, 'Add block') as HTMLElement);
    await typeInto(field(view.container, 'workout-name'), 'Tempo');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();
    saidOnce(view.container, 'Saved “Tempo”.');
  });

  it('after a refused save', async () => {
    const view = await render(workoutStub(ATHLETE));
    await typeInto(field(view.container, 'workout-name'), 'Empty');
    await activateWithKeyboard(buttonSaying(view.container, 'Save workout') as HTMLElement);
    await settle();
    const refusal = queryAll(view.container, '.oyl-status')
      .map((element) => element.textContent ?? '')
      .find((text) => text.includes('Add at least one block'));
    expect(refusal).toBeDefined();
    saidOnce(view.container, 'Add at least one block');
  });
});

describe('a workout’s file, in an app — #5068', () => {
  it.each([
    [
      'choose',
      'The file was saved in the folder you chose. It holds the workout, not any ride you did of it.',
      1,
    ],
    ['leave', 'The file was not saved.', 0],
    ['fail', 'The file was not saved. This device could not write it.', 0],
  ] as const)('is called saved only when it was: %s', async (how, said, files) => {
    const app = scriptedAppFiles(() => how);
    mounted = await mount(
      <WorkoutsView
        port={workoutStub(ATHLETE, [workout()])}
        now={() => 1_700_000_500}
        selected="workout-1"
        save={app.saver.save}
      />,
    );
    await settle();
    await activateWithKeyboard(
      buttonSaying(mounted.container, 'Export: Sweet spot') as HTMLElement,
    );
    await settle();
    await settle();
    const text = mounted.container.textContent ?? '';
    expect(text).toContain(said);
    expect(text).not.toContain('is ready');
    expect(app.saved.map((each) => each.name)).toStrictEqual(
      files === 1 ? ['Sweet spot.oylworkout.json'] : [],
    );
  });
});
