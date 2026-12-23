// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The sentence on the row of a saved workout a sync changed
 * (`workouts/changed-by-sync.ts`), as a rider who cannot see the row meets
 * it: it is the description of that row's *Ride* and *Skip warm-up*, it
 * describes no other row's, and it is ordinary text in reading order before
 * them (and so before *Start later in it*, which follows them).
 */

import { seconds, thresholdShare, unixSeconds, watts, type WorkoutBlock } from '@onyourleft/domain';
import { athleteId as toAthleteId, workoutId, type WorkoutRecord } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import type { PreferenceStorage } from '../game/hud/announce-preference';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { markChangedBySync } from '../workouts/changed-by-sync';
import { changedBySyncSentence } from '../workouts/changed-by-sync-sentence';
import { workoutStub } from '../workouts/testing';

import type { TrainerSnapshot } from './controller';
import { WorkoutPanel } from './WorkoutPanel';

const ATHLETE = toAthleteId('athlete-a');

const step = (length: number, share: number, label?: string): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(length),
  target: thresholdShare(share),
  ...(label === undefined ? {} : { label }),
});

const saved = (id: string, name: string, at: number, hardest: number): WorkoutRecord => ({
  id: workoutId(id),
  createdBy: ATHLETE,
  name,
  workout: { name, blocks: [step(60, 0.4, 'Warm-up'), step(60, hardest)] },
  createdAt: unixSeconds(at),
  updatedAt: unixSeconds(at),
});

const FIRST = saved('w-first', 'First', 3, 0.8);
const SECOND = saved('w-second', 'Second', 2, 1.2);
const THIRD = saved('w-third', 'Third', 1, 1);

const trainer: TrainerSnapshot = {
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
};

function memory(): PreferenceStorage {
  const rows = new Map<string, string>();
  return {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => void rows.set(key, value),
  };
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function chooser(storage: PreferenceStorage): Promise<void> {
  mounted = await mount(
    <WorkoutPanel
      trainer={trainer}
      workout={undefined}
      port={workoutStub(ATHLETE, [FIRST, SECOND, THIRD])}
      thresholdPower={watts(250)}
      onStart={() => undefined}
      onEnd={() => undefined}
      announcements={storage}
    />,
  );
  await settle();
}

/** The buttons on the row of the workout called `name`. */
function rowButtons(name: string): HTMLButtonElement[] {
  const row = queryAll<HTMLLIElement>(document, 'li').find((each) =>
    (each.textContent ?? '').startsWith(`${name} — `),
  );
  if (row === undefined) throw new Error(`no row for ${name}`);
  return queryAll<HTMLButtonElement>(row, 'button');
}

/** What a control is described by: the text its `aria-describedby` names. */
function descriptionOf(control: HTMLElement): string | undefined {
  const id = control.getAttribute('aria-describedby');
  return id === null ? undefined : (document.getElementById(id)?.textContent ?? '<missing>');
}

const startsWith = (buttons: readonly HTMLButtonElement[], text: string): HTMLButtonElement => {
  const found = buttons.find((each) => (each.textContent ?? '').startsWith(text));
  if (found === undefined) throw new Error(`no button starting "${text}"`);
  return found;
};

describe('the changed-by-sync sentence, as a control’s description', () => {
  it('describes the Ride and the Skip warm-up of each marked row with that row’s own sentence, and no other row’s', async () => {
    const storage = memory();
    markChangedBySync(storage, FIRST.id, FIRST.updatedAt);
    markChangedBySync(storage, THIRD.id, THIRD.updatedAt);
    await chooser(storage);

    const first = rowButtons('First');
    expect(descriptionOf(startsWith(first, 'Ride First'))).toBe(changedBySyncSentence(watts(200)));
    expect(descriptionOf(startsWith(first, 'Skip warm-up'))).toBe(
      changedBySyncSentence(watts(200)),
    );
    const third = rowButtons('Third');
    expect(descriptionOf(startsWith(third, 'Ride Third'))).toBe(changedBySyncSentence(watts(250)));
    // The row between them was not changed: nothing describes its controls.
    for (const control of rowButtons('Second')) expect(descriptionOf(control)).toBeUndefined();

    // One element per sentence, each with an id of its own.
    const lines = queryAll<HTMLElement>(document, '[data-oyl-changed-by-sync]');
    expect(lines).toHaveLength(2);
    expect(new Set(lines.map((each) => each.id)).size).toBe(2);
    for (const each of lines) expect(document.querySelectorAll(`#${each.id}`)).toHaveLength(1);
  });

  it('is ordinary text before the row’s first control, not a live region', async () => {
    const storage = memory();
    markChangedBySync(storage, SECOND.id, SECOND.updatedAt);
    await chooser(storage);
    const [line] = queryAll<HTMLElement>(document, '[data-oyl-changed-by-sync]');
    if (line === undefined) throw new Error('no sentence');
    expect(line.textContent).toBe('A sync changed this workout: its hardest target is now 300 W.');
    // A span drawn as a block: its place may be a dock's, which is one.
    expect(line.tagName).toBe('SPAN');
    expect(line.getAttribute('aria-live')).toBeNull();
    expect(line.getAttribute('role')).toBeNull();
    const ride = startsWith(rowButtons('Second'), 'Ride Second');
    expect(line.compareDocumentPosition(ride) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it('shows no sentence where no workout is marked', async () => {
    await chooser(memory());
    expect(queryAll(document, '[data-oyl-changed-by-sync]')).toHaveLength(0);
    for (const name of ['First', 'Second', 'Third']) {
      for (const control of rowButtons(name)) expect(descriptionOf(control)).toBeUndefined();
    }
  });
});
