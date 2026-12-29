// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Android save screen's plugin asks the rider for a place, writes there, and
 * answers only whether it did — #5068.
 *
 * CI does not build Android, so this reads the source, as
 * `sensitive-clipboard-source.test.ts` does. It proves the calls are written, not
 * that a device saves the file: that is the owner's device check.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ANDROID = join(import.meta.dirname, '../../android/app/src/main');
const plugin = readFileSync(
  join(ANDROID, 'java/dev/openzigs/onyourleft/SaveFilePlugin.java'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
/** Every permission the manifest names in an element of its own, commented out or not. */
const permissions = [
  ...readFileSync(join(ANDROID, 'AndroidManifest.xml'), 'utf8').matchAll(
    /<uses-permission\s[^>]*android:name="([^"]+)"/g,
  ),
].map((each) => each[1]);
const adapter = readFileSync(join(import.meta.dirname, '../save-file/save-file.ts'), 'utf8');

/** The name `save-file.ts` hands `registerPlugin`. */
const registeredName = /registerPlugin<SaveFilePlugin>\('(\w+)'\)/.exec(adapter)?.[1];

describe('SaveFilePlugin.java (#5068)', () => {
  it('is the plugin the web side registers, by name, with the four methods it calls', () => {
    expect(registeredName).toBe('SaveFile');
    expect(plugin).toContain(`@CapacitorPlugin(name = "${registeredName ?? ''}")`);
    expect(
      [...plugin.matchAll(/@PluginMethod\s+public void (\w+)\(PluginCall call\)/g)].map(
        (each) => each[1],
      ),
    ).toStrictEqual(['begin', 'append', 'discard', 'finish']);
    expect(plugin.match(/@PluginMethod/g)).toHaveLength(4);
    expect([...new Set(plugin.match(/call\.getString\("\w+"\)/g))]).toStrictEqual([
      'call.getString("name")',
      'call.getString("id")',
      'call.getString("data")',
    ]);
  });

  it('asks the system for one document, and the app for no storage permission', () => {
    expect(plugin).toContain('extends ActivityResultContracts.CreateDocument');
    expect(plugin).toContain('chooser.launch(part.name)');
    expect(permissions).toContain('android.permission.BLUETOOTH_CONNECT');
    expect(permissions.filter((each) => /STORAGE|READ_MEDIA/.test(each ?? ''))).toStrictEqual([]);
  });

  it('asks for the type Android gives the name’s own extension, so it adds none of its own — #5068', () => {
    expect(plugin).toContain('getMimeTypeFromExtension(extension)');
    expect(plugin).toContain('.setType(known == null ? ANY_FILE : known)');
  });

  it('keeps the ride’s bytes out of the activity’s saved state, which cannot hold them', () => {
    // `Plugin.startActivityForResult` puts the call's options there.
    expect(plugin).not.toMatch(/startActivityForResult|saveCall|@ActivityCallback/);
    expect(plugin).toMatch(
      /void load\(\)\s*\{\s*chooser =\s*getBridge\(\)\s*\.registerForActivityResult\(/,
    );
  });

  it('holds no whole file in memory: a part is written as it comes, and copied a piece at a time — #5068', () => {
    expect(plugin).toContain('part.out.write(Base64.decode(data, Base64.DEFAULT));');
    expect(plugin).toContain('out.write(some, 0, count);');
    expect(plugin).not.toMatch(/readAllBytes|ByteArrayOutputStream|byte\[\] contents/);
  });

  it('keeps no copy of its own: not after a save, a failure or a rider who left, nor from a last run — #5068', () => {
    const chosen = plugin.slice(plugin.indexOf('void chosen('), plugin.indexOf('void write('));
    expect(chosen).toMatch(/if \(place == null\) \{\s*if \(file != null\) file\.delete\(\);/);
    expect(chosen).toMatch(/finally \{\s*file\.delete\(\);/);
    expect(plugin.slice(plugin.indexOf('void discard(PluginCall'))).toMatch(
      /close\(part\);\s*part\.file\.delete\(\);/,
    );
    expect(plugin.slice(plugin.indexOf('void load()'), plugin.indexOf('File folder()'))).toContain(
      'for (File each : left) each.delete();',
    );
    expect(plugin).toContain('new File(getContext().getCacheDir(), FOLDER)');
  });

  it('waits for the bytes to be on the disk before it says saved — #5068', () => {
    expect(plugin).toContain('Os.fsync(out.getFD());');
    expect(plugin).toMatch(/if \(failed\.errno != OsConstants\.EINVAL\) throw new IOException\(/);
    expect(plugin).toContain(
      'if (out instanceof FileOutputStream) settle((FileOutputStream) out);',
    );
  });

  it('says it was saved only after the write, and rejects one that failed', () => {
    const wrote = plugin.indexOf('write(place, file);');
    const failed = plugin.indexOf('call.reject("The file could not be written")', wrote);
    const saved = plugin.indexOf('put("saved", true)');
    expect(wrote).toBeGreaterThan(0);
    expect(failed).toBeGreaterThan(wrote);
    expect(saved).toBeGreaterThan(failed);
    expect(plugin.match(/put\("saved", true\)/g)).toHaveLength(1);
    // A rider who left is answered, and nothing is written for them.
    expect(plugin).toMatch(
      /if \(place == null\) \{[^}]*\{\s*call\.resolve\([^;]*put\("saved", false\)/,
    );
  });

  it('empties a file the rider chose to replace, so no end of another ride is left in it', () => {
    // Mode "w", which is also the default, need not truncate, and behind Downloads it does not.
    expect(plugin.match(/openOutputStream\([^)]*\)/g)).toStrictEqual([
      'openOutputStream(place, "wt")',
    ]);
  });

  it('deletes after a failed save only a document that was empty before it, never the rider’s own file', () => {
    // Asked before the write, because opening the file empties it.
    const asked = plugin.indexOf('boolean empty = isEmpty(place);');
    expect(asked).toBeGreaterThan(0);
    expect(asked).toBeLessThan(plugin.indexOf('write(place, file);'));
    const deletes = plugin.match(/.*\bdiscard\(place\);/g)?.map((each) => each.trim());
    expect(deletes).toStrictEqual(['if (empty) discard(place);', 'if (empty) discard(place);']);
    expect(plugin.match(/deleteDocument\(/g)).toHaveLength(1);
    // A size nobody states is no proof that the file is empty.
    expect(plugin).toContain(
      'return row != null && row.moveToFirst() && !row.isNull(0) && row.getLong(0) == 0;',
    );
    expect(plugin).toMatch(/catch \(RuntimeException unanswered\) \{\s*return false;/);
  });

  it('answers no path: a page learns only whether the file was saved', () => {
    expect(plugin.match(/\.put\("(\w+)"/g)).toStrictEqual([
      '.put("id"',
      '.put("saved"',
      '.put("saved"',
    ]);
    expect(plugin).not.toMatch(/getPath|getAbsolutePath|place\.toString|getMessage/);
  });
});
