// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Files in the Android and iOS apps, where a file is saved through the system's
 * own save screen — #5068. What a rider is told is read beside what is on their
 * disk: *saved* only of a file that is there.
 *
 * Every state is audited (§4e), because a browser draws none of these.
 */

import { unixSeconds } from '@onyourleft/domain';
import { activityId, routeId } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  rideFor,
  seedAthletes,
  streamSetFor,
  type StoreHarness,
} from '@onyourleft/store/testing';
import type { JSX } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { scriptedAppFiles, type AppFiles, type AtTheScreen } from '../testing/app-files';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../testing/mount';
import { unzip } from '../testing/unzip';

import { webCryptoDigest } from './browser';
import {
  ERASE_COPY_SETTLED_LABEL,
  ERASE_NO_COPY_TEXT,
  ERASE_REFUSAL_TEXT,
  eraseDecision,
} from './erase-device';
import type { FileJobId } from './file-jobs';
import type { TransferPort } from './store-port';
import { faultedGpx } from './testing';
import {
  ARCHIVE_IS_ONE_FILE_TEXT,
  ARCHIVE_NOT_SAVED,
  ARCHIVE_READY_TEXT,
  archiveSentence,
  TransferView,
} from './TransferView';

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness?.destroy();
  harness = undefined;
});

const screen = (): string => document.body.textContent ?? '';

async function until(ready: () => boolean, what: string): Promise<void> {
  for (let turn = 0; turn < 200; turn += 1) {
    if (ready()) return;
    await settle();
  }
  throw new Error(`gave up waiting for ${what}`);
}

const buttons = (label: string): HTMLButtonElement[] =>
  queryAll<HTMLButtonElement>(document.body, 'button').filter((each) =>
    (each.textContent ?? '').includes(label),
  );

async function press(label: string): Promise<void> {
  const [button] = buttons(label);
  if (button === undefined) throw new Error(`no button “${label}”`);
  await activateWithKeyboard(button);
}

function audited(): void {
  const violations = auditAccessibility(document);
  expect(violations, formatViolations(violations)).toEqual([]);
}

const EMPTY = 'Empty';

/** Files, in an app, over these rides. */
async function open(
  app: AppFiles,
  selection: FileJobId,
  names: readonly string[] = ['One', 'Two'],
): Promise<{ readonly port: TransferPort; readonly go: (to: FileJobId) => Promise<void> }> {
  const made = createStoreHarness();
  harness = made;
  await seedAthletes(made);
  await made.write(async (store) => {
    for (const [index, name] of names.entries()) {
      const ride = rideFor(ATHLETE_A, {
        name,
        hasPosition: true,
        startedAt: unixSeconds(1_700_000_000 + index * 86_400),
      });
      await store.putActivity(ride);
      // One with no samples cannot be written as a file.
      if (name !== EMPTY) await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
    }
  });
  const store = await made.write((handle) => Promise.resolve(handle));
  const forget = { forget: () => undefined };
  const port: TransferPort = {
    store,
    athleteId: ATHLETE_A,
    newActivityId: () => activityId('app-ride'),
    newRouteId: () => routeId('app-route'),
    now: () => unixSeconds(1_760_000_000),
    timeZone: 'Europe/London',
    digest: webCryptoDigest,
    ...app.saver,
    drafts: forget,
    theme: forget,
    retiredHostedKey: forget,
    instance: forget,
    instanceAnalysis: forget,
    trainerTargets: forget,
    rememberedSensors: forget,
    changedWorkouts: forget,
    athleteRow: { id: ATHLETE_A, displayName: 'You', createdAt: unixSeconds(1_760_000_000) },
  };
  // The heading and the landmark are the shell's.
  const page = (at: FileJobId): JSX.Element => (
    <main>
      <h1>Files</h1>
      <TransferView selection={at} port={port} />
    </main>
  );
  const view = await mount(page(selection));
  mounted = view;
  await settle();
  await settle();
  return {
    port,
    go: async (to) => {
      await view.rerender(page(to));
      await settle();
    },
  };
}

/** A save screen that waits for the test to answer it. */
function waiting(): {
  readonly app: AppFiles;
  readonly answer: (how: AtTheScreen) => void;
} {
  let answer: (how: AtTheScreen) => void = () => undefined;
  const app = scriptedAppFiles(
    async () =>
      new Promise<AtTheScreen>((resolve) => {
        answer = resolve;
      }),
  );
  return {
    app,
    answer: (how) => {
      answer(how);
    },
  };
}

const rides = (app: AppFiles, index: number): readonly string[] =>
  unzip(app.saved[index]?.bytes ?? new Uint8Array())
    .map((each) => each.name)
    .filter((name) => name.endsWith('.fit'));

describe('one ride, in an app — #5068', () => {
  it('is called saved once it is in the folder the rider chose, and not before', async () => {
    const { app, answer } = waiting();
    await open(app, 'export', ['One']);
    await press('Export');
    await until(() => app.screens.length === 1, 'the save screen');
    expect(screen()).not.toMatch(/was saved|Saved One/);
    answer('choose');
    await until(() => /saved/.test(screen()), 'an answer');
    expect(screen()).toContain('This ride was saved in the folder you chose.');
    expect(app.saved.map((each) => each.name)).toStrictEqual(['One.fit']);
    audited();
  });

  it.each([
    ['leave', 'The file was not saved.'],
    [
      'fail',
      'The file was not saved. This device could not write it. Check that it has free space, then try again.',
    ],
  ] as const)('says that it was not saved: %s', async (how, said) => {
    const app = scriptedAppFiles(() => how);
    await open(app, 'export', ['One']);
    await press('Export');
    await until(() => screen().includes('not saved'), 'an answer');
    expect(screen()).toContain(said);
    expect(screen()).not.toContain('was saved in');
    expect(app.saved).toStrictEqual([]);
    audited();
  });
});

describe('everything, in an app — #5068', () => {
  it('is one file, with one save screen, called saved only after it is', async () => {
    const { app, answer } = waiting();
    await open(app, 'everything');
    expect(screen()).toContain(ARCHIVE_IS_ONE_FILE_TEXT);
    audited();
    await press('Export everything');
    await until(() => app.screens.length === 1, 'the save screen');
    await settle();
    expect(screen()).toContain(ARCHIVE_READY_TEXT);
    // Stop could no longer stop anything: the choice is the system screen's.
    expect(buttons('Stop')).toHaveLength(0);
    expect(screen()).not.toContain('was saved');
    audited();
    answer('choose');
    await until(() => screen().includes('was saved'), 'the end');
    expect(screen()).toContain('One file with 2 rides was saved in the folder you chose.');
    expect(app.saved).toHaveLength(1);
    expect(rides(app, 0)).toStrictEqual(['One.fit', 'Two.fit']);
    audited();
  });

  it.each([
    ['leave', ARCHIVE_NOT_SAVED.cancelled.text],
    ['fail', ARCHIVE_NOT_SAVED.failed.text],
  ] as const)('says that there is no copy: %s', async (how, said) => {
    const app = scriptedAppFiles(() => how);
    await open(app, 'everything');
    await press('Export everything');
    await until(() => screen().includes('there is no copy'), 'the end');
    expect(screen()).toContain(said);
    expect(screen()).not.toContain('was saved');
    expect(app.saved).toStrictEqual([]);
    // And the next press takes the whole library again.
    expect(buttons('Export everything')).not.toHaveLength(0);
    audited();
  });

  it('keeps nothing of an export the rider stops', async () => {
    let stopped = false;
    const app = scriptedAppFiles(undefined, {
      append: () => {
        if (!stopped) {
          stopped = true;
          buttons('Stop')[0]?.click();
        }
        return Promise.resolve();
      },
    });
    await open(app, 'everything');
    await press('Export everything');
    await until(() => screen().includes(ARCHIVE_NOT_SAVED.stopped.text), 'the end');
    expect([app.screens, app.saved, app.held()]).toStrictEqual([[], [], 0]);
    expect(buttons('Continue export')).toHaveLength(0);
  });

  it('ends with its screen: no save screen opens over another page', async () => {
    let left = false;
    const app = scriptedAppFiles(undefined, {
      append: () => {
        if (!left) {
          left = true;
          mounted?.unmount();
          mounted = undefined;
        }
        return Promise.resolve();
      },
    });
    await open(app, 'everything');
    await press('Export everything');
    await until(() => left && app.held() === 0, 'the app’s copy to go');
    expect(app.screens).toStrictEqual([]);
  });
});

describe('what a saved archive is said to hold — #5068', () => {
  const whole = {
    outcomes: [],
    exported: 3,
    failed: 0,
    cancelled: 0,
    signedRecords: 0,
    pictures: { kept: 2, written: 2 },
    continueAfter: undefined,
  };

  it('is everything in it, and everything it lacks', () => {
    expect(archiveSentence(whole)).toBe('One file with 3 rides was saved in the folder you chose.');
    expect(
      archiveSentence({ ...whole, exported: 1, failed: 1, pictures: { kept: 3, written: 2 } }),
    ).toBe(
      'One file with 1 ride was saved in the folder you chose. 1 ride could not be put in it, ' +
        'and the file says which. 1 picture you kept did not fit in it.',
    );
  });

  it('names the next file, and the end', () => {
    const after = { startedAt: unixSeconds(1), activityId: activityId('a') };
    expect(archiveSentence({ ...whole, continueAfter: after })).toContain(
      'There are more rides. Press Continue export to save them in another file.',
    );
    expect(archiveSentence(whole, true)).toBe(
      'One file with 3 more rides was saved in the folder you chose. That is the end of your library.',
    );
  });
});

describe('erase, in an app — #5068', () => {
  const PHRASE = 'erase everything';
  const box = (): HTMLInputElement | undefined =>
    queryAll<HTMLInputElement>(document.body, 'label')
      .find((label) => label.textContent.includes(ERASE_COPY_SETTLED_LABEL))
      ?.querySelector('input') ?? undefined;

  async function erase(): Promise<void> {
    const phrase = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
    if (phrase === null) throw new Error('no phrase box');
    await typeInto(phrase, PHRASE);
    await press('Erase everything');
    await settle();
  }
  const held = async (port: TransferPort): Promise<number> =>
    (await port.store.listActivitySummaries(ATHLETE_A, { limit: 10 })).length;

  it('erases nothing without a confirmed copy until the rider ticks the box', async () => {
    const { port } = await open(scriptedAppFiles(), 'erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    audited();
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    expect(await held(port)).toBe(2);
    audited();
    const tick = box();
    if (tick === undefined) throw new Error('no box');
    tick.click();
    await settle();
    await erase();
    await until(() => screen().includes('holds nothing about you'), 'the erase');
    expect(await held(port)).toBe(0);
  });

  it.each(['leave', 'fail'] as const)(
    'does not take an export for a copy when it was not saved: %s',
    async (how) => {
      const { port, go } = await open(
        scriptedAppFiles(() => how),
        'everything',
      );
      await press('Export everything');
      await until(() => screen().includes('there is no copy'), 'the end');
      await go('erase');
      expect(screen()).toContain(ERASE_NO_COPY_TEXT);
      await erase();
      expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
      expect(await held(port)).toBe(2);
    },
  );

  it('says when a complete copy was saved, and then asks only for the phrase', async () => {
    const { port, go } = await open(scriptedAppFiles(), 'everything');
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    await go('erase');
    expect(screen()).toMatch(
      /Export everything saved a complete copy at \d+:\d\d.*, in the folder you chose\./,
    );
    expect(box()).toBeUndefined();
    audited();
    await erase();
    await until(() => screen().includes('holds nothing about you'), 'the erase');
    expect(await held(port)).toBe(0);
  });

  it('does not take a copy for one of a ride imported since', async () => {
    const { go } = await open(scriptedAppFiles(), 'everything');
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    await go('import');
    const input = document.querySelector<HTMLInputElement>('#oyl-import-files');
    if (input === null) throw new Error('no import input');
    const file = new File([faultedGpx()], 'later.gpx');
    Object.defineProperty(input, 'files', {
      value: { length: 1, item: () => file, 0: file, [Symbol.iterator]: () => [file].values() },
      configurable: true,
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await press('Import 1');
    await until(() => screen().includes('Finished 1 of 1'), 'the import');
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    expect(box()).toBeDefined();
  });

  it('waits for an export that is still being saved', async () => {
    const { app, answer } = waiting();
    const { port, go } = await open(app, 'everything');
    await press('Export everything');
    await until(() => app.screens.length === 1, 'the save screen');
    await go('erase');
    box()?.click();
    await settle();
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['export-running']);
    expect(await held(port)).toBe(2);
    answer('leave');
    await settle();
    await settle();
  });

  it('does not take a copy that lacks a ride for a complete one', async () => {
    const { go } = await open(scriptedAppFiles(), 'everything', ['One', EMPTY]);
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    expect(screen()).toContain('1 ride could not be put in it, and the file says which.');
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    expect(box()).toBeDefined();
  });

  it('asks for the phrase before anything else', () => {
    expect(eraseDecision('', true, 'unknown')).toMatchObject({ refusal: 'not-confirmed' });
    // A browser is asked what it always was.
    expect(eraseDecision(PHRASE, true)).toMatchObject({ ready: true });
  });
});
