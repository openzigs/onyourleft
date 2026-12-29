// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The one way a file leaves this client for the rider's disk** — #5068.
 *
 * - **In a browser** it is the `download` anchor of `browser.ts`, as it always
 *   was. A page is told no more than that the browser has the file.
 * - **In the Android and iOS apps** that anchor does nothing and says nothing,
 *   and until #5068 five screens answered *Saved* over it. There a file goes
 *   through the shell's `SaveFile` plugin (`apps/mobile/src/save-file/`): the
 *   system's own save screen, which answers whether the file was written.
 *
 * ⚠️ **A plugin that fails is a file that was not saved**, never a quiet fall
 * back to an anchor that saves nothing. And `chosen` is the only answer an app
 * may call *saved*.
 *
 * `save-file-callers.test.ts` fails when any other module makes a `download`
 * link of its own.
 */

import type * as Mobile from '@onyourleft/mobile';

import type { StatusTone } from '../design/StatusMessage';
import { platformCapacitor, shellKind, type CapacitorGlobal } from '../support/capacitor';

import { saveWithAnchor } from './browser';
import type { AppFile, DownloadableFile, SavedTo, SaveFile } from './store-port';

/** What the shell's answers are called here. */
const SHELL_SAID: Readonly<Record<Mobile.ShellSaved, SavedTo>> = {
  saved: 'chosen',
  unchecked: 'unchecked',
  left: 'cancelled',
};

/** What saving in a shell needs of `@onyourleft/mobile`: named as a type, loaded by an `import()`. */
export type ShellSaveModule = Pick<
  typeof Mobile,
  'capacitorSaveFilePlugin' | 'openShellFile' | 'saveFileInShell'
>;

const loadShellSave = async (): Promise<ShellSaveModule> => import('@onyourleft/mobile');

export interface FileSaver {
  readonly save: SaveFile;
  /**
   * Start a file that is written in parts and saved once, or `undefined` in a
   * browser, where each file is a download of its own.
   */
  readonly openFile?: ((fileName: string) => Promise<AppFile>) | undefined;
}

export function platformFileSaver(
  capacitor: CapacitorGlobal | undefined = platformCapacitor(),
  load: () => Promise<ShellSaveModule> = loadShellSave,
): FileSaver {
  if (shellKind(capacitor) === undefined) {
    return {
      save: (file) => {
        saveWithAnchor(file);
        return Promise.resolve('downloads');
      },
    };
  }
  return {
    save: async (file) => {
      const mobile = await load();
      const plugin = mobile.capacitorSaveFilePlugin();
      return SHELL_SAID[await mobile.saveFileInShell(plugin, file.fileName, file.bytes)];
    },
    openFile: async (fileName) => {
      const mobile = await load();
      const file = await mobile.openShellFile(mobile.capacitorSaveFilePlugin(), fileName);
      return {
        append: async (bytes) => file.append(bytes),
        discard: async () => file.discard(),
        save: async () => {
          // A long archive outlasts a rider's patience, and Android opens no
          // screen for an app that is not on the display.
          await pageShown();
          return SHELL_SAID[await file.finish()];
        },
      };
    },
  };
}

/** Settles once this page is on the display. */
async function pageShown(): Promise<void> {
  if (document.visibilityState !== 'hidden') return;
  await new Promise<void>((resolve) => {
    const shown = (): void => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', shown);
      resolve();
    };
    document.addEventListener('visibilitychange', shown);
  });
}

/**
 * How a save ended: {@link SavedTo}, `failed` for one that was rejected, or
 * `damaged` for one rejected after the file it was to replace was opened.
 */
export type SaveOutcome = SavedTo | 'failed' | 'damaged';

/**
 * Which failure `error` is. The code is `SaveFilePlugin.java`'s: Android has no
 * way to replace a file all at once, so a write that fails part of the way
 * leaves neither the old file nor the new one.
 */
export function failureOf(error: unknown): 'failed' | 'damaged' {
  return (error as { readonly code?: unknown } | undefined)?.code === 'OLDER_FILE'
    ? 'damaged'
    : 'failed';
}

/** Said of a `damaged` one. */
export const OLDER_FILE_TEXT =
  'If you chose to replace a file you already had, that older file may be damaged.';

/** Save `file`, and never throw: a file that was not saved is an answer, not a fault. */
export async function trySave(save: SaveFile, file: DownloadableFile): Promise<SaveOutcome> {
  try {
    return await save(file);
  } catch (error) {
    return failureOf(error);
  }
}

/** Said in the apps, where the rider chose the folder. */
export const FILE_SAVED_TEXT = 'The file was saved in the folder you chose.';

/** What a screen says of a save. Drawn by `SaveMessage.tsx`. */
export interface SaveSaid {
  readonly tone: StatusTone;
  readonly text: string;
  /** The word before it, where the tone's own would be wrong: `info`'s is only *Note*. */
  readonly label?: string;
}

/** Said of an `unchecked` one, after where it went. */
export const UNCHECKED_TEXT =
  'went to the place you chose, but this app could not check that all of it is there. Open the ' +
  'file to make sure.';

/** What is said of a file that no screen may call saved. */
export const NOT_SAVED: Readonly<
  Record<'unchecked' | 'cancelled' | 'failed' | 'damaged', SaveSaid>
> = {
  unchecked: { tone: 'warning', label: 'Not checked', text: `The file ${UNCHECKED_TEXT}` },
  cancelled: { tone: 'info', label: 'Not saved', text: 'The file was not saved.' },
  failed: {
    tone: 'warning',
    label: 'Not saved',
    text:
      'The file was not saved. This device could not write it. Check that it has free space, ' +
      'then try again.',
  },
  damaged: {
    tone: 'warning',
    label: 'Not saved',
    text:
      `The file was not saved. This device could not write it. ${OLDER_FILE_TEXT} ` +
      'Check that it has free space, then try again.',
  },
};

/**
 * What to say of `how` a save ended. `words` are the screen's own for a file
 * that went out: `chosen` is an app's, which knows it was saved, and `downloads`
 * a browser's, which does not.
 */
export function saidOf(
  how: SaveOutcome,
  words: Readonly<Record<'chosen' | 'downloads', string>>,
  tone: StatusTone = 'success',
): SaveSaid {
  return how === 'chosen' || how === 'downloads' ? { tone, text: words[how] } : NOT_SAVED[how];
}
