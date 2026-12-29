// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Everything this device holds, in one file saved once** — *Export
 * everything* in the Android and iOS apps, #5068.
 *
 * A browser downloads each file of `export-everything.ts` by itself. An app
 * saves a file through the system's save screen, and one of those for every
 * ride is not usable, so here the same files go into one `.zip`. A file inside
 * is byte for byte the one a browser downloads, so once it is out of the
 * archive this app's own import reads it.
 *
 * ## It is written as it is made
 *
 * Each ride is read, encoded and handed to the shell before the next is read
 * (`zip.ts`, `apps/mobile/src/save-file/`), so what the page holds does not grow
 * with a rider's history. The exceptions are `exportEverything`'s own: the list
 * of rides, the manifest, and the kept pictures, which the store reads up to
 * two hundred at a time.
 *
 * What bounds a file is {@link ARCHIVE_STOP_BYTES}, under the format's 4 GiB,
 * and the device's free space, which has to hold the archive twice for a
 * moment: the app's own copy and the rider's. A library past the first is saved
 * in more files than one, through the cursor the browser's five hundred rides
 * use. ⚠️ The app asks for no more rides at a time than
 * {@link ARCHIVE_RIDE_LIMIT}, for the same reason.
 *
 * ## Saved means saved
 *
 * `saved` is answered only when the system said the file was written. A rider
 * who stopped the export or left the save screen, and a write that failed, end
 * with no file and with the shell's own copy deleted.
 */

import {
  exportEverything,
  type AccountExportOptions,
  type AccountExportReport,
} from './export-everything';
import type { AppFile } from './store-port';
import { zipWriter } from './zip';

/** The most rides one archive takes. */
export const ARCHIVE_RIDE_LIMIT = 20_000;

/**
 * How large an archive grows before the rides after it wait for the next one:
 * 3 GiB, which leaves 1 GiB for the manifest and the last ride's own files.
 */
export const ARCHIVE_STOP_BYTES = 3 * 1024 ** 3;

export type ArchiveOutcome =
  /** The system wrote the file. */
  | { readonly kind: 'saved'; readonly report: AccountExportReport }
  /** The system took the file, and the app could not see all of it where it went. */
  | { readonly kind: 'unchecked'; readonly report: AccountExportReport }
  /** The rider left the save screen: there is no file. */
  | { readonly kind: 'cancelled' }
  /** The rider stopped the export: there is no file. */
  | { readonly kind: 'stopped' };

export interface ArchiveOptions extends Omit<AccountExportOptions, 'onFile' | 'limit'> {
  readonly openFile: (fileName: string) => Promise<AppFile>;
  readonly signal: AbortSignal;
  /** Everything is in the file, and the system's save screen is about to open. */
  readonly onReady: () => void;
  /** Which file of the library this is, from 1. */
  readonly part?: number | undefined;
  readonly now?: (() => Date) | undefined;
  /** Smaller in a test, which cannot make three gigabytes. */
  readonly stopAt?: number | undefined;
}

/**
 * What the file is called: the day it was made, as the rider's own clock has it.
 * ⚠️ And its number after the first: two of one name, and *Replace* on the second
 * save screen removes the first.
 */
export function archiveFileName(made: Date, part = 1): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  return `on-your-left-${String(made.getFullYear())}-${two(made.getMonth() + 1)}-${two(made.getDate())}${part === 1 ? '' : `-part-${String(part)}`}.zip`;
}

/**
 * Put everything into one file and have the rider save it. A rejection is a file
 * that was not saved, like the two outcomes that are not `saved`.
 */
export async function exportArchive(options: ArchiveOptions): Promise<ArchiveOutcome> {
  const { openFile, onReady, signal, stopAt = ARCHIVE_STOP_BYTES } = options;
  const made = options.now?.() ?? new Date();
  const file = await openFile(archiveFileName(made, options.part));
  const zip = zipWriter(file.append, made);
  // Its own signal: a full archive ends the run as a rider's Stop does, between
  // two rides, and leaves a cursor for the next file.
  const run = new AbortController();
  const stop = (): void => {
    run.abort();
  };
  signal.addEventListener('abort', stop);
  if (signal.aborted) stop();
  let report: AccountExportReport;
  try {
    report = await exportEverything({
      ...options,
      signal: run.signal,
      limit: ARCHIVE_RIDE_LIMIT,
      onFile: async ({ fileName, bytes }) => {
        await zip.add(fileName, bytes);
        if (zip.size >= stopAt) stop();
      },
    });
    if (!signal.aborted) await zip.end();
  } catch (error) {
    await file.discard();
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
  if (signal.aborted) {
    await file.discard();
    return { kind: 'stopped' };
  }
  onReady();
  // Nothing to discard after this: the shell deletes its copy whatever it answers.
  const how = await file.save();
  if (how === 'unchecked') return { kind: how, report };
  return how === 'chosen' ? { kind: 'saved', report } : { kind: 'cancelled' };
}
