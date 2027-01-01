// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Files in the Android and iOS apps, where a file is saved through the system's
 * own save screen — #5068. What a rider is told is read beside what is on their
 * disk: *saved* only of a file that is there.
 *
 * Every state is audited (§4e), because a browser draws none of these.
 */

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  seconds,
  unixSeconds,
} from '@onyourleft/domain';
import { activityId, privacyZoneId, recordingSessionId, routeId } from '@onyourleft/store';
import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  createStoreHarness,
  lapFor,
  riderTextFor,
  rideFor,
  routeFor,
  seedAthletes,
  streamSetFor,
  type StoreHarness,
} from '@onyourleft/store/testing';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
  COPY_NOT_CONFIRMED_TEXT,
  ERASE_COPY_SETTLED_LABEL,
  ERASE_NO_COPY_TEXT,
  ERASE_IN_THE_COPY_TEXT,
  ERASE_NOT_IN_THE_COPY,
  ERASE_NOT_IN_THE_COPY_TEXT,
  ERASE_REFUSAL_TEXT,
  ERASE_REMOVES,
  eraseDecision,
} from './erase-device';
import { lossyChannelNames } from './export-activity';
import type * as Archive from './export-archive';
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

/** Where an archive is full, for a test that cannot make three gigabytes. */
const full = vi.hoisted((): { at: number | undefined } => ({ at: undefined }));
vi.mock('./export-archive', async (actual) => {
  const real = await actual<typeof Archive>();
  return {
    ...real,
    exportArchive: async (options: Archive.ArchiveOptions) =>
      real.exportArchive({ ...options, stopAt: full.at }),
  };
});

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;

afterEach(async () => {
  full.at = undefined;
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

/** Choose one GPX file on Import and start it. */
async function startImport(file = new File([faultedGpx()], 'later.gpx')): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('#oyl-import-files');
  if (input === null) throw new Error('no import input');
  Object.defineProperty(input, 'files', {
    value: { length: 1, item: () => file, 0: file, [Symbol.iterator]: () => [file].values() },
    configurable: true,
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  await press('Import 1');
}

/** Files, in an app, over these rides. */
async function open(
  app: AppFiles,
  selection: FileJobId,
  names: readonly string[] = ['One', 'Two'],
  more: Partial<TransferPort> = {},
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
  const forget = { held: () => false, forget: () => undefined };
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
    ...more,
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

async function openTwo(
  names: readonly string[],
): Promise<{ readonly app: AppFiles } & Awaited<ReturnType<typeof open>>> {
  const app = scriptedAppFiles();
  return { app, ...(await open(app, 'everything', names)) };
}

async function chooseFormat(format: string): Promise<void> {
  const select = document.querySelector<HTMLSelectElement>('#oyl-everything-format');
  if (select === null) throw new Error('no format');
  select.value = format;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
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

  it('is not called saved when the system could not be asked for it', async () => {
    await open(
      scriptedAppFiles(() => 'unchecked'),
      'export',
      ['One'],
    );
    await press('Export');
    await until(() => screen().includes('could not check'), 'an answer');
    expect(screen()).toContain(
      'The file went to the place you chose, but this app could not check that all of it is there. Open the file to make sure.',
    );
    expect(screen()).not.toContain('was saved');
    audited();
  });

  it.each([
    ['leave', 'The file was not saved.'],
    [
      'fail',
      'The file was not saved. This device could not write it. Check that it has free space, then try again.',
    ],
    [
      'damage',
      'The file was not saved. This device could not write it. If you chose to replace a file you already had, that older file may be damaged. Check that it has free space, then try again.',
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
    [
      'damage',
      'The file could not be saved, so there is no copy. If you chose to replace a file you already had, that older file may be damaged. Check that this device has free space, then export again.',
    ],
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
    unreadable: 0,
    carried: [],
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
    expect(archiveSentence(whole, { current: false })).toBe(
      'One file with 3 rides was saved in the folder you chose. ' + COPY_NOT_CONFIRMED_TEXT,
    );
    expect(archiveSentence(whole, { current: false, recordings: 2 })).toBe(
      'One file with 3 rides was saved in the folder you chose. ' +
        COPY_NOT_CONFIRMED_TEXT +
        ' This device holds 2 recordings that are not saved as rides, and no export carries them. ' +
        'Save or discard them on the Ride screen, then export again.',
    );
  });

  it.each([
    ['gpx', 'A GPX file cannot carry the distance at each point,'],
    ['tcx', 'A TCX file cannot carry '],
  ] as const)('names what .%s leaves out, and the format that keeps more', (format, said) => {
    const sentence = archiveSentence(whole, { format });
    expect(sentence).toContain(said);
    for (const each of lossyChannelNames(format)) expect(sentence).toContain(each);
    expect(sentence).toMatch(/\. FIT keeps more\.$/);
  });

  it('says what one ride lost in a format that holds the rest', () => {
    const lost = ['a value this format cannot hold was left out'];
    const outcome = { activityId: activityId('a'), fileName: 'a.fit', kind: 'exported' } as const;
    const outcomes = [{ ...outcome, lost, reason: undefined, signedRecord: undefined }];
    expect(archiveSentence({ ...whole, outcomes })).toContain(
      'Not everything fitted in the ride files: a value this format cannot hold was left out.',
    );
  });

  it('is not called saved when the system could not be asked for it', () => {
    expect(archiveSentence(whole, { unchecked: true, current: false })).toBe(
      'One file with 3 rides went to the place you chose, but this app could not check that all ' +
        'of it is there. Open the file to make sure.',
    );
  });

  it('names the next file, and the end', () => {
    const after = { startedAt: unixSeconds(1), activityId: activityId('a') };
    expect(archiveSentence({ ...whole, continueAfter: after })).toContain(
      'There are more rides. Press Continue export to save them in another file.',
    );
    // The next file takes the pictures this one had no room for.
    expect(
      archiveSentence({ ...whole, continueAfter: after, pictures: { kept: 2, written: 0 } }),
    ).toBe(
      'One file with 3 rides was saved in the folder you chose. There are more rides, and ' +
        'pictures you kept. Press Continue export to save them in another file.',
    );
    expect(archiveSentence(whole, { resumed: true })).toBe(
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

  it('says what a saved copy holds and what it does not, and then asks only for the phrase', async () => {
    const { port, go } = await open(scriptedAppFiles(), 'everything');
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    await go('erase');
    expect(screen()).toMatch(
      /Export everything saved a copy of every ride on this device at \d+:\d\d.*, in the folder you chose\./,
    );
    // Beside the button, and not behind the job's ⓘ.
    const beside = queryAll(document.body, 'p').find(
      (each) => each.textContent === ERASE_NOT_IN_THE_COPY_TEXT,
    );
    expect(beside).toBeDefined();
    expect(beside?.closest('details')).toBeNull();
    // And all of it is where that sentence says, behind the ⓘ of that heading.
    const all = document
      .querySelector('[data-oyl-file-job="erase"] h2')
      ?.parentElement?.querySelector('details');
    expect(all?.textContent).toContain(ERASE_IN_THE_COPY_TEXT);
    const listed = [...(all?.querySelectorAll('li') ?? [])].map((each) => each.textContent);
    expect(listed).toStrictEqual([...Object.values(ERASE_NOT_IN_THE_COPY), ...ERASE_REMOVES]);
    expect(screen()).not.toMatch(/complete copy/);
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
    await startImport();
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

  /** Hold the first part of an archive until told, with the ride list already read. */
  function heldBack(): { readonly app: AppFiles; readonly go: () => void; reached: () => boolean } {
    let release: () => void = () => undefined;
    let reached = false;
    const app = scriptedAppFiles(undefined, {
      append: async () => {
        if (reached) return;
        reached = true;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    });
    return {
      app,
      reached: () => reached,
      go: () => {
        release();
      },
    };
  }

  it('erases no ride that was imported while the export ran', async () => {
    const { app, reached, go: release } = heldBack();
    const { port, go } = await open(app, 'everything');
    await press('Export everything');
    await until(reached, 'the first part');
    await go('import');
    await startImport();
    await until(() => screen().includes('Finished 1 of 1'), 'the import');
    release();
    await go('everything');
    await until(() => screen().includes('was saved'), 'the end');
    expect(screen()).toContain('One file with 2 rides was saved in the folder you chose.');
    expect(screen()).toContain(COPY_NOT_CONFIRMED_TEXT);
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    expect(await held(port)).toBe(3);
  });

  it('starts over after an import that ended while a file was made: its cursor is stale', async () => {
    full.at = 1;
    const { app, reached, go: release } = heldBack();
    const { go } = await open(app, 'everything');
    await press('Export everything');
    await until(reached, 'the first part');
    await go('import');
    await startImport();
    await until(() => screen().includes('Finished 1 of 1'), 'the import');
    release();
    await go('everything');
    await until(() => screen().includes('was saved'), 'the end');
    expect(buttons('Continue export')).toHaveLength(0);
    expect(screen()).not.toContain('Press Continue export');
    expect(buttons('Export everything')).not.toHaveLength(0);
  });

  it('erases nothing while an import is running, copy or box', async () => {
    const { port, go } = await open(scriptedAppFiles(), 'everything');
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    await go('import');
    let read: () => void = () => undefined;
    const slow = new File([faultedGpx()], 'later.gpx');
    const bytes = await slow.arrayBuffer();
    Object.defineProperty(slow, 'arrayBuffer', {
      value: async () =>
        new Promise<ArrayBuffer>((resolve) => {
          read = () => {
            resolve(bytes);
          };
        }),
    });
    await startImport(slow);
    await go('erase');
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['import-running']);
    audited();
    expect(await held(port)).toBe(2);
    read();
    await until(() => box() !== undefined, 'the import');
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    expect(await held(port)).toBe(3);
  });

  const startRecording = async (): Promise<void> => {
    await harness?.write(async (store) =>
      store.putRecordingSession({
        id: recordingSessionId('riding'),
        athleteId: ATHLETE_A,
        startedAt: unixSeconds(1_760_000_000),
        sampleInterval: seconds(1),
        state: 'recording',
        updatedAt: unixSeconds(1_760_000_000),
        pauses: [],
      }),
    );
  };
  const putRide = async (name: string): Promise<void> => {
    await harness?.write(async (store) => {
      const ride = rideFor(ATHLETE_A, { name, hasPosition: true });
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
    });
  };

  /** Files, over a store that does this first each time everything is read for Erase. */
  async function openOver(before: {
    readHoldings?: () => Promise<void>;
    deleteAthlete?: () => Promise<void>;
  }): Promise<Awaited<ReturnType<typeof open>>> {
    const opened = await open(scriptedAppFiles(), 'everything');
    const { store } = opened.port;
    const read = store.readHoldings.bind(store);
    const remove = store.deleteAthlete.bind(store);
    vi.spyOn(store, 'readHoldings').mockImplementation(async (owner) => {
      await before.readHoldings?.();
      return read(owner);
    });
    vi.spyOn(store, 'deleteAthlete').mockImplementation(async (owner, condition) => {
      await before.deleteAthlete?.();
      return remove(owner, condition);
    });
    return opened;
  }

  /** Damage one row, behind the store's back. */
  async function spoil(table: string, key: IDBValidKey, damage: object): Promise<void> {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(harness?.databaseName ?? '');
      opening.onsuccess = () => {
        resolve(opening.result);
      };
      opening.onerror = () => {
        reject(new Error('could not open the database'));
      };
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(table, 'readwrite');
      const rows = transaction.objectStore(table);
      const reading = rows.get(key);
      reading.onsuccess = () => {
        rows.put({ ...(reading.result as object), ...damage });
      };
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onerror = () => {
        reject(new Error('could not write the row'));
      };
    });
    database.close();
  }

  it('asks for the box when a route names nobody, and takes it with the rest — #5209', async () => {
    const { port, go } = await open(scriptedAppFiles(), 'everything');
    const route = routeFor(ATHLETE_A);
    await harness?.write(async (store) => {
      // A device of the app's, which has one athlete.
      await store.deleteAthlete(ATHLETE_B);
      await store.deleteAthlete(ATHLETE_C);
      await store.putRoute(route);
    });
    await spoil('routes', route.id, { createdBy: null });
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    expect(screen()).toContain(COPY_NOT_CONFIRMED_TEXT);
    await go('erase');
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    expect((await port.store.readHoldings(ATHLETE_A)).unlisted).toHaveLength(1);
    box()?.click();
    await settle();
    await erase();
    await until(() => screen().includes('holds nothing about you'), 'the erase');
    expect((await port.store.readHoldings(ATHLETE_A)).unlisted).toStrictEqual([]);
  });

  it('says that an unsaved recording is in no export, and where to save or discard it — #5189', async () => {
    const { port, go } = await open(scriptedAppFiles(), 'everything');
    await startRecording();
    const asked = vi.spyOn(port.store, 'readHoldings');
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    // One walk over the library says both that it is not whole and why.
    expect(asked).toHaveBeenCalledTimes(1);
    const one =
      'This device holds a recording that is not saved as a ride, and no export carries it. ' +
      'Save or discard it on the Ride screen, then export again.';
    expect(screen()).toContain(`${COPY_NOT_CONFIRMED_TEXT} ${one}`);
    audited();
    // The erase still counts it as not in the copy.
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    expect((await port.store.readHoldings(ATHLETE_A)).recordings.sessions).toHaveLength(1);
    // Discarded, as it said, the next export is a whole copy.
    await harness?.write(async (store) =>
      store.deleteRecordingSession(ATHLETE_A, recordingSessionId('riding')),
    );
    await go('everything');
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the next');
    expect(screen()).not.toContain(one);
    expect(screen()).not.toContain(COPY_NOT_CONFIRMED_TEXT);
  });

  it.each([
    ['a recording that it cannot read', { startedAt: 'zzzz' }],
    ['a recording whose ride was saved', { state: 'stopped', savedAs: 'a-ride' }],
  ])('does not send the rider to save %s — #5189', async (_, change) => {
    await open(scriptedAppFiles(), 'everything');
    await startRecording();
    await spoil('recordingSessions', 'riding', change);
    // Something else that no copy holds and no list names, so today's sentence
    // is said of both. A row that the export does name is told of instead (#5208).
    const ride = rideFor(ATHLETE_A, { name: 'With a lap', hasPosition: true });
    const lap = lapFor(ride, 1);
    await harness?.write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
      await store.putLap(lap);
    });
    await spoil('laps', lap.id, { ordinal: null });
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    expect(screen()).toContain(COPY_NOT_CONFIRMED_TEXT);
    expect(screen()).not.toContain('on the Ride screen');
  });

  it('never erases a note that it cannot read unless the box is ticked', async () => {
    const { port, go } = await open(scriptedAppFiles(), 'everything');
    const note = riderTextFor(ATHLETE_A, 'document');
    await harness?.write(async (store) => store.putRiderText(note));
    await spoil('riderTexts', [ATHLETE_A, note.kind, note.key], { text: 5 });
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    expect(screen()).toContain(COPY_NOT_CONFIRMED_TEXT);
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    expect(await held(port)).toBe(2);
    box()?.click();
    await settle();
    await erase();
    await until(() => screen().includes('holds nothing about you'), 'the erase');
  });

  it.each([
    ['number', { ordinal: null }],
    ['ride', { activityId: null }],
  ])('never erases a lap whose %s is damaged unless the box is ticked', async (_, damage) => {
    const { port, go } = await open(scriptedAppFiles(), 'everything');
    const ride = rideFor(ATHLETE_A, { name: 'With a lap', hasPosition: true });
    const lap = lapFor(ride, 1);
    await harness?.write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
      await store.putLap(lap);
    });
    await spoil('laps', lap.id, damage);
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    expect(screen()).toContain(COPY_NOT_CONFIRMED_TEXT);
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    // Read back from the store: nothing went, and the lap is what is in no copy.
    expect(await held(port)).toBe(3);
    expect((await port.store.readHoldings(ATHLETE_A)).unlisted).toStrictEqual([`laps ${lap.id}`]);
    box()?.click();
    await settle();
    await erase();
    await until(() => screen().includes('holds nothing about you'), 'the erase');
    expect(await held(port)).toBe(0);
  });

  it('goes on past a ride with a lap it cannot read, says so, and asks for the box — #5206', async () => {
    const { port, go } = await open(scriptedAppFiles(), 'everything');
    const ride = rideFor(ATHLETE_A, { name: 'With a lap', hasPosition: true });
    const lap = lapFor(ride, 1);
    await harness?.write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
      await store.putLap(lap);
    });
    await spoil('laps', lap.id, { distance: null });
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    expect(screen()).toContain('One file with 2 rides was saved');
    expect(screen()).toContain('1 ride could not be put in it, and the file says which.');
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    expect(await held(port)).toBe(3);
  });

  it.each([
    ['a privacy zone', 'privacyZones', { radius: null }, 'fit'],
    ['a privacy zone', 'privacyZones', { radius: null }, 'gpx'],
    ['a ride', 'activities', { elapsedTime: null }, 'fit'],
  ])(
    'exports past %s that it cannot read, says so, and asks for the box — #5208',
    async (_, table, damage, format) => {
      const { port, go } = await open(scriptedAppFiles(), 'everything');
      const ride = rideFor(ATHLETE_A, { name: 'Another ride', hasPosition: true });
      const zone = {
        id: privacyZoneId('zone'),
        athleteId: ATHLETE_A,
        centre: geographicPosition(degreesLatitude(0.5), degreesLongitude(0.5)),
        radius: metres(500),
        label: 'zone',
        createdAt: unixSeconds(1_700_000_000),
      };
      await harness?.write(async (store) => {
        await store.putActivity(ride);
        await store.putPrivacyZone(zone);
      });
      await spoil(table, table === 'activities' ? ride.id : zone.id, damage);
      const select = document.querySelector<HTMLSelectElement>('#oyl-everything-format');
      if (select === null) throw new Error('no format');
      select.value = format;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      await press('Export everything');
      await until(() => screen().includes('was saved'), 'the end');
      expect(screen()).toContain(
        table === 'activities'
          ? '1 ride could not be put in it, and the file says which.'
          : COPY_NOT_CONFIRMED_TEXT,
      );
      await go('erase');
      expect(screen()).toContain(ERASE_NO_COPY_TEXT);
      await erase();
      await until(() => screen().includes(ERASE_REFUSAL_TEXT['copy-not-settled']), 'the refusal');
      box()?.click();
      await settle();
      await erase();
      await until(() => screen().includes('holds nothing about you'), 'the erase');
      expect(await port.store.holdsAnything(ATHLETE_A)).toBe(false);
    },
  );

  it('erases no ride written between the check and the erase', async () => {
    let late = async (): Promise<void> => putRide('Late');
    const { port, go } = await openOver({
      deleteAthlete: async () => {
        await late();
        late = async () => Promise.resolve();
      },
    });
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    await go('erase');
    expect(box()).toBeUndefined();
    await erase();
    await until(() => screen().includes('Nothing was erased'), 'the refusal');
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-out-of-date']);
    expect(await held(port)).toBe(3);
    expect(box()?.checked).toBe(false);
  });

  it('erases no snapshot that is still waiting for its ride', async () => {
    let waitingNow = 0;
    const forgotten = vi.fn();
    const { port, go } = await open(scriptedAppFiles(), 'everything', undefined, {
      heldSnapshots: { forget: forgotten, snapshotsWaiting: () => waitingNow },
    });
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    await go('erase');
    expect(box()).toBeUndefined();
    waitingNow = 1;
    await erase();
    await until(() => screen().includes('Nothing was erased'), 'the refusal');
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-out-of-date']);
    expect(forgotten).not.toHaveBeenCalled();
    expect(await held(port)).toBe(2);
  });

  it('takes a device that cannot be read for one with no copy, and erases nothing of it', async () => {
    let broken = true;
    const { port, go } = await openOver({
      readHoldings: async () => (broken ? Promise.reject(new Error('gone')) : Promise.resolve()),
    });
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    expect(screen()).toContain(COPY_NOT_CONFIRMED_TEXT);
    broken = false;
    await press('Export everything');
    await until(() => !screen().includes(COPY_NOT_CONFIRMED_TEXT), 'the next');
    await until(() => screen().includes('was saved'), 'the next end');
    broken = true;
    await go('erase');
    expect(box()).toBeUndefined();
    await erase();
    await until(() => screen().includes('Nothing was erased'), 'the refusal');
    expect(screen()).toContain(ERASE_REFUSAL_TEXT.failed);
    expect(await held(port)).toBe(2);
  });

  it('asks again though the box was ticked before the copy was saved', async () => {
    const { app, answer } = waiting();
    const { port, go } = await open(app, 'everything');
    await press('Export everything');
    await until(() => app.screens.length === 1, 'the save screen');
    await go('erase');
    box()?.click();
    await settle();
    expect(box()?.checked).toBe(true);
    answer('choose');
    await until(() => box() === undefined, 'the copy');
    await putRide('Late');
    await erase();
    await until(() => screen().includes('Nothing was erased'), 'the refusal');
    expect(box()?.checked).toBe(false);
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    expect(await held(port)).toBe(3);
  });

  it('does not rest on a file that the system took and could not be asked for', async () => {
    const app = scriptedAppFiles(() => 'unchecked');
    const { port, go } = await open(app, 'everything');
    await press('Export everything');
    await until(() => screen().includes('went to the place you chose'), 'the end');
    expect(screen()).not.toContain('was saved');
    audited();
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    await erase();
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-not-settled']);
    expect(await held(port)).toBe(2);
  });

  it('rests on no library whose first file could not be checked', async () => {
    full.at = 1;
    let screens = 0;
    const app = scriptedAppFiles(() => ((screens += 1) === 1 ? 'unchecked' : 'choose'));
    const { go } = await open(app, 'everything');
    await press('Export everything');
    await until(() => screen().includes('Press Continue export'), 'the first file');
    await press('Continue export');
    await until(() => screen().includes('the end of your library'), 'the second file');
    expect(app.saved[1]?.name).toMatch(/-part-2\.zip$/);
    expect(screen()).toContain(COPY_NOT_CONFIRMED_TEXT);
    await go('erase');
    expect(box()).toBeDefined();
  });

  it.each([
    [
      'a ride',
      async (store: TransferPort['store']) => {
        const ride = rideFor(ATHLETE_A, { name: 'Restored', hasPosition: true });
        await store.putFinishedRide({
          activity: ride,
          streams: streamSetFor(ride, { sampleCount: 30 }),
          laps: [],
        });
      },
    ],
    [
      'a route, as Import makes one from a file',
      async (store: TransferPort['store']) => {
        await store.putRoute(routeFor(ATHLETE_A));
      },
    ],
    ['a recording in progress', startRecording],
    [
      'a recording this build cannot read',
      async () => {
        await startRecording();
        await spoil('recordingSessions', 'riding', { startedAt: 'zzzz' });
      },
    ],
  ])('asks the device again when Erase is pressed: %s since the copy', async (_, write) => {
    const { port, go } = await open(scriptedAppFiles(), 'everything');
    await press('Export everything');
    await until(() => screen().includes('was saved'), 'the end');
    await go('erase');
    expect(box()).toBeUndefined();
    await write(port.store);
    const before = await held(port);
    await erase();
    await until(() => screen().includes('Nothing was erased'), 'the refusal');
    expect(screen()).toContain(ERASE_REFUSAL_TEXT['copy-out-of-date']);
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    expect(await held(port)).toBe(before);
    audited();
    // And the rider may still say that they want none.
    box()?.click();
    await settle();
    await erase();
    await until(() => screen().includes('holds nothing about you'), 'the erase');
    expect(await held(port)).toBe(0);
  });

  it.each(['gpx', 'tcx'] as const)(
    'does not take a .%s copy for a complete one',
    async (format) => {
      const { go } = await open(scriptedAppFiles(), 'everything');
      await chooseFormat(format);
      await press('Export everything');
      await until(() => screen().includes('was saved'), 'the end');
      await go('erase');
      expect(screen()).toContain(ERASE_NO_COPY_TEXT);
      expect(box()).toBeDefined();
    },
  );

  it('takes a library in two files for a copy only once both are saved', async () => {
    full.at = 1;
    const { app, go, port } = await openTwo(['One', 'Two']);
    await press('Export everything');
    await until(() => screen().includes('Press Continue export'), 'the first file');
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    await go('everything');
    await press('Continue export');
    await until(() => screen().includes('the end of your library'), 'the second file');
    expect([rides(app, 0), rides(app, 1)]).toStrictEqual([['One.fit'], ['Two.fit']]);
    // Under one name, Replace on the second save screen would remove the first.
    const [first = '', second = ''] = app.saved.map((each) => each.name);
    expect(first).toMatch(/^on-your-left-\d{4}-\d\d-\d\d\.zip$/);
    expect(second).toBe(first.replace('.zip', '-part-2.zip'));
    await go('erase');
    expect(box()).toBeUndefined();
    await erase();
    await until(() => screen().includes('holds nothing about you'), 'the erase');
    expect(await held(port)).toBe(0);
  });

  it('does not forget that the first of two files lacked a ride', async () => {
    full.at = 1;
    const { go } = await openTwo([EMPTY, 'One', 'Two']);
    await press('Export everything');
    await until(() => screen().includes('Press Continue export'), 'the first file');
    expect(screen()).toContain('1 ride could not be put in it');
    await press('Continue export');
    await until(() => screen().includes('the end of your library'), 'the second file');
    expect(screen()).toContain(COPY_NOT_CONFIRMED_TEXT);
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
    expect(box()).toBeDefined();
  });

  it('counts only the files of this export: a new one starts from nothing', async () => {
    full.at = 1;
    const { app, go } = await openTwo(['One', 'Two']);
    await press('Export everything');
    await until(() => screen().includes('Press Continue export'), 'the first file');
    await press('Continue export');
    await until(() => screen().includes('the end of your library'), 'the second file');
    // Only the first of the two rides is in the file the rider saves now.
    await press('Export everything');
    await until(() => screen().includes('Press Continue export'), 'the first file again');
    expect(app.saved.map((each) => /-part-\d/.exec(each.name)?.[0])).toStrictEqual([
      undefined,
      '-part-2',
      undefined,
    ]);
    await go('erase');
    expect(screen()).toContain(ERASE_NO_COPY_TEXT);
  });

  it('asks for the phrase before anything else', () => {
    expect(eraseDecision('', true, 'unknown')).toMatchObject({ refusal: 'not-confirmed' });
    // A browser is asked what it always was.
    expect(eraseDecision(PHRASE, true)).toMatchObject({ ready: true });
  });
});
