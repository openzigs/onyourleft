// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/** How a ride's file is saved and a page is opened, in a browser and in each shell — #5064. */

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CapacitorGlobal } from '../support/capacitor';
import * as browser from '../transfer/browser';

import type { ShellSaveModule } from '../transfer/save-file';

import { sendRidePlatform, type PageWindow } from './platform';

const FILE = {
  fileName: 'Tuesday.fit',
  bytes: new Uint8Array([1, 2, 3]),
  mediaType: 'application/vnd.ant.fit',
};
const PAGE = 'https://example.test/upload';

afterEach(() => {
  vi.restoreAllMocks();
});

function shell(platform: string): CapacitorGlobal {
  return { isNativePlatform: () => true, getPlatform: () => platform };
}

function fakePage(): { readonly page: PageWindow; readonly went: (readonly unknown[])[] } {
  const went: (readonly unknown[])[] = [];
  return {
    went,
    page: {
      open: (...given: readonly unknown[]) => {
        went.push(['open', ...given]);
        return null;
      },
      location: {
        assign: (address: string | URL) => {
          went.push(['assign', address]);
        },
      },
    },
  };
}

function shellSave(save: () => Promise<boolean>): {
  readonly load: () => Promise<ShellSaveModule>;
  readonly saves: (readonly [string, Uint8Array])[];
} {
  const saves: (readonly [string, Uint8Array])[] = [];
  return {
    saves,
    load: () =>
      Promise.resolve({
        capacitorSaveFilePlugin: () => ({
          begin: () => Promise.reject(new Error('never')),
          append: () => Promise.reject(new Error('never')),
          finish: () => Promise.reject(new Error('never')),
          discard: () => Promise.reject(new Error('never')),
        }),
        openShellFile: () => Promise.reject(new Error('never')),
        saveFileInShell: (_plugin, name, bytes) => {
          saves.push([name, bytes]);
          return save();
        },
      }),
  };
}

const never = (): Promise<ShellSaveModule> => Promise.reject(new Error('loaded the shell'));

describe('in a browser', () => {
  it('hands the file to the browser, loading nothing of the shell', async () => {
    const saved = vi.spyOn(browser, 'saveWithAnchor').mockImplementation(() => undefined);
    const platform = sendRidePlatform(undefined, never, fakePage().page);
    expect(await platform.save(FILE)).toBe('downloads');
    expect(saved.mock.calls).toStrictEqual([[FILE]]);
  });

  it('opens a tab that is told neither who opened it nor from where', () => {
    const { page, went } = fakePage();
    sendRidePlatform(undefined, never, page).openPage(PAGE);
    expect(went).toStrictEqual([['open', PAGE, '_blank', 'noopener,noreferrer']]);
  });
});

describe.each(['android', 'ios'])('in the %s shell', (kind) => {
  it('saves through the shell’s own screen and never the anchor', async () => {
    const anchor = vi.spyOn(browser, 'saveWithAnchor').mockImplementation(() => undefined);
    const { load, saves } = shellSave(() => Promise.resolve(true));
    const platform = sendRidePlatform(shell(kind), load, fakePage().page);
    expect(await platform.save(FILE)).toBe('chosen');
    expect(saves).toStrictEqual([[FILE.fileName, FILE.bytes]]);
    expect(anchor).not.toHaveBeenCalled();
  });

  it('says the rider left without saving, and passes a failed save on', async () => {
    const left = shellSave(() => Promise.resolve(false));
    expect(await sendRidePlatform(shell(kind), left.load, fakePage().page).save(FILE)).toBe(
      'cancelled',
    );
    const broken = shellSave(() => Promise.reject(new Error('No space')));
    await expect(
      sendRidePlatform(shell(kind), broken.load, fakePage().page).save(FILE),
    ).rejects.toThrow('No space');
  });

  it('points the app’s own window at the page, which the shell hands to the system', () => {
    const { page, went } = fakePage();
    sendRidePlatform(shell(kind), never, page).openPage(PAGE);
    expect(went).toStrictEqual([['assign', PAGE]]);
  });
});
