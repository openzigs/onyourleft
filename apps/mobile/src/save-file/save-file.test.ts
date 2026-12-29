// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { saveFileInShell, type SaveFilePlugin } from './save-file';

function scripted(answer: () => Promise<{ readonly saved: boolean }>): {
  readonly plugin: SaveFilePlugin;
  readonly calls: { readonly name: string; readonly data: string }[];
} {
  const calls: { readonly name: string; readonly data: string }[] = [];
  return {
    calls,
    plugin: {
      save: (options) => {
        calls.push(options);
        return answer();
      },
    },
  };
}

const saved = (): Promise<{ readonly saved: boolean }> => Promise.resolve({ saved: true });

describe('a file saved through the shell’s own save screen — #5064', () => {
  it('hands the plugin the name and every byte, and nothing else', async () => {
    const { plugin, calls } = scripted(saved);
    // Longer than one chunk, and holding every byte value.
    const bytes = Uint8Array.from({ length: 100_001 }, (_, index) => index % 256);
    expect(await saveFileInShell(plugin, 'Tuesday.fit', bytes)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(Object.keys(calls[0] ?? {}).sort()).toStrictEqual(['data', 'name']);
    expect(calls[0]?.name).toBe('Tuesday.fit');
    const read = Uint8Array.from(atob(calls[0]?.data ?? ''), (character) =>
      character.charCodeAt(0),
    );
    expect(read).toStrictEqual(bytes);
  });

  it('writes a view’s own bytes, not the buffer behind it', async () => {
    const { plugin, calls } = scripted(saved);
    await saveFileInShell(plugin, 'a.fit', new Uint8Array([9, 1, 2, 9]).subarray(1, 3));
    expect(calls[0]?.data).toBe(btoa('\u0001\u0002'));
  });

  it('says so when the rider left without choosing a place', async () => {
    const { plugin } = scripted(() => Promise.resolve({ saved: false }));
    expect(await saveFileInShell(plugin, 'a.fit', new Uint8Array(1))).toBe(false);
  });

  it('counts an answer that does not say it was saved as not saved', async () => {
    const { plugin } = scripted(() => Promise.resolve({} as { readonly saved: boolean }));
    expect(await saveFileInShell(plugin, 'a.fit', new Uint8Array(1))).toBe(false);
  });

  it('passes a failed write on, for the page to say it was not saved', async () => {
    const { plugin } = scripted(() => Promise.reject(new Error('No space')));
    await expect(saveFileInShell(plugin, 'a.fit', new Uint8Array(1))).rejects.toThrow('No space');
  });
});
