// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The sensitive clipboard plugin marks the copy sensitive, takes only the
 * text and answers nothing — #3788.
 *
 * CI does not build Android, so this reads the source, as
 * `secure-window-source.test.ts` does. It proves the calls are written, not
 * that a keyboard hides the preview: that is the owner's device check.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SOURCE = join(import.meta.dirname, '../../android/app/src/main/java/dev/openzigs/onyourleft');
const plugin = readFileSync(join(SOURCE, 'SensitiveClipboardPlugin.java'), 'utf8');
const adapter = readFileSync(
  join(import.meta.dirname, '../sensitive-clipboard/sensitive-clipboard.ts'),
  'utf8',
);

/** The name `sensitive-clipboard.ts` hands `registerPlugin`. */
const registeredName = /registerPlugin<SensitiveClipboardPlugin>\('(\w+)'\)/.exec(adapter)?.[1];

describe('SensitiveClipboardPlugin.java (#3788)', () => {
  it('is the plugin the web side registers, by name', () => {
    expect(registeredName).toBe('SensitiveClipboard');
    expect(plugin).toContain(`@CapacitorPlugin(name = "${registeredName ?? ''}")`);
  });

  it('has one method, `copy`, the one the adapter calls', () => {
    expect(plugin.match(/@PluginMethod/g)).toHaveLength(1);
    expect(plugin).toMatch(/@PluginMethod\s+public void copy\(PluginCall call\)/);
    expect(adapter).toContain('plugin.copy({ text })');
  });

  it('marks the clip sensitive: the constant from Android 13, the same string by name before', () => {
    expect(plugin).toContain(
      'static final String IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"',
    );
    expect(plugin).toMatch(
      /if \(Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.TIRAMISU\) \{\s*extras\.putBoolean\(ClipDescription\.EXTRA_IS_SENSITIVE, true\);\s*\} else \{\s*extras\.putBoolean\(IS_SENSITIVE, true\);\s*\}/,
    );
    const marked = plugin.indexOf('clip.getDescription().setExtras(extras)');
    expect(marked).toBeGreaterThan(0);
    // Marked before it is put on the clipboard: a clip set first is copied unmarked.
    expect(plugin.indexOf('clipboard.setPrimaryClip(clip)')).toBeGreaterThan(marked);
  });

  it('reads the text and nothing else a page sends', () => {
    expect(plugin.match(/call\.get\w*\(/g)).toStrictEqual(['call.getString(']);
    expect(plugin).toContain('call.getString("text")');
  });

  it('never reads the clipboard, and answers nothing', () => {
    expect(plugin).not.toMatch(/getPrimaryClip|getText\(|hasPrimaryClip|coerceToText/);
    expect(plugin.match(/call\.resolve\([^)]/g)).toBeNull();
    expect(plugin).toContain('call.resolve();');
  });
});
