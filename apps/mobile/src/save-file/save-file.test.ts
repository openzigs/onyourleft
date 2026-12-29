// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { openShellFile, PART_BYTES, saveFileInShell, type SaveFilePlugin } from './save-file';

type Answer = { readonly saved: boolean; readonly unchecked?: boolean };

/** A plugin that keeps files as the native ones do: by id, in the order the parts came. */
function scripted(
  finish: () => Promise<Answer> = () => Promise.resolve({ saved: true }),
  append: () => Promise<void> = () => Promise.resolve(),
): {
  readonly plugin: SaveFilePlugin;
  readonly calls: string[];
  readonly parts: number[];
  /** The size each save screen was asked for with. */
  readonly sizes: number[];
  /** The files the save screen was opened for, as the system would write them. */
  readonly offered: { readonly name: string; readonly bytes: Uint8Array }[];
} {
  const calls: string[] = [];
  const parts: number[] = [];
  const sizes: number[] = [];
  const offered: { readonly name: string; readonly bytes: Uint8Array }[] = [];
  const open = new Map<string, { readonly name: string; data: number[] }>();
  return {
    calls,
    parts,
    sizes,
    offered,
    plugin: {
      begin: ({ name }) => {
        const id = `file-${String(calls.length)}`;
        calls.push('begin');
        open.set(id, { name, data: [] });
        return Promise.resolve({ id });
      },
      append: async ({ id, data }) => {
        calls.push('append');
        await append();
        const read = atob(data);
        parts.push(read.length);
        const file = open.get(id);
        if (file === undefined) throw new Error('No file');
        file.data = file.data.concat([...read].map((character) => character.charCodeAt(0)));
      },
      finish: ({ id, size }) => {
        calls.push('finish');
        sizes.push(size);
        const file = open.get(id);
        if (file === undefined) return Promise.reject(new Error('No file'));
        open.delete(id);
        offered.push({ name: file.name, bytes: Uint8Array.from(file.data) });
        return finish();
      },
      discard: ({ id }) => {
        calls.push('discard');
        open.delete(id);
        return Promise.resolve();
      },
    },
  };
}

describe('a file saved through the shell’s own save screen — #5068', () => {
  it('hands the plugin the name and every byte, in parts of a bounded size — #5068', async () => {
    const { plugin, offered, parts, calls } = scripted();
    // Longer than two parts, not a multiple of one, and holding every byte value.
    const bytes = Uint8Array.from({ length: 2 * PART_BYTES + 101 }, (_, index) => index % 251);
    expect(await saveFileInShell(plugin, 'Tuesday.fit', bytes)).toBe('saved');
    expect(offered).toHaveLength(1);
    expect(offered[0]?.name).toBe('Tuesday.fit');
    expect(Buffer.from(offered[0]?.bytes ?? []).equals(Buffer.from(bytes))).toBe(true);
    expect(parts).toStrictEqual([PART_BYTES, PART_BYTES, 101]);
    expect(calls).toStrictEqual(['begin', 'append', 'append', 'append', 'finish']);
  });

  it('writes a view’s own bytes, not the buffer behind it', async () => {
    const { plugin, offered } = scripted();
    await saveFileInShell(plugin, 'a.fit', new Uint8Array([9, 1, 200, 9]).subarray(1, 3));
    expect(offered[0]?.bytes).toStrictEqual(new Uint8Array([1, 200]));
  });

  it('says so when the rider left without choosing a place', async () => {
    const { plugin } = scripted(() => Promise.resolve({ saved: false }));
    expect(await saveFileInShell(plugin, 'a.fit', new Uint8Array(1))).toBe('left');
  });

  it('counts an answer that does not say it was saved as not saved', async () => {
    const { plugin } = scripted(() => Promise.resolve({} as Answer));
    expect(await saveFileInShell(plugin, 'a.fit', new Uint8Array(1))).toBe('left');
  });

  it('passes on that the system took the file and could not be asked for all of it', async () => {
    const { plugin } = scripted(() => Promise.resolve({ saved: true, unchecked: true }));
    expect(await saveFileInShell(plugin, 'a.fit', new Uint8Array(1))).toBe('unchecked');
  });

  it('says how long the whole file is, so that a short copy is not offered — #5068', async () => {
    const { plugin, sizes } = scripted();
    const file = await openShellFile(plugin, 'all.zip');
    await file.append(new Uint8Array(PART_BYTES + 3));
    await file.append(new Uint8Array(4));
    await file.finish();
    expect(sizes).toStrictEqual([PART_BYTES + 7]);
  });

  it('passes a failed write on, for the page to say it was not saved', async () => {
    const { plugin } = scripted(() => Promise.reject(new Error('No space')));
    await expect(saveFileInShell(plugin, 'a.fit', new Uint8Array(1))).rejects.toThrow('No space');
  });

  it('opens no save screen for a file a part of which failed, and forgets it — #5068', async () => {
    const { plugin, calls } = scripted(undefined, () => Promise.reject(new Error('No space')));
    await expect(saveFileInShell(plugin, 'a.fit', new Uint8Array(1))).rejects.toThrow('No space');
    expect(calls).toStrictEqual(['begin', 'append', 'discard']);
  });

  it('waits for the save screen that is open before asking for another — #5068', async () => {
    let answer: (given: Answer) => void = () => undefined;
    let screens = 0;
    const { plugin, calls } = scripted(async () => {
      screens += 1;
      return screens === 1
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : { saved: true };
    });
    const first = await openShellFile(plugin, 'one.zip');
    const second = await openShellFile(plugin, 'two.zip');
    const one = first.finish();
    const two = second.finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.filter((each) => each === 'finish')).toHaveLength(1);
    answer({ saved: false });
    expect(await one).toBe('left');
    expect(await two).toBe('saved');
  });

  it('offers the next file though the last one failed — #5068', async () => {
    const broken = scripted(() => Promise.reject(new Error('No space')));
    await expect(saveFileInShell(broken.plugin, 'a.fit', new Uint8Array(1))).rejects.toThrow();
    expect(await saveFileInShell(scripted().plugin, 'b.fit', new Uint8Array(1))).toBe('saved');
  });
});
