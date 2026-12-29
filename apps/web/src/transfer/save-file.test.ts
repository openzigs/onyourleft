// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/** How a file is saved in a browser and in each app — #5068. */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { appShell, scriptedAppFiles } from '../testing/app-files';

import * as browser from './browser';
import { platformFileSaver, saidOf, trySave } from './save-file';

const FILE = {
  fileName: 'Loop.gpx',
  bytes: new Uint8Array([1, 2, 3]),
  mediaType: 'application/gpx+xml',
};
const WORDS = { chosen: 'in the folder', downloads: 'is ready' };

const anchor = () => vi.spyOn(browser, 'saveWithAnchor').mockImplementation(() => undefined);

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('in a browser', () => {
  it('downloads each file by the link, loads nothing of the shell, and writes no archive', async () => {
    const link = anchor();
    const saver = platformFileSaver(undefined, () => Promise.reject(new Error('loaded')));
    expect(await saver.save(FILE)).toBe('downloads');
    expect(link.mock.calls).toStrictEqual([[FILE]]);
    expect(saver.openFile).toBeUndefined();
  });

  it('is what a native shell that names neither app is', async () => {
    const link = anchor();
    const saver = platformFileSaver(appShell('electron'), () => Promise.reject(new Error('no')));
    expect(await saver.save(FILE)).toBe('downloads');
    expect(link).toHaveBeenCalledOnce();
  });
});

describe.each(['android', 'ios'])('in the %s app', (platform) => {
  it('writes the file where the rider chose, and never through the link', async () => {
    const link = anchor();
    const app = scriptedAppFiles(undefined, { platform });
    expect(await app.saver.save(FILE)).toBe('chosen');
    expect(app.saved).toStrictEqual([{ name: 'Loop.gpx', bytes: FILE.bytes }]);
    expect(link).not.toHaveBeenCalled();
  });

  it('answers that nothing was saved when the rider left, and when the write failed', async () => {
    const link = anchor();
    const left = scriptedAppFiles(() => 'leave', { platform });
    expect(await trySave(left.saver.save, FILE)).toBe('cancelled');
    const failed = scriptedAppFiles(() => 'fail', { platform });
    expect(await trySave(failed.saver.save, FILE)).toBe('failed');
    expect([...left.saved, ...failed.saved]).toStrictEqual([]);
    expect(link).not.toHaveBeenCalled();
  });

  it('does not call a file saved that the system could not be asked for', async () => {
    const app = scriptedAppFiles(() => 'unchecked', { platform });
    expect(await trySave(app.saver.save, FILE)).toBe('unchecked');
    const file = await app.saver.openFile('all.zip');
    expect(await file.save()).toBe('unchecked');
  });

  it('opens an archive’s save screen only while the app is on the display', async () => {
    const app = scriptedAppFiles(undefined, { platform });
    const file = await app.saver.openFile('all.zip');
    await file.append(new Uint8Array([7]));
    let now: DocumentVisibilityState = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => now });
    const saving = file.save();
    await new Promise((resolve) => setTimeout(resolve, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(app.screens).toStrictEqual([]);
    now = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await saving).toBe('chosen');
    expect(app.saved).toStrictEqual([{ name: 'all.zip', bytes: new Uint8Array([7]) }]);
  });
});

describe('what is said of a save', () => {
  it('uses the screen’s own words only for a file that went out', () => {
    expect(saidOf('chosen', WORDS)).toStrictEqual({ tone: 'success', text: 'in the folder' });
    expect(saidOf('downloads', WORDS, 'warning')).toStrictEqual({
      tone: 'warning',
      text: 'is ready',
    });
    for (const how of ['cancelled', 'failed'] as const) {
      const said = saidOf(how, WORDS);
      expect(said.label).toBe('Not saved');
      expect(said.text).toMatch(/^The file was not saved\./);
      expect(said.tone).not.toBe('success');
    }
    expect(saidOf('unchecked', WORDS)).toStrictEqual({
      tone: 'warning',
      label: 'Not checked',
      text:
        'The file went to the place you chose, but this app could not check that all of it is ' +
        'there. Open the file to make sure.',
    });
  });
});
