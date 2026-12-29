// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The files an app saves, over a scripted native plugin — #5068.
 *
 * What a screen calls is the real path to the shell: `platformFileSaver` and
 * `@onyourleft/mobile`'s own code. Only the plugin is a double. It does what the
 * Java and the Swift do: it keeps the parts of a file, and writes them to
 * `saved` only for a rider who chose a place.
 */

import type { SaveFilePlugin } from '@onyourleft/mobile';

import type { CapacitorGlobal } from '../support/capacitor';
import { platformFileSaver, type FileSaver } from '../transfer/save-file';

// Not a static import, which `shell-camera.test.ts` refuses wherever it stands. Here
// and not in the saver, so that no test waits for it to load.
const shell = await import('@onyourleft/mobile');

/**
 * What the rider does on the save screen, or that the write fails there:
 * `damage` is Android's, over a file they already had, and `unchecked` is iOS's,
 * of a file the system took and says nothing more about.
 */
export type AtTheScreen = 'choose' | 'leave' | 'fail' | 'damage' | 'unchecked';

export interface AppFiles {
  readonly saver: FileSaver & Required<Pick<FileSaver, 'openFile'>>;
  /** What is on the rider's disk. */
  readonly saved: { readonly name: string; readonly bytes: Uint8Array }[];
  /** The names the save screen was opened with. */
  readonly screens: string[];
  /** The length of each part that crossed the bridge, in base64 characters. */
  readonly parts: number[];
  /** How many files the shell still holds a copy of. */
  readonly held: () => number;
}

export function appShell(platform = 'android'): CapacitorGlobal {
  return { isNativePlatform: () => true, getPlatform: () => platform };
}

export function scriptedAppFiles(
  screen: (name: string) => AtTheScreen | Promise<AtTheScreen> = () => 'choose',
  options: { readonly append?: () => Promise<void>; readonly platform?: string } = {},
): AppFiles {
  const saved: { readonly name: string; readonly bytes: Uint8Array }[] = [];
  const screens: string[] = [];
  const parts: number[] = [];
  const open = new Map<string, { readonly name: string; readonly bytes: Buffer[] }>();
  let next = 0;
  const plugin: SaveFilePlugin = {
    begin: ({ name }) => {
      next += 1;
      open.set(String(next), { name, bytes: [] });
      return Promise.resolve({ id: String(next) });
    },
    append: async ({ id, data }) => {
      await options.append?.();
      parts.push(data.length);
      const file = open.get(id);
      if (file === undefined) throw new Error('No file');
      file.bytes.push(Buffer.from(data, 'base64'));
    },
    finish: async ({ id, size }) => {
      const file = open.get(id);
      if (file === undefined) throw new Error('No file');
      if (Buffer.concat(file.bytes).length !== size) throw new Error('Not all of it');
      screens.push(file.name);
      const answer = await screen(file.name);
      open.delete(id);
      if (answer === 'fail') throw new Error('EIO /storage/emulated/0');
      if (answer === 'damage') throw Object.assign(new Error('EIO'), { code: 'OLDER_FILE' });
      if (answer === 'leave') return { saved: false };
      saved.push({ name: file.name, bytes: new Uint8Array(Buffer.concat(file.bytes)) });
      return answer === 'unchecked' ? { saved: true, unchecked: true } : { saved: true };
    },
    discard: ({ id }) => {
      open.delete(id);
      return Promise.resolve();
    },
  };
  const { save, openFile } = platformFileSaver(appShell(options.platform), () =>
    Promise.resolve({ ...shell, capacitorSaveFilePlugin: () => plugin }),
  );
  if (openFile === undefined) throw new Error('that is no app');
  return { saver: { save, openFile }, saved, screens, parts, held: () => open.size };
}
