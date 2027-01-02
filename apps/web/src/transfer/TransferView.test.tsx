// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The screen itself: what a rider can do with a keyboard, what they are told
 * while it runs, and what they are told about each file afterwards.
 *
 * The store under it is the **real** one — `@onyourleft/store`'s activity store
 * over `fake-indexeddb`, seeded through the round-trip harness — so an
 * assertion that a ride can be exported is an assertion about a ride that was
 * written to a database and read back, not about a fixture the view was handed.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  kilograms,
  metres,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import {
  activityId,
  routeId,
  type ActivityId,
  type ActivityStore,
  type RouteId,
  type UnitSystem,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  recordingFor,
  rideFor,
  riderTextFor,
  seedAthletes,
  streamSetFor,
  workoutGoalsFor,
  type StoreHarness,
} from '@onyourleft/store/testing';

import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  settledWhen,
  typeInto,
  type Mounted,
} from '../testing/mount';

import { webCryptoDigest } from './browser';
import { MAXIMUM_IMPORT_FILE_BYTES } from './file-format';
import { FAILURE_SENTENCE, FAULT_SENTENCE } from './import-batch';
import type {
  AccountStore,
  CourseStore,
  DownloadableFile,
  TransferPort,
  TransferStore,
} from './store-port';
import { INSTANCE_SESSION_STORAGE_KEY } from '../instance/instance-port';
import { INSTANCE_ACCOUNT_STORAGE_KEY } from '../instance/sign-in';
import { rideTitle } from '../library/ride-title';
import { signInEraser } from '../sign-in-ports';
import {
  RETIRED_HOSTED_MODEL_STORAGE_KEY,
  retiredHostedKeyEraser,
} from '../camera/retired-hosted-key';
import { THEME_STORAGE_KEY, themeEraser } from '../design/theme-selection';
import { createRememberedSensors, type RememberedSensors } from '../ride/remembered-sensors';
import { createTrainerTargetMemory, type TrainerTargetMemory } from '../ride/trainer-target-memory';
import {
  instanceAnalysisEraser,
  PENDING_JOBS_STORAGE_KEY,
} from '../ride-analysis/instance-analysis';
import { addWaypoint, emptyDraft } from '../routing/draft';
import { browserDraftStorage } from '../routing/draft-storage';
import { changedBySyncEraser, markChangedBySync } from '../workouts/changed-by-sync';
import { holdsAnything } from './held';
import { FAULTED_GPX_COORDINATES, faultedGpx, syntheticCourseGpx, syntheticGpx } from './testing';
import { FILES_IMPORT_MEANS } from '../routes/two-importers';
import type { AccountExportReport } from './export-everything';
import {
  ERASE_CONFIRM_HEADING,
  everythingSentence,
  NO_FILE_JOB_HEADING,
  TransferView,
} from './TransferView';
import {
  COPY_NOT_CONFIRMED_TEXT,
  ERASE_CANNOT_REACH,
  ERASE_REFUSAL_TEXT,
  ERASE_REMOVES,
} from './erase-device';
import { FILE_JOBS } from './file-jobs';
import { buttonsByView, onePrimaryViolations } from '../a11y/button-hierarchy';
import { SELECTED_HEADING_ID } from '../shell/ListDetail';
import { hrefForFileJob } from '../shell/routes';
import { answerTwoPanes } from '../testing/panes';
import { IOS_FILE_ACCEPT } from '../support/file-accept';

// `join` rather than `new URL(…, import.meta.url)`, which Vite rewrites into an asset URL.
const themeCss = readFileSync(join(import.meta.dirname, '../design/theme.css'), 'utf8');

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;
let saved: DownloadableFile[] = [];
/** What an erase forgot outside the store — the `localStorage` route draft. */
let forgotten: string[] = [];

beforeEach(() => {
  saved = [];
  forgotten = [];
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness?.destroy();
  harness = undefined;
  localStorage.clear();
  vi.unstubAllEnvs();
});

/** A port over the real store, with the two browser side effects captured. */
async function openPort(): Promise<TransferPort> {
  const open = createStoreHarness();
  harness = open;
  await seedAthletes(open);
  const store: TransferStore & AccountStore & CourseStore = await open.write((handle) =>
    Promise.resolve(handle),
  );
  let next = 0;
  return {
    store,
    athleteId: ATHLETE_A,
    newActivityId: (): ActivityId => {
      next += 1;
      return activityId(`ui-${String(next)}`);
    },
    newRouteId: (): RouteId => {
      next += 1;
      return routeId(`ui-route-${String(next)}`);
    },
    now: () => unixSeconds(1_760_000_000),
    timeZone: 'Europe/London',
    digest: webCryptoDigest,
    save: (file) => {
      saved.push(file);
      return Promise.resolve('downloads');
    },
    drafts: { held: () => false, forget: () => forgotten.push('draft') },
    theme: { held: () => false, forget: () => forgotten.push('theme') },
    retiredHostedKey: { held: () => false, forget: () => forgotten.push('retired-hosted-key') },
    instance: { held: () => false, forget: () => forgotten.push('instance') },
    instanceAnalysis: { held: () => false, forget: () => forgotten.push('instance-analysis') },
    trainerTargets: { held: () => false, forget: () => forgotten.push('trainer-targets') },
    rememberedSensors: { held: () => false, forget: () => forgotten.push('remembered-sensors') },
    changedWorkouts: { held: () => false, forget: () => forgotten.push('changed-workouts') },
    restorationHold: { held: () => false, forget: () => forgotten.push('restoration-hold') },
    athleteRow: { id: ATHLETE_A, displayName: 'You', createdAt: unixSeconds(1_760_000_000) },
  };
}

/**
 * A `FileList` jsdom will not build for us.
 *
 * `DataTransfer` is the browser's way to make one and jsdom does not implement
 * it usefully, so this is the smallest object that satisfies everything
 * `sourcesOf` does with one: a length, an index, and iteration.
 */
function fileListOf(files: readonly File[]): FileList {
  return {
    length: files.length,
    item: (index: number): File | null => files[index] ?? null,
    [Symbol.iterator]: () => files[Symbol.iterator](),
    ...Object.fromEntries(files.map((file, index) => [index, file])),
  };
}

/** A `File` carrying the archive path a directory picker would report. */
function fileOf(path: string, contents: string): File {
  const name = path.split('/').pop() ?? path;
  const file = new File([contents], name, { type: 'application/octet-stream' });
  Object.defineProperty(file, 'webkitRelativePath', { value: path.includes('/') ? path : '' });
  return file;
}

async function choose(files: readonly File[], selector = '#oyl-import-files'): Promise<void> {
  const input = document.querySelector<HTMLInputElement>(selector);
  if (input === null) {
    throw new Error(`the import input ${selector} is not on the page`);
  }
  Object.defineProperty(input, 'files', { value: fileListOf(files), configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

/** The same, through the folder picker — the one that reports archive paths. */
async function chooseFolder(files: readonly File[]): Promise<void> {
  await choose(files, '#oyl-import-folder');
}

function buttonNamed(text: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document.body, 'button').find((button) =>
    (button.textContent ?? '').includes(text),
  );
  if (found === undefined) {
    throw new Error(
      `no button whose label contains “${text}”; the page has ` +
        queryAll<HTMLButtonElement>(document.body, 'button')
          .map((button) => `“${button.textContent ?? ''}”`)
          .join(', '),
    );
  }
  return found;
}

function statusText(): string {
  return document.querySelector('[role="status"]')?.textContent ?? '';
}

/**
 * Turn the loop until the screen says what is being waited for.
 *
 * One `settle` is enough for a component whose effect resolves a single
 * promise, and nowhere near enough for a batch that reads a file, hashes it
 * with Web Crypto, decodes it and writes two IndexedDB transactions — per
 * source.
 *
 * ⚠️ **Repeated `settle` calls, and not one long `act` scope with the timers
 * inside it.** The single-scope version is the obvious shape and it does not
 * work: React does not flush a state update queued inside an `act` callback
 * until that callback returns, so a loop that waits *inside* one for the screen
 * to change waits for something that cannot happen until it stops. It fails as
 * a timeout, which reads exactly like a hung import. Each `settle` opens and
 * closes its own scope, and closing is what flushes.
 */
async function runToCompletion(ready: () => boolean, what: string): Promise<void> {
  for (let turn = 0; turn < 200; turn += 1) {
    if (ready()) {
      return;
    }
    await settle();
  }
  throw new Error(`gave up waiting for ${what}; the status line said “${statusText()}”`);
}

/** Whether the import panel is reporting a finished batch. */
function finished(): boolean {
  return statusText().includes('Finished');
}

describe('TransferView — without a port', () => {
  it('renders no import control at all, and says why', async () => {
    mounted = await mount(<TransferView selection="import" />);

    // #48 criterion 1: a control that cannot work is not rendered, disabled or
    // otherwise. There is no file input and no import button on this page.
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(queryAll<HTMLButtonElement>(document.body, 'button')).toHaveLength(0);
    expect(document.body.textContent).toContain('Web Crypto');
  });
});

describe('TransferView — importing', () => {
  it('imports a chosen folder and lists every one of its files by archive path', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);

    // Through the folder input, which is the control that reports a file under
    // its path inside the archive. The plain file picker beside it has its own
    // test below; the two differ only in what `sourcesOf` reads the name from.
    await chooseFolder([
      fileOf('activities/first.gpx', syntheticGpx(1)),
      fileOf('activities/notes.txt', 'this is not a ride'),
      fileOf('activities/second.gpx', syntheticGpx(2)),
    ]);
    await activateWithKeyboard(buttonNamed('Import 3 files'));
    await runToCompletion(finished, 'the batch to finish');

    const text = document.body.textContent ?? '';
    // By the name the rider sees in their archive, path and all.
    expect(text).toContain('activities/first.gpx');
    expect(text).toContain('activities/notes.txt');
    expect(text).toContain('activities/second.gpx');
    expect(text).toContain('Not imported');
    // The batch did not stop at the bad file in the middle of it.
    const stored = await (harness ?? never()).read(async (store) =>
      store.listActivitySummaries(ATHLETE_A),
    );
    expect(stored).toHaveLength(2);
  });

  it('names a file from the plain picker by its bare name, with no relative path', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);

    // ⚠️ A bare `new File`, with `webkitRelativePath` left alone rather than
    // defined — which is what the plain picker produces, and also what jsdom
    // produces, because it does not implement that non-standard attribute at
    // all. `lib.dom.d.ts` types it as a `string`, so a `=== ''` comparison
    // typechecks, is `false` for `undefined`, and imports the ride under the
    // filename `undefined` — reported to the rider under that name and written
    // into `originalFile.key` under it too.
    await choose([new File([syntheticGpx(12)], 'good.gpx')]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');

    const text = document.body.textContent ?? '';
    expect(text).toContain('good.gpx');
    expect(text).not.toContain('undefined');

    const stored = await (harness ?? never()).read(async (store) => {
      const summaries = await store.listActivitySummaries(ATHLETE_A);
      const first = summaries[0];
      return first === undefined ? undefined : store.getActivity(ATHLETE_A, first.id);
    });
    expect(stored?.originalFile?.key).toBe('good.gpx');
  });

  it('offers a folder picker, and filters nothing out of what a rider selects', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);

    // The attribute that makes `webkitRelativePath` non-empty, and therefore
    // the one that makes the archive-path branch in `sourcesOf` reachable at
    // all. Without it that branch is code no rider can execute, and the test
    // above would be asserting on a `File` shape the shipped UI never produces.
    const folder = document.querySelector<HTMLInputElement>('#oyl-import-folder');
    expect(folder?.hasAttribute('webkitdirectory')).toBe(true);
    expect(folder?.multiple).toBe(true);

    // And neither input filters by extension. #51's second criterion is that a
    // file this client cannot decode is *reported*, by name — which needs the
    // rider to be able to select it in the first place.
    for (const selector of ['#oyl-import-files', '#oyl-import-folder']) {
      expect(document.querySelector(selector)?.hasAttribute('accept')).toBe(false);
    }
  });

  it('in the iOS app, gives both pickers an accept that takes every file and offers no camera — App Review 2.1(a), 2026-12-08', async () => {
    // App Review's crash: with no `accept`, iOS's WebKit offers *Take Photo or
    // Video* here, and filming asks for the microphone, which the app declares
    // no use of. `public.data` is every file, so #51 still holds on iOS.
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios' });
    try {
      const port = await openPort();
      mounted = await mount(<TransferView selection="import" port={port} />);
      for (const selector of ['#oyl-import-files', '#oyl-import-folder']) {
        expect(document.querySelector(selector)?.getAttribute('accept'), selector).toBe(
          IOS_FILE_ACCEPT,
        );
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('announces progress in a live region as the batch runs and when it finishes', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);

    expect(statusText()).toContain('No files chosen');
    await choose([fileOf('one.gpx', syntheticGpx(3)), fileOf('two.gpx', syntheticGpx(4))]);
    expect(statusText()).toContain('2 files ready');

    await activateWithKeyboard(buttonNamed('Import 2 files'));
    await runToCompletion(finished, 'the batch to finish');

    // A counted sentence, in a `role="status"` region, so it is announced
    // rather than only drawn. #51 asks for progress that is visible; a bar is
    // invisible to a screen reader and to a DOM with no layout.
    expect(statusText()).toContain('Finished 2 of 2 files');
    expect(statusText()).toContain('two.gpx');
  });

  it('cancels a running batch from the keyboard and keeps what already landed', async () => {
    const port = await openPort();
    // A digest that stalls on the second file, so the batch is observably
    // mid-flight when Cancel is pressed rather than finished before the press.
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let call = 0;
    const stalling: TransferPort = {
      ...port,
      digest: async (bytes) => {
        call += 1;
        if (call === 2) {
          await held;
        }
        return webCryptoDigest(bytes);
      },
    };
    mounted = await mount(<TransferView selection="import" port={stalling} />);

    await choose([
      fileOf('one.gpx', syntheticGpx(5)),
      fileOf('two.gpx', syntheticGpx(6)),
      fileOf('three.gpx', syntheticGpx(7)),
    ]);
    // Not before: a cancel control on a screen with nothing running is a
    // control that does nothing, which is what #48's first criterion rejects.
    expect(() => buttonNamed('Cancel import')).toThrow();

    await activateWithKeyboard(buttonNamed('Import 3 files'));
    // The batch takes its files one at a time, so the first ride is stored once
    // the second file's digest is asked for. Pressed before that, on a slow
    // machine, Cancel rightly stores nothing (#5306).
    await settledWhen(() => call === 2, 'the second file to be reached');
    await activateWithKeyboard(buttonNamed('Cancel import'));
    release?.();
    await runToCompletion(finished, 'the cancelled batch to report');

    const text = document.body.textContent ?? '';
    expect(text).toContain('Cancelled');
    // The first was done, the second stopped where it was being read, and the
    // third was never reached. What matters is that nothing is rolled back — the
    // rides already written are the rider's, and re-importing them costs as long
    // again.
    const stored = await (harness ?? never()).read(async (store) =>
      store.listActivitySummaries(ATHLETE_A),
    );
    expect(stored).toHaveLength(1);
    // And the control is gone again, because nothing is running.
    expect(() => buttonNamed('Cancel import')).toThrow();
  });
});

describe('TransferView — a file that was not imported, said plainly (#4017)', () => {
  /** Each failed file's message: its label, its sentence and its folded detail. */
  function failures(): { label: string; sentence: string; detail: string | undefined }[] {
    return queryAll<HTMLElement>(document.body, '.oyl-status--danger').map((message) => ({
      label: message.querySelector('.oyl-status__label')?.textContent ?? '',
      sentence: message.querySelector('.oyl-status__sentence')?.textContent ?? '',
      detail: message.querySelector('details:not([open]) > p')?.textContent ?? undefined,
    }));
  }

  /** The report table's Detail cell for one file. */
  function detailCell(fileName: string): string | undefined {
    const row = queryAll<HTMLTableRowElement>(document.body, 'tbody tr').find(
      (each) => each.cells[0]?.textContent === fileName,
    );
    return row?.cells[2]?.textContent ?? undefined;
  }

  async function importOnly(files: readonly File[]): Promise<void> {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    await choose(files);
    await activateWithKeyboard(
      buttonNamed(`Import ${String(files.length)} file${files.length === 1 ? '' : 's'}`),
    );
    await runToCompletion(finished, 'the batch to finish');
  }

  it('says a FIT file too short to be one in a sentence, in error styling, the decoder’s words folded', async () => {
    await importOnly([fileOf('bad.fit', 'not a fit')]);
    const said = failures();
    expect(said.map(({ label, sentence }) => ({ label, sentence }))).toEqual([
      { label: 'bad.fit: ', sentence: `bad.fit: ${FAILURE_SENTENCE.undecodable}` },
    ]);
    expect(said[0]?.detail).toContain('12 bytes');
    // The table says the same plain sentence, and nothing of the decoder's.
    expect(detailCell('bad.fit')).toBe(FAILURE_SENTENCE.undecodable);
    expect(statusText()).not.toContain('12 bytes');
    // Not in the blue progress line any more than in a warning.
    expect(document.querySelectorAll('.oyl-status--warning')).toHaveLength(0);
  });

  it('says a GPX file that is not XML in a sentence, the parser’s position folded', async () => {
    await importOnly([fileOf('bad.gpx', 'this is not xml')]);
    const [failure] = failures();
    expect(failure?.sentence).toBe(`bad.gpx: ${FAILURE_SENTENCE.undecodable}`);
    expect(failure?.detail).toMatch(/character/);
    expect(detailCell('bad.gpx')).toBe(FAILURE_SENTENCE.undecodable);
  });

  it('says a file larger than any it reads in a sentence, and never reads it', async () => {
    const large = fileOf('everything.tcx', '<TrainingCenterDatabase/>');
    let read = 0;
    Object.defineProperty(large, 'size', { value: MAXIMUM_IMPORT_FILE_BYTES + 1 });
    Object.defineProperty(large, 'arrayBuffer', {
      value: async () => {
        read += 1;
        return Promise.resolve(new ArrayBuffer(0));
      },
    });
    await importOnly([large]);
    const [failure] = failures();
    expect(failure?.sentence).toBe(`everything.tcx: ${FAILURE_SENTENCE['too-large']}`);
    expect(detailCell('everything.tcx')).toBe('This file is larger than this app can import.');
    expect(read).toBe(0);
  });

  it('gives each failed file its own sentence, by what went wrong', async () => {
    await importOnly([fileOf('notes.txt', 'a readme'), fileOf('bad.fit', 'not a fit')]);
    expect(failures().map((each) => each.sentence)).toEqual([
      `notes.txt: ${FAILURE_SENTENCE['unsupported-format']}`,
      `bad.fit: ${FAILURE_SENTENCE.undecodable}`,
    ]);
  });

  it('opens a compressed ride, makes a route of it, and calls a .zip an archive — #5284', async () => {
    const packed = gzipSync(syntheticGpx(7));
    const file = new File([new Uint8Array(packed)], 'ride.gpx.gz');
    const zip = new File([new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])], 'export.zip');
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    // Behind the section's ⓘ: the screen itself keeps one short line (#1013).
    const help = [...document.querySelectorAll('.oyl-section-help')].find((each) =>
      (each.querySelector('summary')?.textContent ?? '').includes('Help with Import'),
    );
    expect(help?.textContent).toContain(
      'Compressed rides (.gz) are opened for you. A .zip has to be unzipped first: then choose the ' +
        'files or the folder from it.',
    );
    await choose([file, zip]);
    await activateWithKeyboard(buttonNamed('Import 2 files'));
    await runToCompletion(finished, 'the batch to finish');
    expect(failures().map((each) => each.sentence)).toEqual([
      `export.zip: ${FAILURE_SENTENCE.archive}`,
    ]);
    const rides = await port.store.listActivitySummaries(ATHLETE_A);
    expect(rides.map((ride) => ride.name)).toEqual(['Ride 7']);
    await activateWithKeyboard(buttonNamed('Make a route from ride.gpx.gz'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('as a route. It is private.'),
      'the route to be saved',
    );
    expect(await port.store.listRoutes(ATHLETE_A)).toHaveLength(1);
  });

  it('counts one file as one file, not “1 of 1 files”', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    await choose([fileOf('one.gpx', syntheticGpx(5))]);
    expect(statusText()).toBe('1 file ready to import.');
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');
    expect(statusText()).toBe('Finished 1 of 1 file. Last: one.gpx: imported.');
    expect(failures()).toEqual([]);
  });

  it('names no coordinate’s value in anything it says about a file', async () => {
    // CLAUDE.md §6: a message about a coordinate names the field and the
    // constraint, never the value — the folded detail included.
    const outOfRange =
      '<?xml version="1.0"?><gpx version="1.1" creator="x"><trk><trkseg>' +
      '<trkpt lat="95.123456" lon="-75.654321"><time>2026-01-01T00:00:00Z</time></trkpt>' +
      '<trkpt lat="95.223456" lon="-75.754321"><time>2026-01-01T00:00:10Z</time></trkpt>' +
      '</trkseg></trk></gpx>';
    await importOnly([fileOf('far.gpx', outOfRange)]);
    // The apparatus: what the decoder said about the coordinates is on the page.
    expect(detailCell('far.gpx')).toMatch(/outside the range a latitude and longitude pair/);
    const said = document.body.textContent ?? '';
    for (const value of ['95.123456', '95.223456', '75.654321', '75.754321']) {
      expect(said).not.toContain(value);
    }
  });
});

describe('TransferView — a file imported with faults, said plainly (#4082)', () => {
  /** One file's Detail cell, as the report table renders it. */
  function detailCell(fileName: string): HTMLTableCellElement {
    const row = queryAll<HTMLTableRowElement>(document.body, 'tbody tr').find(
      (each) => each.cells[0]?.textContent === fileName,
    );
    const cell = row?.cells[2];
    if (cell === undefined) throw new Error(`no report row for ${fileName}`);
    return cell;
  }

  /** What the cell says with its Details toggle left closed. */
  function plainText(cell: HTMLTableCellElement): string {
    const shown = cell.cloneNode(true) as HTMLTableCellElement;
    for (const folded of shown.querySelectorAll('details')) folded.remove();
    return shown.textContent ?? '';
  }

  /** The codec's own sentences, one per item, under the cell's toggle. */
  function folded(cell: HTMLTableCellElement): string[] {
    return queryAll<HTMLLIElement>(cell, 'details > ul > li').map((item) => item.textContent ?? '');
  }

  async function importOnly(files: readonly File[]): Promise<void> {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    await choose(files);
    await activateWithKeyboard(
      buttonNamed(`Import ${String(files.length)} file${files.length === 1 ? '' : 's'}`),
    );
    await runToCompletion(finished, 'the batch to finish');
  }

  it('says a GPX’s dropped position and dropped time plainly, the parser’s words folded', async () => {
    await importOnly([fileOf('faulted.gpx', faultedGpx())]);
    const cell = detailCell('faulted.gpx');
    expect(cell.parentElement?.children[1]?.textContent).toBe('Imported');
    expect(plainText(cell)).toBe(
      `${FAULT_SENTENCE['readings-left-out']} ${FAULT_SENTENCE['times-left-out']}`,
    );
    const toggle = cell.querySelector('details');
    expect(toggle?.open).toBe(false);
    expect(toggle?.querySelector('summary')?.textContent).toBe('Details');
    const words = folded(cell);
    expect(words).toHaveLength(2);
    expect(words[0]).toMatch(/outside the range a latitude and longitude pair can take/);
    expect(words[1]).toMatch(/ISO 8601/);
    // The parser's wording is under the toggle and nowhere else in the cell.
    expect(plainText(cell)).not.toMatch(/character|ISO 8601|trkpt/);
  });

  it('says a FIT file cut short plainly, the decoder’s byte offset folded', async () => {
    const truncated = readFileSync(
      join(
        import.meta.dirname,
        '../../../../packages/fit/fixtures/corpus/truncated-mid-record.fit',
      ),
    );
    await importOnly([new File([truncated], 'short.fit')]);
    const cell = detailCell('short.fit');
    expect(cell.parentElement?.children[1]?.textContent).toBe('Imported');
    expect(plainText(cell)).toContain(FAULT_SENTENCE['cut-short']);
    expect(plainText(cell)).not.toMatch(/byte/);
    expect(folded(cell).join(' ')).toMatch(/at byte \d+/);
  });

  it('names no coordinate’s value in the sentence or under the toggle', async () => {
    await importOnly([fileOf('faulted.gpx', faultedGpx())]);
    // The apparatus: the fault about the position is on the page.
    expect(folded(detailCell('faulted.gpx')).join(' ')).toMatch(/position/);
    const said = document.body.textContent ?? '';
    for (const value of FAULTED_GPX_COORDINATES) {
      expect(said).not.toContain(value);
    }
  });

  it('leaves a clean file’s Detail cell empty, with no toggle', async () => {
    await importOnly([fileOf('clean.gpx', syntheticGpx(3))]);
    const cell = detailCell('clean.gpx');
    expect(cell.textContent).toBe('');
    expect(cell.querySelector('details')).toBeNull();
  });
});

/**
 * The two pickers hold ONE selection — #1030's review. Each draws a chip for
 * its own input, so a choice in one must empty the other (and its chip), and
 * the × on a chip must clear only what that picker chose.
 */
describe('TransferView — the files picker and the folder picker are one selection (#1030)', () => {
  /**
   * Both inputs given writable `files` that a write to `value` empties, as a
   * browser's are — jsdom's own setter refuses a list it did not build.
   */
  function choosable(): void {
    for (const selector of ['#oyl-import-files', '#oyl-import-folder']) {
      const input = document.querySelector<HTMLInputElement>(selector);
      if (input === null) throw new Error(`the import input ${selector} is not on the page`);
      let files: FileList = fileListOf([]);
      Object.defineProperty(input, 'files', {
        configurable: true,
        get: () => files,
        set: (next: FileList) => {
          files = next;
        },
      });
      Object.defineProperty(input, 'value', {
        configurable: true,
        get: () => (files.length === 0 ? '' : 'C:\\fakepath\\x'),
        set: (next: string) => {
          if (next === '') files = fileListOf([]);
        },
      });
    }
  }

  async function pick(selector: string, files: readonly File[]): Promise<void> {
    const input = document.querySelector<HTMLInputElement>(selector);
    if (input === null) throw new Error(`the import input ${selector} is not on the page`);
    input.files = fileListOf(files);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  }

  /** The chip drawn beside one input, or `null`. */
  function chipOf(selector: string): HTMLElement | null {
    const holder = document.querySelector(selector)?.closest('.oyl-file');
    const next = holder?.nextElementSibling ?? null;
    return next?.classList.contains('oyl-file__chip') === true ? (next as HTMLElement) : null;
  }

  async function remove(selector: string): Promise<void> {
    const button = chipOf(selector)?.querySelector('button');
    if (button === null || button === undefined) throw new Error(`no chip beside ${selector}`);
    await activateWithKeyboard(button);
    await settle();
  }

  const FILES = '#oyl-import-files';
  const FOLDER = '#oyl-import-folder';

  it('choosing a folder after files empties the files picker and its chip, and imports the folder only', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    choosable();

    await pick(FILES, [fileOf('loose.gpx', syntheticGpx(20))]);
    expect(chipOf(FILES)?.textContent).toContain('loose.gpx');

    await pick(FOLDER, [
      fileOf('archive/a.gpx', syntheticGpx(21)),
      fileOf('archive/b.gpx', syntheticGpx(22)),
    ]);
    expect(chipOf(FILES)).toBeNull();
    expect(chipOf(FOLDER)?.textContent).toContain('2 files');
    expect(statusText()).toContain('2 files ready');

    await activateWithKeyboard(buttonNamed('Import 2 files'));
    await runToCompletion(finished, 'the batch to finish');
    const text = document.body.textContent ?? '';
    expect(text).toContain('archive/a.gpx');
    expect(text).toContain('archive/b.gpx');
    expect(text).not.toContain('loose.gpx');
    const stored = await (harness ?? never()).read(async (store) =>
      store.listActivitySummaries(ATHLETE_A),
    );
    expect(stored).toHaveLength(2);
  });

  it('choosing files after a folder empties the folder picker and its chip', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    choosable();

    await pick(FOLDER, [fileOf('archive/a.gpx', syntheticGpx(23))]);
    await pick(FILES, [
      fileOf('one.gpx', syntheticGpx(24)),
      fileOf('two.gpx', syntheticGpx(25)),
      fileOf('three.gpx', syntheticGpx(26)),
    ]);
    expect(chipOf(FOLDER)).toBeNull();
    expect(chipOf(FILES)?.textContent).toContain('3 files');
    expect(() => buttonNamed('Import 3 files')).not.toThrow();
  });

  it('× on the folder chip clears the folder selection and leaves nothing stale', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    choosable();

    await pick(FILES, [fileOf('loose.gpx', syntheticGpx(27))]);
    await pick(FOLDER, [fileOf('archive/a.gpx', syntheticGpx(28))]);
    await remove(FOLDER);
    expect(chipOf(FOLDER)).toBeNull();
    expect(chipOf(FILES)).toBeNull();
    expect(statusText()).toContain('No files chosen');
    expect(buttonNamed('Import').disabled).toBe(true);
  });

  it('an empty change from the picker that holds nothing leaves the other picker’s selection', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    choosable();

    // What a remove on a stale chip used to send: an empty `change` from the
    // picker the selection did not come from. It must not wipe the folder.
    await pick(FOLDER, [fileOf('archive/a.gpx', syntheticGpx(32))]);
    await pick(FILES, []);
    expect(chipOf(FOLDER)?.textContent).toContain('a.gpx');
    expect(statusText()).toContain('1 file ready');
    expect(() => buttonNamed('Import 1 file')).not.toThrow();
  });

  it('× on the files chip clears the files selection, and choosing again still imports', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    choosable();

    await pick(FOLDER, [fileOf('archive/a.gpx', syntheticGpx(29))]);
    await pick(FILES, [fileOf('loose.gpx', syntheticGpx(30))]);
    await remove(FILES);
    expect(chipOf(FILES)).toBeNull();
    expect(chipOf(FOLDER)).toBeNull();
    expect(statusText()).toContain('No files chosen');

    await pick(FOLDER, [fileOf('archive/b.gpx', syntheticGpx(31))]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');
    expect(document.body.textContent).toContain('archive/b.gpx');
  });
});

/**
 * The sibling-refresh case: one screen that both writes and reads the same
 * store.
 *
 * Every other export test here seeds its ride **before** mounting, and that is
 * the one ordering under which a stale read is invisible. This one performs the
 * write through the UI and then asserts on the *other* panel, which is where
 * docs/agents/quality-gate.md §5's defect shape shows up a layer above the store: the ride is on
 * disk, `getActivity` would return it, and the page still says there is nothing
 * to export. Anything added here that writes and reads the same store wants a
 * test of this shape.
 */
describe('TransferView — the two panels over one store', () => {
  it('offers a freshly imported ride for export, without a reload', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="export" port={port} />);

    // Nothing on disk, so there is no chooser and the page says why.
    expect(document.querySelector('#oyl-export-ride')).toBeNull();
    expect(document.body.textContent).toContain('There are no rides on this device yet');

    // #3648: the import is its own job, chosen from the list as a link would.
    await mounted.rerender(<TransferView selection="import" port={port} />);
    await choose([fileOf('activities/brought-across.gpx', syntheticGpx(11))]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');

    await mounted.rerender(<TransferView selection="export" port={port} />);
    await runToCompletion(
      () => document.querySelector('#oyl-export-ride') !== null,
      'the export chooser to notice the imported ride',
    );
    // The page no longer contradicts itself.
    expect(document.body.textContent).not.toContain('There are no rides on this device yet');
    const chooser = document.querySelector<HTMLSelectElement>('#oyl-export-ride');
    const exportJob = document.querySelector('[data-oyl-file-job="export"]');
    expect(exportJob?.hasAttribute('hidden')).toBe(false);
    expect(queryAll<HTMLOptionElement>(chooser ?? document.body, 'option')).toHaveLength(1);
    expect(chooser?.textContent).toContain('Ride 11');

    // And it is selectable and exportable in the same visit, which is the whole
    // point of noticing: an import followed by an export is one session.
    await activateWithKeyboard(buttonNamed('Export'));
    await runToCompletion(() => saved.length > 0, 'the export to reach the browser');
    expect(saved[0]?.fileName).toBe('Ride 11.fit');

    // Read back on a connection this component never wrote through, last,
    // because `read()` closes the handle the port is holding.
    const stored = await (harness ?? never()).read(async (store) =>
      store.listActivitySummaries(ATHLETE_A),
    );
    expect(stored).toHaveLength(1);
  });
});

describe('TransferView — exporting', () => {
  it('opens on the ride the address asks for, named as History names it — #4009', async () => {
    const port = await openPort();
    const newer = rideFor(ATHLETE_A, { name: 'Newest', startedAt: unixSeconds(1_760_000_500) });
    const asked = rideFor(ATHLETE_A, {
      name: 'Ride 2025-10-09',
      startedAt: unixSeconds(1_760_000_100),
      hasPosition: false,
    });
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(newer);
      await store.putActivity(asked);
    });

    mounted = await mount(
      <TransferView
        selection="export"
        port={port}
        query={new URLSearchParams({ ride: asked.id }).toString()}
      />,
    );
    await runToCompletion(
      () => document.querySelector('#oyl-export-ride') !== null,
      'the ride list to load',
    );
    const chooser = document.querySelector<HTMLSelectElement>('#oyl-export-ride');
    expect(chooser?.value).toBe(asked.id);
    expect(chooser?.selectedOptions[0]?.textContent).toMatch(new RegExp(`^${rideTitle(asked)} — `));
  });

  it('opens on the first ride when the asked one is not on the device — #4009', async () => {
    const port = await openPort();
    const only = rideFor(ATHLETE_A, { name: 'Only ride' });
    await (harness ?? never()).write(async (store) => store.putActivity(only));
    mounted = await mount(
      <TransferView selection="export" port={port} query="ride=somebody-elses" />,
    );
    await runToCompletion(
      () => document.querySelector('#oyl-export-ride') !== null,
      'the ride list to load',
    );
    expect(document.querySelector<HTMLSelectElement>('#oyl-export-ride')?.value).toBe(only.id);
  });

  it('leaves the distance out of a ride stored at 0 m in the chooser, rather than "0.0 km" — #1070', async () => {
    const port = await openPort();
    const measured = rideFor(ATHLETE_A, { name: 'Measured', distance: metres(42_200) });
    const unknown = rideFor(ATHLETE_A, { name: 'No speed sensor', distance: metres(0) });
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(measured);
      await store.putActivity(unknown);
    });

    mounted = await mount(<TransferView selection="export" port={port} />);
    await runToCompletion(
      () => document.querySelector('#oyl-export-ride') !== null,
      'the ride list to load',
    );

    const labels = queryAll<HTMLOptionElement>(
      document.querySelector('#oyl-export-ride') ?? document.body,
      'option',
    ).map((option) => option.textContent);
    const minutes = String(Math.round(unknown.movingTime / 60));
    expect(labels).toContain(`No speed sensor — ${minutes} min`);
    // A ride with a distance still states it.
    expect(labels.find((label) => label?.startsWith('Measured — '))).toMatch(/42\.2 km/);
    expect(labels.join(' ')).not.toMatch(/\b0\.0\b/);
  });

  it('hands the browser a file for the ride the rider chose', async () => {
    const port = await openPort();
    const ride = rideFor(ATHLETE_A, { name: 'Sunday loop', hasPosition: true });
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 60 }));
    });

    mounted = await mount(<TransferView selection="export" port={port} />);
    await runToCompletion(
      () => document.querySelector('#oyl-export-format') !== null,
      'the ride list to load',
    );

    expect(document.body.textContent).toContain('Sunday loop');

    await activateWithKeyboard(buttonNamed('Export'));
    await runToCompletion(() => saved.length > 0, 'the export to reach the browser');

    expect(saved).toHaveLength(1);
    expect(saved[0]?.fileName).toBe('Sunday loop.fit');
    expect(saved[0]?.bytes.byteLength).toBeGreaterThan(0);
    expect(document.body.textContent).toContain('Saved Sunday loop.fit');
  });

  it('tells the rider when the file could not carry everything (#162)', async () => {
    const port = await openPort();
    // 1970, so no instant in the ride has a FIT representation. The encoder
    // writes the file and reports what it dropped; before #162 this screen
    // took the bytes and threw the report away, so a rider was told "Saved"
    // and nothing else.
    const startedAt = unixSeconds(0);
    const ride = { ...rideFor(ATHLETE_A, { name: 'Dead clock', hasPosition: true }), startedAt };
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 60, startedAt }));
    });

    mounted = await mount(<TransferView selection="export" port={port} />);
    await runToCompletion(
      () => document.querySelector('#oyl-export-format') !== null,
      'the ride list to load',
    );
    await activateWithKeyboard(buttonNamed('Export'));
    await runToCompletion(() => saved.length > 0, 'the export to reach the browser');

    // The file still saved. A lossy file is still the file the rider asked for.
    expect(saved).toHaveLength(1);
    expect(saved[0]?.fileName).toBe('Dead clock.fit');
    // And they are told, in the same place they are told it worked.
    expect(document.body.textContent).toContain('Saved Dead clock.fit');
    expect(document.body.textContent).toContain('not everything fitted in the file');
    expect(document.body.textContent).toContain('a timestamp this format cannot hold');
  });

  it('says what a format cannot carry, from the codec’s own list', async () => {
    const port = await openPort();
    const ride = rideFor(ATHLETE_A, { name: 'Turbo' });
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
    });
    mounted = await mount(<TransferView selection="export" port={port} />);
    await runToCompletion(
      () => document.querySelector('#oyl-export-format') !== null,
      'the ride list to load',
    );

    const select = document.querySelector<HTMLSelectElement>('#oyl-export-format');
    if (select === null) {
      throw new Error('the format chooser is not on the page');
    }
    // FIT carries no lap row's figures until #1471, so the screen says so
    // rather than that FIT carries everything. Which splits are laps it
    // carries since #1320, in this client's own mark.
    expect(document.body.textContent).toContain(
      'This format cannot carry: each lap’s average heart rate, each lap’s highest heart rate, ' +
        'each lap’s average cadence, each lap’s average power, each lap’s best power, ' +
        'each lap’s calories, each lap’s climb. The stored ride keeps them.',
    );
    expect(document.body.textContent).not.toMatch(/lap\.[a-z]/);
    expect(document.body.textContent).not.toContain('FIT carries every channel');

    select.value = 'tcx';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();

    // #1452: in plain words, never the codec's code paths. The list is still
    // the codec's (`TCX_LOSSY_CHANNELS`), named through `LOSSY_CHANNEL_NAMES`.
    expect(document.body.textContent).toContain(
      'This format cannot carry: temperature, the ride’s name, each lap’s climb, ' +
        'each lap’s distance, moving time. The stored ride keeps them.',
    );
    expect(document.body.textContent).not.toMatch(
      /point\.temperature|activity\.name|activity\.movingTime/,
    );

    select.value = 'gpx';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(document.body.textContent).toContain(
      'This format cannot carry: the distance at each point, each lap’s elapsed time, ' +
        'each lap’s distance, each lap’s average heart rate, each lap’s highest heart rate, ' +
        'each lap’s average cadence, each lap’s average power, each lap’s best power, ' +
        'each lap’s calories, which splits are laps and which are part laps, each lap’s ' +
        'climb, moving time. ' +
        'The stored ride keeps them.',
    );
    expect(document.body.textContent).not.toMatch(/point\.distance|lap\.total/);
  });

  it('reports a failed export without taking the page down', async () => {
    const port = await openPort();
    const ride = rideFor(ATHLETE_A, { name: 'No samples' });
    await (harness ?? never()).write(async (store) => store.putActivity(ride));
    mounted = await mount(<TransferView selection="export" port={port} />);
    await runToCompletion(
      () => document.querySelector('#oyl-export-format') !== null,
      'the ride list to load',
    );

    await activateWithKeyboard(buttonNamed('Export'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('was not exported'),
      'the refusal to be reported',
    );

    expect(saved).toHaveLength(0);
    expect(document.body.textContent).toContain('was not exported');
    expect(mounted.caughtErrors).toHaveLength(0);
  });
});

describe('TransferView — one primary on the screen (#668)', () => {
  it('draws importing as the one primary, and no job more than one', async () => {
    // The route walk in `a11y/button-hierarchy.a11y.test.tsx` hands this
    // screen no port, so its four jobs — import, export one, export
    // everything, erase — are held to the rule here, over a real store, each
    // opened at its own address as a rider opens it (#3648).
    const port = await openPort();
    const ride = rideFor(ATHLETE_A, { name: 'One', hasPosition: true });
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
    });

    const control: Readonly<Record<string, string>> = {
      import: '#oyl-import-files',
      export: '#oyl-export-format',
      everything: '#oyl-everything-format',
      erase: '#oyl-erase-confirm',
    };
    const primaries: Record<string, (string | undefined)[]> = {};
    for (const [job, selector] of Object.entries(control)) {
      mounted?.unmount();
      mounted = await mount(
        <main>
          <TransferView selection={job} port={port} />
        </main>,
      );
      await runToCompletion(
        () => document.querySelector(selector) !== null,
        `the ${job} job to render`,
      );
      const [view] = buttonsByView(document);
      expect(view?.buttons, `the ${job} job rendered no button`).toBeGreaterThanOrEqual(1);
      primaries[job] = view?.primaries.map((element) => element.textContent?.trim()) ?? [];
      expect(onePrimaryViolations(document), job).toEqual([]);
    }
    expect(primaries).toEqual({ import: ['Import'], export: [], everything: [], erase: [] });
  });
});

describe('TransferView — what it may say about another platform', () => {
  it('takes every ride and a manifest in one press', async () => {
    const port = await openPort();
    for (const name of ['One', 'Two', 'Three']) {
      const ride = rideFor(ATHLETE_A, { name, hasPosition: true });
      await (harness ?? never()).write(async (store) => {
        await store.putActivity(ride);
        await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
      });
    }

    mounted = await mount(<TransferView selection="everything" port={port} />);
    await runToCompletion(
      () => document.querySelector('#oyl-everything-format') !== null,
      'the export-everything panel to render',
    );
    await activateWithKeyboard(buttonNamed('Export everything'));
    await runToCompletion(() => saved.length >= 4, 'the archive to reach the browser');

    // Three rides and the manifest, and the manifest is last so it can name
    // what was actually written.
    expect(saved).toHaveLength(4);
    expect(saved.at(-1)?.fileName).toBe('on-your-left-account.json');
    expect(document.body.textContent).toContain('Saved 3 rides');
  });

  it('carries the cursor between presses, so a stopped export continues rather than restarting', async () => {
    // #306's third criterion, through the screen. The interesting half is NOT
    // that a cursor exists — `export-everything.test.ts` covers that — but that
    // this panel holds one at all: until #306 it computed `continueAfter`,
    // printed a sentence quoting it, and passed no `after`, so a second press
    // re-exported the library from the start. An optional argument nobody
    // supplies typechecks and is invisible to `check:wiring` (§4j §Limits).
    //
    // ⚠️ **The first two rides share a `startedAt`**, so this is also #306's
    // first criterion end to end: with the instant-only cursor the second press
    // begins strictly after that second and `Two` is unreachable for ever.
    const port = await openPort();
    const at = unixSeconds(1_700_000_000);
    const rides = [
      rideFor(ATHLETE_A, {
        id: activityId('tie-a'),
        name: 'One',
        hasPosition: true,
        startedAt: at,
      }),
      rideFor(ATHLETE_A, {
        id: activityId('tie-b'),
        name: 'Two',
        hasPosition: true,
        startedAt: at,
      }),
      rideFor(ATHLETE_A, {
        id: activityId('z-later'),
        name: 'Three',
        hasPosition: true,
        startedAt: unixSeconds(at + 3_600),
      }),
    ];
    await (harness ?? never()).write(async (store) => {
      for (const ride of rides) {
        await store.putActivity(ride);
        await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
      }
    });

    // Stop the instant the first ride's file is handed over. That is the
    // control a rider presses, and on a library of three it is the only way to
    // reach a page boundary at all — `ACCOUNT_EXPORT_LIMIT` is 500 and the
    // panel deliberately exposes no page size for a test to shrink.
    //
    // Pressing it from inside `save` is what makes the boundary land in a fixed
    // place rather than wherever the loop happened to be when the test next
    // turned it. The button is on the page by then: `run` sets `running` before
    // its first `await`, and React flushes that render at the end of the click's
    // own `act` scope, before the export reaches a file.
    let stopOnNextFile = true;
    const stopping: TransferPort = {
      ...port,
      save: (file) => {
        saved.push(file);
        if (stopOnNextFile) {
          stopOnNextFile = false;
          buttonNamed('Stop').click();
        }
        return Promise.resolve('downloads');
      },
    };

    mounted = await mount(<TransferView selection="everything" port={stopping} />);
    await runToCompletion(
      () => document.querySelector('#oyl-everything-format') !== null,
      'the export-everything panel to render',
    );
    await activateWithKeyboard(buttonNamed('Export everything'));
    await runToCompletion(
      () => saved.some((file) => file.fileName === 'on-your-left-account.json'),
      'the stopped run to write its manifest',
    );

    expect(saved.filter((file) => file.fileName.endsWith('.fit'))).toHaveLength(1);
    expect(document.body.textContent).toContain('press Continue export to take the rest');

    // The label is the assertion: a panel that had discarded the cursor would
    // offer the first-press control again, and `buttonNamed` would throw.
    await activateWithKeyboard(buttonNamed('Continue export'));
    await runToCompletion(
      () => saved.filter((file) => file.fileName === 'on-your-left-account.json').length >= 2,
      'the continued run to write its manifest',
    );

    // Each ride once, in list order, across the two presses. Against the
    // instant-only cursor `Two.fit` is missing; against a panel that held no
    // cursor `One.fit` appears twice.
    expect(
      saved.filter((file) => file.fileName.endsWith('.fit')).map((file) => file.fileName),
    ).toEqual(['One.fit', 'Two.fit', 'Three.fit']);
    expect(document.body.textContent).toContain('Saved 2 more rides');
    expect(document.body.textContent).toContain('that is the end of your library');
    // And the library having ended, the panel is back to offering a whole one.
    expect(buttonNamed('Export everything')).toBeDefined();
    expect(mounted.caughtErrors).toHaveLength(0);
  });

  it('offers a way back to a whole archive after a stop', async () => {
    // The pair to the resume: without it a rider who stopped an export can
    // only ever take the rest, and the one thing a partial archive lacks is a
    // manifest describing all of it.
    const port = await openPort();
    const rides = [
      rideFor(ATHLETE_A, { id: activityId('back-a'), name: 'One', hasPosition: true }),
      rideFor(ATHLETE_A, { id: activityId('back-b'), name: 'Two', hasPosition: true }),
    ];
    await (harness ?? never()).write(async (store) => {
      for (const ride of rides) {
        await store.putActivity(ride);
        await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
      }
    });

    let stopOnNextFile = true;
    const stopping: TransferPort = {
      ...port,
      save: (file) => {
        saved.push(file);
        if (stopOnNextFile) {
          stopOnNextFile = false;
          buttonNamed('Stop').click();
        }
        return Promise.resolve('downloads');
      },
    };
    mounted = await mount(<TransferView selection="everything" port={stopping} />);
    await runToCompletion(
      () => document.querySelector('#oyl-everything-format') !== null,
      'the export-everything panel to render',
    );
    await activateWithKeyboard(buttonNamed('Export everything'));
    await runToCompletion(
      () => saved.some((file) => file.fileName === 'on-your-left-account.json'),
      'the stopped run to write its manifest',
    );

    await activateWithKeyboard(buttonNamed('Start over'));

    // The cursor is gone, the stopped run's sentence with it, and the next
    // press takes the library from the top.
    expect(buttonNamed('Export everything')).toBeDefined();
    expect(document.body.textContent).not.toContain('press Continue export to take the rest');
  });

  it('abandons the resume when the rider changes format', async () => {
    // A cursor says which rides have been taken, not which files exist. Carried
    // across a format change it would leave the first half of one archive as
    // FIT and the second as GPX — neither a complete archive in either format
    // nor anything the manifest describes.
    const port = await openPort();
    // Two, not one: a Stop only produces a cursor when it leaves a ride
    // unreached, and a library of one is finished before the Stop is read.
    const rides = [
      rideFor(ATHLETE_A, { id: activityId('one-a'), name: 'One', hasPosition: true }),
      rideFor(ATHLETE_A, { id: activityId('two-b'), name: 'Two', hasPosition: true }),
    ];
    await (harness ?? never()).write(async (store) => {
      for (const ride of rides) {
        await store.putActivity(ride);
        await store.putStreamSet(streamSetFor(ride, { sampleCount: 30 }));
      }
    });

    let stopOnNextFile = true;
    const stopping: TransferPort = {
      ...port,
      save: (file) => {
        saved.push(file);
        if (stopOnNextFile) {
          stopOnNextFile = false;
          buttonNamed('Stop').click();
        }
        return Promise.resolve('downloads');
      },
    };
    mounted = await mount(<TransferView selection="everything" port={stopping} />);
    await runToCompletion(
      () => document.querySelector('#oyl-everything-format') !== null,
      'the export-everything panel to render',
    );
    await activateWithKeyboard(buttonNamed('Export everything'));
    await runToCompletion(
      () => saved.some((file) => file.fileName === 'on-your-left-account.json'),
      'the stopped run to write its manifest',
    );
    expect(buttonNamed('Continue export')).toBeDefined();

    const select = document.querySelector<HTMLSelectElement>('#oyl-everything-format');
    if (select === null) {
      throw new Error('the format select is not on the page');
    }
    select.value = 'gpx';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();

    expect(buttonNamed('Export everything')).toBeDefined();
    // And the stopped run's sentence goes with it: it names the Continue
    // control, and leaving it beside a button that no longer exists is the
    // screen contradicting itself.
    expect(document.body.textContent).not.toContain('press Continue export to take the rest');
  });

  it('says what the archive contains before the rider presses anything', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="everything" port={port} />);
    await settle();

    // #34's revision block and ADR 0004: this archive is a concentration of
    // exactly the data a privacy zone protects, and a rider about to put it in
    // a cloud folder is owed the sentence beforehand.
    expect(document.body.textContent).toContain('centres of your privacy zones');
    expect(document.body.textContent).toContain('private key is never written');
  });

  it('will not erase without the typed phrase, and then does', async () => {
    const port = await openPort();
    const ride = rideFor(ATHLETE_A, { name: 'Last one', hasPosition: true });
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 20 }));
    });

    mounted = await mount(<TransferView selection="erase" port={port} />);
    await runToCompletion(
      () => document.querySelector('#oyl-erase-confirm') !== null,
      'the erase panel to render',
    );

    // Pressing it with an empty box does nothing but say why.
    //
    // ⚠️ No `harness.read` here, deliberately. That primitive **discards every
    // open handle** before it opens a fresh one — which is what makes it an
    // honest round trip, and which would close the handle this mounted
    // component is still holding through `port.store`. The next store call from
    // the page would then reject with `DatabaseClosedError`, and the test would
    // be reporting a fault it caused. The fresh-connection read is at the end,
    // after the component is finished with.
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await settle();
    expect(document.body.textContent).toContain('to confirm');

    const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
    if (box === null) {
      throw new Error('the confirmation box is not on the page');
    }
    // `typeInto` rather than assigning `.value`: React tracks a controlled
    // input through its own value setter, so a direct assignment updates the
    // DOM and leaves the component's state behind.
    expect(forgotten, 'nothing is forgotten before the phrase is typed').toStrictEqual([]);
    await typeInto(box, 'erase everything');
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('holds nothing about you'),
      'the erase to finish',
    );
    // #672: the palette choice is on this device outside the store, as the
    // half-drawn route is, and the erase forgets both through the port.
    expect([...forgotten].sort()).toStrictEqual([
      // The marks on workouts a sync changed go with the workouts.
      'changed-workouts',
      'draft',
      'instance',
      'instance-analysis',
      // #2669: the sensors the shell remembers go through the same port.
      'remembered-sensors',
      // #1763: the iOS restoration hold, and the recording id it names.
      'restoration-hold',
      'retired-hosted-key',
      'theme',
      'trainer-targets',
    ]);

    // Now, and only now, read back through a connection nothing on the page
    // is holding — the ride has to be gone from disk rather than from a
    // component's state.
    mounted.unmount();
    mounted = undefined;
    expect(
      await (harness ?? never()).read(async (store) => store.listActivitySummaries(ATHLETE_A)),
    ).toStrictEqual([]);
  });

  it.each([['web'], ['']])(
    'erases a sign-in when it is all the device holds, on the channel “%s” (#5097)',
    async (channel) => {
      // `web` is the copy that opens in a browser, whose own sign-in storage is
      // empty: the erase reads the real one.
      vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', channel);
      localStorage.setItem(INSTANCE_SESSION_STORAGE_KEY, '{"origin":"https://ride.example"}');
      localStorage.setItem(INSTANCE_ACCOUNT_STORAGE_KEY, '{"origin":"https://ride.example"}');
      localStorage.setItem('oyl.other', 'kept');
      const port = { ...(await openPort()), instance: signInEraser() };
      mounted = await mount(<TransferView selection="erase" port={port} />);
      await settle();
      const press = async (): Promise<void> => {
        const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
        if (box === null) {
          throw new Error('the confirmation box is not on the page');
        }
        await typeInto(box, 'erase everything');
        await activateWithKeyboard(buttonNamed('Erase everything'));
      };
      await press();
      await runToCompletion(
        () => (document.body.textContent ?? '').includes('holds nothing about you'),
        'the erase to finish',
      );
      expect({ ...localStorage }).toStrictEqual({ 'oyl.other': 'kept' });

      // And now there is nothing, and it says so.
      await press();
      await runToCompletion(
        () => (document.body.textContent ?? '').includes(ERASE_REFUSAL_TEXT['nothing-to-erase']),
        'the refusal',
      );
    },
  );

  it('erases a sign-in made in another tab after the panel was opened (#5097)', async () => {
    const port = { ...(await openPort()), instance: signInEraser() };
    mounted = await mount(<TransferView selection="erase" port={port} />);
    await settle();
    localStorage.setItem(INSTANCE_SESSION_STORAGE_KEY, '{"origin":"https://ride.example"}');
    const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
    if (box === null) {
      throw new Error('the confirmation box is not on the page');
    }
    await typeInto(box, 'erase everything');
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('holds nothing about you'),
      'the erase to finish',
    );
    expect({ ...localStorage }).toStrictEqual({});
  });

  describe('a device that holds one thing only — #5194', () => {
    /** A port over a device that holds nothing, its own storage for the rest. */
    async function emptyPort(): Promise<TransferPort> {
      const port = await openPort();
      await port.store.deleteAthlete(ATHLETE_A);
      await port.store.ensureAthlete(port.athleteRow);
      return {
        ...port,
        drafts: browserDraftStorage(localStorage),
        theme: themeEraser(window),
        retiredHostedKey: retiredHostedKeyEraser(localStorage),
        instance: signInEraser(),
        instanceAnalysis: instanceAnalysisEraser(localStorage),
        trainerTargets: createTrainerTargetMemory(localStorage),
        rememberedSensors: createRememberedSensors(localStorage),
        changedWorkouts: changedBySyncEraser(localStorage),
      };
    }

    async function pressErase(port: TransferPort): Promise<void> {
      mounted = await mount(<TransferView selection="erase" port={port} />);
      await settle();
      const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
      if (box === null) {
        throw new Error('the confirmation box is not on the page');
      }
      await typeInto(box, 'erase everything');
      await activateWithKeyboard(buttonNamed('Erase everything'));
    }

    async function erased(): Promise<void> {
      await runToCompletion(
        () => (document.body.textContent ?? '').includes('holds nothing about you'),
        'the erase to finish',
      );
    }

    const sensor = deviceId('a-sensor');
    it.each<[string, (port: TransferPort) => void]>([
      [
        'a half-drawn route',
        () => {
          const drawn = addWaypoint(
            emptyDraft(),
            geographicPosition(degreesLatitude(10), degreesLongitude(20)),
            'snapped',
          );
          browserDraftStorage(localStorage).write(drawn.draft);
        },
      ],
      [
        'a remembered sensor',
        (port) => {
          const sensors = port.rememberedSensors as RememberedSensors;
          sensors.remember({ id: sensor, name: 'Strap', role: 'heart-rate' });
        },
      ],
      [
        'a trainer’s last target',
        (port) => {
          const targets = port.trainerTargets as TrainerTargetMemory;
          targets.remember(sensor, watts(150), unixSeconds(1000));
        },
      ],
      [
        'an analysis the rider waits for',
        () => {
          localStorage.setItem(PENDING_JOBS_STORAGE_KEY, '{"ride":{"jobId":"j"}}');
        },
      ],
      [
        'a workout that a sync changed',
        () => {
          markChangedBySync(localStorage, 'workout-a', 1);
        },
      ],
      [
        'a light or dark choice',
        () => {
          localStorage.setItem(THEME_STORAGE_KEY, 'light');
        },
      ],
      [
        'a hosted key from an old version',
        () => {
          localStorage.setItem(RETIRED_HOSTED_MODEL_STORAGE_KEY, 'key');
        },
      ],
    ])('erases %s, outside the store', async (_, put) => {
      const port = await emptyPort();
      put(port);
      expect(localStorage.length).toBe(1);
      await pressErase(port);
      await erased();
      expect({ ...localStorage }).toStrictEqual({});
    });

    it.each<[string, (store: TransferPort['store'] & ActivityStore) => Promise<unknown>]>([
      ['goals', (store) => store.putRiderText(riderTextFor(ATHLETE_A, 'goal'))],
      ['workout goals', (store) => store.putWorkoutGoals(workoutGoalsFor(ATHLETE_A))],
      ['a recording not yet saved', (store) => store.putRecordingSession(recordingFor(ATHLETE_A))],
      ['the rider’s own mass', (store) => store.setAthleteMass(ATHLETE_A, kilograms(70))],
    ])('erases %s, in the store', async (_, put) => {
      const port = await emptyPort();
      const store = port.store as TransferPort['store'] & ActivityStore;
      await put(store);
      expect(await store.holdsAnything(ATHLETE_A)).toBe(true);
      await pressErase(port);
      await erased();
      expect(await store.holdsAnything(ATHLETE_A)).toBe(false);
    });

    it('asks each thing that the port can forget', async () => {
      const port = await emptyPort();
      const names = Object.entries({
        ...port,
        heldSnapshots: { forget: (): void => undefined, snapshotsWaiting: () => 0 },
      }).flatMap(([name, each]) => (typeof each === 'object' && 'forget' in each ? [name] : []));
      expect(names.length).toBeGreaterThan(9);
      for (const name of names) {
        const only = { forget: (): void => undefined, held: () => true, snapshotsWaiting: () => 1 };
        expect(await holdsAnything({ ...port, [name]: only }), name).toBe(true);
      }
    });

    it('says that there is nothing, where there is nothing', async () => {
      const port = await emptyPort();
      // What a forgotten sensor leaves in storage is an empty list.
      const sensors = port.rememberedSensors as RememberedSensors;
      sensors.remember({ id: sensor, name: 'Strap', role: 'heart-rate' });
      sensors.drop(sensor);
      expect(localStorage.length).toBe(1);
      await pressErase(port);
      await runToCompletion(
        () => (document.body.textContent ?? '').includes(ERASE_REFUSAL_TEXT['nothing-to-erase']),
        'the refusal',
      );
    });

    it('does not say so when it cannot tell', async () => {
      const port = await emptyPort();
      vi.spyOn(port.store, 'holdsAnything').mockRejectedValue(new Error('gone'));
      await pressErase(port);
      await runToCompletion(
        () => (document.body.textContent ?? '').includes(ERASE_REFUSAL_TEXT.failed),
        'the refusal',
      );
    });
  });

  it('tells the shell what the unit preference has become, so the screen follows the disk', async () => {
    // ⚠️ The preference is athlete data (ADR 0020 D-2), so the cascade takes
    // it and the recreated row decides what it becomes. Without this the
    // client renders miles over a row that no longer says so until the next
    // reload — the same disagreement between the disk and the UI that
    // `views/SettingsView.tsx` refuses in the other direction.
    const port = await openPort();
    // A device with something on it, or `eraseDecision` refuses before it runs.
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(rideFor(ATHLETE_A, { name: 'Last one' }));
    });
    const reset: (UnitSystem | undefined)[] = [];
    mounted = await mount(
      <TransferView
        selection="erase"
        port={port}
        onUnitsReset={(units) => {
          reset.push(units);
        }}
      />,
    );
    await runToCompletion(
      () => document.querySelector('#oyl-erase-confirm') !== null,
      'the erase panel to render',
    );

    // Not before the erase, and not on a refused one.
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await settle();
    expect(reset).toEqual([]);

    const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
    if (box === null) {
      throw new Error('the confirmation box is not on the page');
    }
    await typeInto(box, 'erase everything');
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('holds nothing about you'),
      'the erase to finish',
    );

    // `undefined` — the row `local-athlete.ts` puts back names no preference,
    // and the shell is the one place that substitutes the default. Reporting
    // `'metric'` from here would be a second substitution.
    expect(reset).toEqual([undefined]);
  });

  it('tells the shell what the recorded weight has become, so the game follows the disk', async () => {
    // ⚠️ #325, and one field along from the case above with a sharper
    // consequence: the mass is not a display preference, it is an input to the
    // physics. A shell that kept the erased value would ride the next route at
    // the weight of an athlete who no longer exists on this device.
    const port = await openPort();
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(rideFor(ATHLETE_A, { name: 'Last one' }));
      await store.setAthleteMass(ATHLETE_A, kilograms(62.4));
    });
    // The weight really was on the row, so the assertion below is not two
    // absences agreeing. ⚠️ Read through `write`, not `read`: the harness's
    // `read` discards every open handle before opening a fresh one — which is
    // the whole point of it — and the port above is holding one, so a `read`
    // here closes the database the screen is about to erase.
    expect(
      await (harness ?? never()).write(async (store) => (await store.getAthlete(ATHLETE_A))?.mass),
    ).toBe(62.4);

    const reset: (number | undefined)[] = [];
    mounted = await mount(
      <TransferView
        selection="erase"
        port={port}
        onMassReset={(mass) => {
          reset.push(mass);
        }}
      />,
    );
    await runToCompletion(
      () => document.querySelector('#oyl-erase-confirm') !== null,
      'the erase panel to render',
    );

    // Not on a refused erase.
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await settle();
    expect(reset).toEqual([]);

    const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
    if (box === null) {
      throw new Error('the confirmation box is not on the page');
    }
    await typeInto(box, 'erase everything');
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('holds nothing about you'),
      'the erase to finish',
    );

    // `undefined` — the row `local-athlete.ts` puts back carries no mass, and
    // `athlete/mass.ts` is the one place that answers what to ride instead.
    expect(reset).toEqual([undefined]);
  });

  it('tells the shell what the kit colour and the bicycle’s paint have become, and the store holds neither after — #623, #5046', async () => {
    // The erase takes the colour with the row (`AthleteRecord.kitColour`), and
    // the shell must follow the disk rather than dress the next ride in it.
    const port = await openPort();
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(rideFor(ATHLETE_A, { name: 'Last one' }));
      await store.setAthleteKitColour(ATHLETE_A, 'magenta');
      await store.setAthleteBicyclePaint(ATHLETE_A, 'black-green');
    });
    expect(
      await (harness ?? never()).write(
        async (store) => (await store.getAthlete(ATHLETE_A))?.kitColour,
      ),
    ).toBe('magenta');

    const reset: (string | undefined)[] = [];
    const repainted: (string | undefined)[] = [];
    mounted = await mount(
      <TransferView
        selection="erase"
        port={port}
        onKitColourReset={(kitColour) => {
          reset.push(kitColour);
        }}
        onBicyclePaintReset={(paint) => {
          repainted.push(paint);
        }}
      />,
    );
    await runToCompletion(
      () => document.querySelector('#oyl-erase-confirm') !== null,
      'the erase panel to render',
    );
    const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
    if (box === null) {
      throw new Error('the confirmation box is not on the page');
    }
    await typeInto(box, 'erase everything');
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('holds nothing about you'),
      'the erase to finish',
    );

    expect(reset).toEqual([undefined]);
    expect(repainted).toEqual([undefined]);
    expect(
      await (harness ?? never()).write(
        async (store) => (await store.getAthlete(ATHLETE_A))?.kitColour,
      ),
    ).toBeUndefined();
    expect(
      await (harness ?? never()).write(
        async (store) => (await store.getAthlete(ATHLETE_A))?.bicyclePaint,
      ),
    ).toBeUndefined();
  });

  it('tells the shell the chosen rider is gone too, and the store holds none after — #2839', async () => {
    // The kit colour's case above, for the field beside it: the erase takes
    // the choice with the row, and the shell must draw the next ride from the
    // disk rather than from what it held.
    const port = await openPort();
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(rideFor(ATHLETE_A, { name: 'Last one' }));
      await store.setAthleteRider(ATHLETE_A, 'female');
    });

    const reset: (string | undefined)[] = [];
    mounted = await mount(
      <TransferView
        selection="erase"
        port={port}
        onRiderBodyReset={(riderBody) => {
          reset.push(riderBody);
        }}
      />,
    );
    await runToCompletion(
      () => document.querySelector('#oyl-erase-confirm') !== null,
      'the erase panel to render',
    );
    const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
    if (box === null) {
      throw new Error('the confirmation box is not on the page');
    }
    await typeInto(box, 'erase everything');
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('holds nothing about you'),
      'the erase to finish',
    );

    expect(reset).toEqual([undefined]);
    expect(
      await (harness ?? never()).write(
        async (store) => (await store.getAthlete(ATHLETE_A))?.riderBody,
      ),
    ).toBeUndefined();
  });

  it('reports the rider of the row put back by the one-choice rule, the sex before the look — 2026-11-20', async () => {
    // Today's put-back row (`localAthleteRecord`) carries neither field, so
    // the two reads agree on it; a row carrying only the calorie sex is where
    // `riderChoiceOf` and `athleteRow.riderBody` part, and the shell must be
    // told what Settings and the game will read off the disk.
    const port = {
      ...(await openPort()),
      athleteRow: {
        id: ATHLETE_A,
        displayName: 'You',
        createdAt: unixSeconds(1_760_000_000),
        calorieSex: 'female' as const,
      },
    };
    await (harness ?? never()).write(async (store) =>
      store.putActivity(rideFor(ATHLETE_A, { name: 'Last one' })),
    );
    const reset: (string | undefined)[] = [];
    mounted = await mount(
      <TransferView
        selection="erase"
        port={port}
        onRiderBodyReset={(riderBody) => {
          reset.push(riderBody);
        }}
      />,
    );
    await runToCompletion(
      () => document.querySelector('#oyl-erase-confirm') !== null,
      'the erase panel to render',
    );
    const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
    if (box === null) {
      throw new Error('the confirmation box is not on the page');
    }
    await typeInto(box, 'erase everything');
    await activateWithKeyboard(buttonNamed('Erase everything'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('holds nothing about you'),
      'the erase to finish',
    );

    expect(reset).toEqual(['female']);
  });

  it('says what erasing cannot reach, and names the signing key, before the button', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="erase" port={port} />);
    await settle();

    // #35: a dialogue that implies more than the architecture can deliver is
    // the worst outcome. These are the three sentences that stop it doing that.
    // #1104 (G-3): "There is no server … nowhere else to ask" stopped being
    // true when instances shipped; the screen now says the erase is local.
    expect(document.body.textContent).not.toContain('There is no server');
    expect(document.body.textContent).not.toContain('nowhere else to ask');
    expect(document.body.textContent).toContain('it is finished on this device only');
    expect(document.body.textContent).toContain('already exported');
    expect(document.body.textContent).toContain('signs as a new identity');
  });

  it('carries the approved nominative-use strings and the non-affiliation sentence', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    const text = document.body.textContent ?? '';

    // ADR 0009 R3's approved strings, verbatim. Asserted here because R3 is a
    // template rather than a wording preference, and a reviewer checking a diff
    // for `strava` needs each hit to be an exact instance of it.
    expect(text).toContain(
      'Import a FIT, GPX or TCX file — including the bulk export from your Strava account.',
    );
    expect(text).toContain(
      'Imports activity files exported from Strava. On Your Left is not affiliated with, ' +
        'endorsed by, or derived from Strava or Zwift.',
    );
  });

  it("keeps the README's non-affiliation sentence the same as the one on the screen (ADR 0009 R3 point 4)", async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    const text = document.body.textContent ?? '';
    const readme = readFileSync(join(import.meta.dirname, '../../../../README.md'), 'utf8').replace(
      /\s+/g,
      ' ',
    );
    const sentence = 'not affiliated with, endorsed by, or derived from Strava or Zwift.';

    expect(readme).toContain(sentence);
    expect(text).toContain(sentence);
  });

  it('offers nothing that claims a connection to another platform, and links to the ADR', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    const text = (document.body.textContent ?? '').toLowerCase();

    // ADR 0009 R3 item 3, and L1's "never as an adjective on one of our
    // features". "Sync with Strava" and "Connect to Strava" are false here as
    // well as risky: there is no connection to anything.
    for (const forbidden of [
      'strava sync',
      'sync with strava',
      'connect to strava',
      'strava import',
      'strava-compatible',
      'works with zwift',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    const adrLink = queryAll<HTMLAnchorElement>(document.body, 'a').find((anchor) =>
      anchor.getAttribute('href')?.includes('0009-clean-room-posture'),
    );
    expect(adrLink).toBeDefined();
  });
});

/**
 * The sentence a rider reads when the account export finishes — #221.
 *
 * A pure function, so it is tested without a DOM: it is the one place the
 * report's counts become words, and words are what a rider acts on. The
 * signed-record clause exists because an archive that silently gained a second
 * file per ride would leave a rider looking at a download folder they cannot
 * explain.
 */
describe('everythingSentence', () => {
  const clean: AccountExportReport = {
    outcomes: [],
    exported: 3,
    failed: 0,
    cancelled: 0,
    signedRecords: 0,
    pictures: { kept: 0, written: 0 },
    unreadable: 0,
    carried: [],
    continueAfter: undefined,
  };

  it('says nothing about signed records when there were none', () => {
    // Most libraries have none — records are written by the recorder, and an
    // imported ride never had one. A clause that was always there would be a
    // caveat every rider learns to skip.
    expect(everythingSentence(clean)).toBe('Saved 3 rides.');
  });

  it('counts the signed records that went with the rides', () => {
    expect(everythingSentence({ ...clean, signedRecords: 2 })).toContain('2 signed records');
  });

  it('says that the files are not all of it when something else could not be read — #5208', () => {
    expect(everythingSentence({ ...clean, unreadable: 1 })).toBe(
      `Saved 3 rides. ${COPY_NOT_CONFIRMED_TEXT}`,
    );
  });

  it('says one record in the singular', () => {
    const sentence = everythingSentence({ ...clean, exported: 1, signedRecords: 1 });

    expect(sentence).toContain('1 signed record');
    expect(sentence).not.toContain('1 signed records');
  });

  it('still reports the failures and the cursor beside it', () => {
    const sentence = everythingSentence({
      ...clean,
      failed: 1,
      cancelled: 2,
      signedRecords: 1,
      continueAfter: {
        startedAt: unixSeconds(1_700_000_000),
        activityId: activityId('ride-a'),
      },
    });

    expect(sentence).toContain('could not be written');
    expect(sentence).toContain('you stopped it');
    // It names the control rather than saying "run it again", because since
    // #306 those are two different buttons.
    expect(sentence).toContain('press Continue export to take the rest');
  });

  it('says how many a continued run added, and that the library is behind you', () => {
    // The ambiguity #306 names: a resumed run that finished says "Saved 2
    // rides" to a rider with nine hundred, and nothing distinguishes that from
    // an archive of the whole library.
    const sentence = everythingSentence({ ...clean, exported: 2 }, true);

    expect(sentence).toBe('Saved 2 more rides; that is the end of your library.');
  });
});

/** The branch a `??` above an already-assigned harness cannot take. */
function never(): StoreHarness {
  throw new Error('the harness is opened by openPort before any test body reaches this');
}

/**
 * #232 — a `.gpx` means two things and this screen is the one a rider reaches
 * for first.
 *
 * The assertions that matter are the two directions of "recoverable in one
 * action": a course the screen **refused** as a ride is still one click from a
 * route, and so is an ordinary ride file the heuristic did not flag.
 */
/**
 * The real store with its one route write made to fail.
 *
 * ⚠️ **A spread does not work here**, and the way it fails is misleading: the
 * store is a class instance, so `{ ...store }` copies its own enumerable
 * properties and none of its prototype methods — and the first thing the page
 * does with the result is call one, reported as
 * `listActivitySummaries is not a function` from a panel that has nothing to do
 * with the test. A proxy keeps every method, **bound to the real instance** so
 * that its private fields still resolve when the page calls it.
 */
function refusingRouteWrites(store: TransferPort['store']): TransferPort['store'] {
  return new Proxy(store, {
    get(target, key) {
      if (key === 'putRoute') {
        return () => Promise.reject(new Error('quota exceeded'));
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function'
        ? (value as (...args: readonly unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

describe('TransferView — did you mean a route?', () => {
  /** Every route a fresh connection can see for this athlete. */
  async function storedRoutes(): Promise<readonly { readonly name: string }[]> {
    return (harness ?? never()).read(async (store) => store.listRoutes(ATHLETE_A));
  }

  async function waitForBody(fragment: string): Promise<void> {
    await runToCompletion(
      () => (document.body.textContent ?? '').includes(fragment),
      `the page to say “${fragment}”`,
    );
  }

  it('says what a file imported here becomes, and links to the other screen', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);

    expect(document.body.textContent).toContain(FILES_IMPORT_MEANS);
    const targets = queryAll<HTMLAnchorElement>(document.body, 'a').map(
      (anchor) => anchor.getAttribute('href') ?? '',
    );
    expect(targets).toContain('#/routes');
  });

  it('offers a route from a course it could not import as a ride, and saves one', async () => {
    // The file a route planner exports: a line, elevation, and no time on any
    // point. It cannot become a ride at all — and until #232 that was the
    // whole of what this screen said about it.
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);

    await choose([new File([syntheticCourseGpx()], 'course.gpx')]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');

    expect(document.body.textContent).toContain('Not imported');
    expect(document.body.textContent).toContain('course to ride rather than a ride you did');

    await activateWithKeyboard(buttonNamed('Make a route from course.gpx'));
    await waitForBody('as a route');

    // Read back through a fresh connection, not from what the click returned.
    const routes = await storedRoutes();
    expect(routes.map((route) => route.name)).toStrictEqual(['A course somebody downloaded 0']);
    expect(document.body.textContent).toContain('It is private.');
  });

  it('offers a route from an ordinary ride file too, so a wrong guess costs one click', async () => {
    // The other direction. `syntheticGpx` carries a heart rate on every point,
    // so `course-shaped.ts` does not flag it — and the button is there anyway,
    // which is the whole of what makes a false negative recoverable.
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);

    await choose([new File([syntheticGpx(21)], 'ride.gpx')]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');

    expect(document.body.textContent).not.toContain('course to ride rather than a ride you did');

    await activateWithKeyboard(buttonNamed('Make a route from ride.gpx'));
    await waitForBody('as a route');

    expect(await storedRoutes()).toHaveLength(1);
    // And the ride it was imported as is still there: making a route adds, it
    // does not undo.
    const rides = await (harness ?? never()).read(async (store) =>
      store.listActivitySummaries(ATHLETE_A),
    );
    expect(rides).toHaveLength(1);
  });

  /** Import one real file of the shared corpus, and press the button that it is offered. */
  const pressRouteFrom = async (name: string): Promise<void> => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    const corpus = join(import.meta.dirname, '../../../../packages/fit/fixtures/corpus');
    await choose([new File([readFileSync(join(corpus, name))], name)]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');
    // Both of this screen's sentences promise it only of a file with a track.
    const said = document.body.textContent?.replace(/\s+/g, ' ');
    expect(said).toContain(
      'every GPX, TCX or FIT file you choose here that has a GPS track can be made into one below',
    );
    expect(said).toContain(
      'Any GPX, TCX or FIT file you just chose that has a GPS track can be made into one here',
    );
    await activateWithKeyboard(buttonNamed(`Make a route from ${name}`));
  };

  it.each(['nominal-ride.gpx', 'nominal-ride.tcx', 'nominal-outdoor-ride.fit'])(
    'makes a route from %s, one of the three types its words name — #5205',
    async (name) => {
      await pressRouteFrom(name);
      await waitForBody('as a route');
      expect(await storedRoutes()).toHaveLength(1);
    },
  );

  it.each(['indoor-no-position.tcx', 'indoor-trainer-no-position.fit'])(
    'makes none from %s, a ride with no GPS track, as its words say — #5205',
    async (name) => {
      await pressRouteFrom(name);
      await waitForBody(`${name} has no route in it that this app can follow.`);
      expect(await storedRoutes()).toHaveLength(0);
    },
  );

  it('offers nothing for a file that is none of the three', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);

    await choose([new File(['a summary spreadsheet'], 'activities.csv')]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');

    expect(document.body.textContent).toContain('Not imported');
    expect(() => buttonNamed('Make a route from')).toThrow();
  });

  it('says a file it cannot read as a route plainly, with the format and parser words under Details — #4126', async () => {
    // The file is read twice (`route-from-import.ts` §"re-read, not
    // retained"), so one that changed on disk between the import and the click
    // is how a GPX the batch decoded reaches the route importer unreadable.
    const course = new TextEncoder().encode(syntheticCourseGpx());
    const cutOff = course.slice(0, 200);
    let replaced = false;
    class ReplacedOnDisk extends File {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return Promise.resolve((replaced ? cutOff : course).slice().buffer);
      }
    }
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);

    await choose([new ReplacedOnDisk([course], 'course.gpx')]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');
    replaced = true;
    await activateWithKeyboard(buttonNamed('Make a route from course.gpx'));
    await waitForBody('isn’t a route this app can read');

    const panel = document.querySelector('.oyl-transfer__courses');
    const message = panel?.querySelector<HTMLElement>('.oyl-status');
    expect(message?.querySelector('.oyl-status__sentence')?.textContent).toContain(
      'course.gpx isn’t a route this app can read.',
    );
    expect(message?.querySelector('.oyl-status__sentence')?.textContent).not.toContain('GPX');
    const details = message?.querySelector('details');
    expect(details?.querySelector('summary')?.textContent).toBe('Details');
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain('course.gpx is not a GPX file this app can read: ');
    expect(await storedRoutes()).toHaveLength(0);
  });

  it('tells the rider when the route could not be saved, and writes nothing', async () => {
    const port = await openPort();
    mounted = await mount(
      <TransferView
        selection="import"
        port={{ ...port, store: refusingRouteWrites(port.store) }}
      />,
    );

    await choose([new File([syntheticCourseGpx()], 'course.gpx')]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');
    await activateWithKeyboard(buttonNamed('Make a route from course.gpx'));
    await waitForBody('could not save it');

    expect(await storedRoutes()).toHaveLength(0);
  });
});

describe('TransferView — the erase, in two sections (#1026)', () => {
  /**
   * The part of the Erase job whose heading reads `heading` — its `h2`, or
   * since #3648 the confirmation's `h3` under it.
   */
  function sectionHeaded(heading: string): HTMLElement {
    const found = [
      ...document.querySelectorAll<HTMLElement>('[data-oyl-file-job="erase"] > *'),
    ].find((section) => section.querySelector('h2, h3')?.textContent === heading);
    if (found === undefined) {
      throw new Error(`no section headed “${heading}”`);
    }
    return found;
  }

  it('tucks what goes behind the section’s ⓘ, and keeps what it cannot reach and the key beside the button', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="erase" port={port} />);
    await runToCompletion(
      () => document.querySelector('#oyl-erase-confirm') !== null,
      'the erase panel to render',
    );

    const erase = sectionHeaded('Erase this device');
    const help = erase.querySelector('details.oyl-section-help');
    expect(help, 'the erase section has no ⓘ').not.toBeNull();
    expect(help?.hasAttribute('open')).toBe(false);
    const tucked = [...(help?.querySelectorAll('li') ?? [])].map((item) => item.textContent);
    expect(tucked).toEqual([...ERASE_REMOVES]);

    // What it cannot reach is in the section, and in no disclosure.
    const reach = [...erase.querySelectorAll('li')].filter(
      (item) => item.closest('details') === null,
    );
    expect(reach.map((item) => item.textContent)).toEqual([...ERASE_CANNOT_REACH]);
    expect(reach.every((item) => item.closest('[data-oyl-kept-visible]') !== null)).toBe(true);

    // The button is in the next part, under the signing key's sentence, and
    // its heading is one level under the job's (#3648).
    const confirm = sectionHeaded(ERASE_CONFIRM_HEADING);
    expect(erase.nextElementSibling).toBe(confirm);
    expect(erase.querySelector('h2')?.textContent).toBe('Erase this device');
    expect(confirm.querySelector('h3')?.textContent).toBe(ERASE_CONFIRM_HEADING);
    expect(confirm.querySelector('#oyl-erase-confirm')).not.toBeNull();
    expect(erase.querySelector('#oyl-erase-confirm')).toBeNull();
    const key = confirm.querySelector('[data-oyl-kept-visible]');
    expect(key?.textContent).toContain('Erasing the signing key cannot be undone');
    expect([...confirm.querySelectorAll('button')].map((button) => button.textContent)).toContain(
      'Erase everything',
    );
  });
});

describe('TransferView — an imported ride’s calorie estimate (#2433)', () => {
  it('estimates a heart-rate ride with the rider’s current inputs, read for the batch', async () => {
    const port = await openPort();
    await (harness ?? never()).write(async (store) => {
      await store.setAthleteRider(ATHLETE_A, 'female');
      await store.setAthleteBirthYear(ATHLETE_A, 1985);
      await store.setAthleteMass(ATHLETE_A, kilograms(64));
    });
    mounted = await mount(<TransferView selection="import" port={port} />);

    // `nominal-ride.gpx` carries heart rate and no power, so only the
    // athlete's inputs can give it a figure.
    const gpx = readFileSync(
      join(import.meta.dirname, '../../../../packages/fit/fixtures/corpus/nominal-ride.gpx'),
      'utf8',
    );
    await choose([fileOf('nominal-ride.gpx', gpx)]);
    await activateWithKeyboard(buttonNamed('Import 1 file'));
    await runToCompletion(finished, 'the batch to finish');

    const [row] = await (harness ?? never()).read(async (store) =>
      store.listActivitySummaries(ATHLETE_A),
    );
    expect(row?.calories?.basis).toBe('heart-rate');
    expect(row!.calories!.energy).toBeGreaterThan(0);
  });
});

/**
 * Files as a list of four jobs beside the chosen one — #3648.
 *
 * Each job is a selection of the same route, handed in as `selection` the way
 * `AppShell` hands it from `#/transfer/selected/<job>`; a `rerender` with
 * another selection is what following a list link does to the mounted view.
 */
describe('TransferView — a list of four jobs (#3648)', () => {
  let restorePanes: (() => void) | undefined;

  afterEach(() => {
    restorePanes?.();
    restorePanes = undefined;
  });

  /** Every form control in the document, drawn or not. */
  function controls(): Element[] {
    return [...document.querySelectorAll('input, select, textarea, button')];
  }

  /** The erase's two controls: its confirmation box and its button. */
  function eraseControls(): (Element | undefined)[] {
    return [
      document.querySelector('#oyl-erase-confirm') ?? undefined,
      queryAll<HTMLButtonElement>(document.body, 'button').find(
        (button) => button.textContent === 'Erase everything',
      ),
    ];
  }

  it('is four links and no form control on one pane, in the list’s order', async () => {
    restorePanes = answerTwoPanes(false, themeCss);
    const port = await openPort();
    mounted = await mount(<TransferView port={port} />);
    await settle();

    const links = queryAll<HTMLAnchorElement>(document.body, 'a[data-oyl-select]');
    expect(links.map((link) => link.textContent)).toEqual([
      'Import',
      'Export a ride',
      'Take everything with you',
      'Erase this device',
    ]);
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      FILE_JOBS.map((job) => hrefForFileJob(job.id)),
    );
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#/transfer/selected/import',
      '#/transfer/selected/export',
      '#/transfer/selected/everything',
      '#/transfer/selected/erase',
    ]);
    // Each row's line describes its link.
    for (const link of links) {
      const line = document.getElementById(link.getAttribute('aria-describedby') ?? '');
      expect(line?.textContent).toBe(FILE_JOBS.find((job) => job.label === link.textContent)?.line);
    }
    expect(controls()).toEqual([]);
    expect(document.querySelector('[aria-current]')).toBeNull();
  });

  it('shows Import beside the list on two panes, with its row current, and no erase', async () => {
    restorePanes = answerTwoPanes(true, themeCss);
    const port = await openPort();
    mounted = await mount(<TransferView port={port} />);
    await settle();

    expect(document.querySelector('[data-oyl-panes]')?.getAttribute('data-oyl-panes')).toBe('2');
    const current = queryAll<HTMLAnchorElement>(document.body, 'a[aria-current="true"]');
    expect(current.map((link) => link.textContent)).toEqual(['Import']);
    expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe('Import');
    expect(document.querySelector('#oyl-import-files')).not.toBeNull();
    expect(eraseControls()).toEqual([undefined, undefined]);
  });

  it('has the erase’s box and button on the Erase job only, and still needs the phrase there', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    await settle();
    for (const job of ['import', 'export', 'everything', 'erase', 'import', 'export'] as const) {
      await mounted.rerender(<TransferView selection={job} port={port} />);
      await settle();
      const [box, button] = eraseControls();
      if (job === 'erase') {
        expect(box, 'the Erase job has no confirmation box').toBeDefined();
        expect(button, 'the Erase job has no button').toBeDefined();
      } else {
        // Not hidden: not in the document at all.
        expect([box, button], `the ${job} job holds the erase`).toEqual([undefined, undefined]);
      }
    }

    // And on the Erase job, the button without the phrase does nothing but say why.
    await mounted.rerender(<TransferView selection="erase" port={port} />);
    await settle();
    const [, button] = eraseControls();
    await activateWithKeyboard(button as HTMLButtonElement);
    await settle();
    expect(document.body.textContent).toContain('to confirm');
    expect(document.body.textContent).not.toContain('holds nothing about you');
  });

  it('keeps an import’s report across a look at another job and at the list', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView selection="import" port={port} />);
    await chooseFolder([
      fileOf('activities/one.gpx', syntheticGpx(1)),
      fileOf('activities/two.gpx', syntheticGpx(2)),
    ]);
    await activateWithKeyboard(buttonNamed('Import 2 files'));
    await runToCompletion(finished, 'the batch to finish');

    /** The report's file names, read off the table the rider reads. */
    const reported = (): string[] =>
      queryAll<HTMLTableCellElement>(
        document.querySelector('[data-oyl-file-job="import"]') ?? document.body,
        'tbody tr > :first-child',
      ).map((cell) => cell.textContent ?? '');
    expect(reported()).toEqual(['activities/one.gpx', 'activities/two.gpx']);

    await mounted.rerender(<TransferView selection="export" port={port} />);
    await settle();
    // The import is out of sight, not gone: the Export job is what is drawn.
    expect(document.querySelector('[data-oyl-file-job="import"]')?.hasAttribute('hidden')).toBe(
      true,
    );
    expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe('Export a ride');

    await mounted.rerender(<TransferView port={port} />);
    await settle();
    await mounted.rerender(<TransferView selection="import" port={port} />);
    await settle();
    expect(document.querySelector('[data-oyl-file-job="import"]')?.hasAttribute('hidden')).toBe(
      false,
    );
    expect(reported()).toEqual(['activities/one.gpx', 'activities/two.gpx']);
    expect(statusText()).toContain('Finished 2 of 2 files');
  });

  it('keeps a finished "export everything" report across a look at another job', async () => {
    const port = await openPort();
    const ride = rideFor(ATHLETE_A, { name: 'Kept', hasPosition: true });
    await (harness ?? never()).write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 20 }));
    });
    mounted = await mount(<TransferView selection="everything" port={port} />);
    await settle();
    await activateWithKeyboard(buttonNamed('Export everything'));
    await runToCompletion(
      () => (document.body.textContent ?? '').includes('Saved 1 ride'),
      'the export to finish',
    );

    await mounted.rerender(<TransferView selection="erase" port={port} />);
    await settle();
    await mounted.rerender(<TransferView selection="everything" port={port} />);
    await settle();
    const job = document.querySelector('[data-oyl-file-job="everything"]');
    expect(job?.hasAttribute('hidden')).toBe(false);
    expect(job?.textContent).toContain('Saved 1 ride.');
  });

  it('moves focus to the chosen job’s heading, and back to its row on the way back', async () => {
    const port = await openPort();
    mounted = await mount(<TransferView port={port} />);
    await settle();
    await mounted.rerender(<TransferView selection="erase" port={port} />);
    await runToCompletion(
      () => document.activeElement?.id === SELECTED_HEADING_ID,
      'focus to reach the Erase job’s heading',
    );
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toBe('Erase this device');

    await mounted.rerender(<TransferView port={port} />);
    await runToCompletion(
      () => document.activeElement?.getAttribute('data-oyl-select') === 'erase',
      'focus to return to the Erase row',
    );
  });

  it('says so at an address that names no job, with the way back', async () => {
    restorePanes = answerTwoPanes(true, themeCss);
    const port = await openPort();
    mounted = await mount(<TransferView selection="nowhere" port={port} />);
    await settle();

    expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe(NO_FILE_JOB_HEADING);
    expect(document.body.textContent).toContain('There is no file job at this address.');
    const back = queryAll<HTMLAnchorElement>(document.body, 'a').find(
      (link) => link.textContent === 'All file jobs',
    );
    expect(back?.getAttribute('href')).toBe('#/transfer');
    expect(controls()).toEqual([]);
  });
});
