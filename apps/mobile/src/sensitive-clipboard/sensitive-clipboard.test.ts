// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { copySensitive, type SensitiveClipboardPlugin } from './sensitive-clipboard';

function scripted(): {
  readonly plugin: SensitiveClipboardPlugin;
  readonly calls: unknown[];
} {
  const calls: unknown[] = [];
  return {
    calls,
    plugin: {
      copy: (options) => {
        calls.push(options);
        return Promise.resolve();
      },
    },
  };
}

describe('a sensitive copy through the shell’s plugin — #3788', () => {
  it('hands the plugin the text and nothing else', async () => {
    const { plugin, calls } = scripted();
    await copySensitive(plugin, 'aaaa-bbbb\ncccc-dddd');
    expect(calls).toStrictEqual([{ text: 'aaaa-bbbb\ncccc-dddd' }]);
  });

  it('answers nothing, whatever the plugin resolves with', async () => {
    const leaky: SensitiveClipboardPlugin = {
      copy: () => Promise.resolve({ text: 'what was on the clipboard' } as unknown as void),
    };
    await expect(copySensitive(leaky, 'codes')).resolves.toBeUndefined();
  });

  it('passes a plugin that is not there on, for the panel to say it did not copy', async () => {
    const missing: SensitiveClipboardPlugin = {
      copy: () => Promise.reject(new Error('not implemented')),
    };
    await expect(copySensitive(missing, 'codes')).rejects.toThrow('not implemented');
  });
});
