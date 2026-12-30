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

/** One method of the class, from its name to the next declaration at that depth. */
function method(name: string): string {
  const from = plugin.indexOf(name);
  expect(from).toBeGreaterThan(0);
  const rest = plugin.slice(from);
  return rest.slice(0, rest.indexOf('\n    }\n'));
}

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

  it('does nothing on Capacitor’s plugin thread, where a trainer’s stop would wait behind it', () => {
    // The whole body of each method: whatever stood beside the hand-over would run there.
    const bodies = [
      ...plugin.matchAll(/@PluginMethod\s+public void \w+\(PluginCall call\) \{([^}]*)\}/g),
    ].map((each) => (each[1] ?? '').trim());
    expect(bodies).toStrictEqual([
      'files.execute(() -> start(call));',
      'files.execute(() -> add(call));',
      'files.execute(() -> forget(call));',
      'files.execute(() -> offer(call));',
    ]);
    expect(plugin).toContain(
      'private static final ExecutorService files = Executors.newSingleThreadExecutor();',
    );
    // Capacitor's own thread, by the name that posts to it, from the save screen's answer or anywhere.
    expect(plugin).not.toMatch(/getBridge\(\)\s*\.execute\(|\bbridge\s*\.execute\(/);
    const chosen = method('void chosen(');
    expect(chosen).toContain('files.execute(() -> save(call, file, place));');
    // Nor on the main thread, which draws the ride.
    expect(method('void load(')).toMatch(
      /;\s*files\.execute\(\s*\(\) -> \{\s*File\[\] left = folder\(\)\.listFiles\(\);/,
    );
    const screen = method('void offer(').split('runOnUiThread')[1];
    for (const main of [chosen, screen])
      expect(`${main ?? ''}\n`.replace(/files\.execute\(.*\);\n/g, '')).not.toMatch(
        /\.delete\(\)|::delete|sizeAt|write\(|save\(/,
      );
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

  it('offers no copy that lacks a part: not one it could not add, close, or count in full — #5068', () => {
    const failed =
      /\{\s*part\.file\.delete\(\);\s*call\.reject\("The file could not be written"\);\s*return;\s*\}/;
    const offer = method('void offer(');
    expect(offer).toMatch(
      new RegExp(
        String.raw`if \(!close\(part\) \|\| part\.file\.length\(\) != call\.getData\(\)\.optLong\("size", -1\)\) ${failed.source}`,
      ),
    );
    expect(offer.indexOf('optLong("size", -1)')).toBeLessThan(offer.indexOf('chooser.launch('));
    expect(method('boolean close(')).toMatch(
      /part\.out\.close\(\);\s*return true;\s*\} catch \(IOException failed\) \{\s*return false;/,
    );
    expect(method('void add(')).toMatch(
      /catch \(IOException failed\) \{\s*call\.reject\("The file could not be written"\);\s*return;\s*\}\s*call\.resolve\(\);/,
    );
  });

  it('keeps no copy of its own: not after a save, a failure or a rider who left, nor from a last run — #5068', () => {
    expect(method('void chosen(')).toMatch(
      /if \(place == null\) \{\s*if \(file != null\) files\.execute\(file::delete\);/,
    );
    expect(method('void save(')).toMatch(/finally \{\s*file\.delete\(\);/);
    expect(method('void forget(')).toMatch(/close\(part\);\s*part\.file\.delete\(\);/);
    expect(method('void load(')).toContain('for (File each : left) each.delete();');
    expect(plugin).toContain('new File(getContext().getCacheDir(), FOLDER)');
  });

  it('waits for the bytes to be on the disk, and counts them, before it says saved — #5068', () => {
    const settle = method('boolean settle(');
    expect(settle).toMatch(
      /Os\.fsync\(out\.getFD\(\)\);\s*StructStat kept = Os\.fstat\(out\.getFD\(\)\);/,
    );
    expect(settle).toContain(
      'if (kept.st_size != expected) throw new IOException("Not all of it");',
    );
    expect(settle).toMatch(/if \(failed\.errno != OsConstants\.EINVAL\) throw new IOException\(/);
    expect(method('boolean write(')).toMatch(
      /return out instanceof FileOutputStream\s*&& settle\(\(FileOutputStream\) out, file\.length\(\)\);/,
    );
  });

  it('asks a place that is no disk what it kept, and believes only a wrong size that stays — #5068', () => {
    expect(method('void save(')).toMatch(
      /if \(!write\(place, file\) && !holds\(place, file\.length\(\), before\)\) \{\s*throw /,
    );
    const holds = method('boolean holds(');
    // A provider that has not caught up answers what it did before, which proves nothing.
    expect(holds).toContain(
      'if (size == null || size == expected || size.equals(before)) return true;',
    );
    expect(holds).toContain('if (still == STILL) return false;');
    expect(holds).toContain('still = size.equals(last) ? still + 1 : 1;');
  });

  it('says it was saved only after the write, and rejects one that failed', () => {
    const save = method('void save(');
    const wrote = save.indexOf('write(place, file)');
    const failed = save.indexOf('call.reject("The file could not be written")', wrote);
    const saved = save.indexOf('put("saved", true)');
    expect(wrote).toBeGreaterThan(0);
    expect(failed).toBeGreaterThan(wrote);
    expect(save.slice(failed, saved)).toContain('return;');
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

  it('asks whether a file fits before it empties the one it replaces — #5068', () => {
    const save = method('void save(');
    const asked = save.indexOf(
      'if (!empty && !fits(place, file)) throw new IOException("No room");',
    );
    const opened = save.indexOf('opened = true;');
    expect(asked).toBeGreaterThan(0);
    expect(opened).toBeGreaterThan(asked);
    expect(save.indexOf('write(place, file)')).toBeGreaterThan(opened);
    const fits = method('boolean fits(');
    expect(fits).toContain('openFileDescriptor(place, "r")');
    expect(fits).toContain('return disk.f_bavail * disk.f_frsize + freed >= file.length();');
    // Another app's place may fetch the whole old file to open it.
    expect(fits).toContain('if (!ON_THIS_DEVICE.contains(place.getAuthority())) return true;');
  });

  it('says when a file the rider already had may be damaged, in the code the page reads — #5068', () => {
    expect(method('void save(')).toMatch(
      /if \(opened && !empty\) call\.reject\("The file could not be written", OLDER_FILE\);\s*else call\.reject\(/,
    );
    const code = /String OLDER_FILE = "(\w+)";/.exec(plugin)?.[1];
    const page = readFileSync(
      join(import.meta.dirname, '../../../web/src/transfer/save-file.ts'),
      'utf8',
    );
    expect(code).toBe('OLDER_FILE');
    expect(page).toContain(`?.code === '${code ?? ''}'`);
  });

  it('deletes after a failed save only a document that was empty before it, never the rider’s own file', () => {
    // Asked before the write, because opening the file empties it.
    const save = method('void save(');
    const asked = save.indexOf('Long before = sizeAt(place);');
    expect(asked).toBeGreaterThan(0);
    expect(asked).toBeLessThan(save.indexOf('write(place, file)'));
    // A size nobody states is no proof that the file is empty.
    expect(save).toContain('boolean empty = before != null && before == 0;');
    const deletes = plugin.match(/.*\bdiscard\(place\);/g)?.map((each) => each.trim());
    expect(deletes).toStrictEqual(['if (empty) discard(place);', 'if (empty) discard(place);']);
    expect(plugin.match(/deleteDocument\(/g)).toHaveLength(1);
    const size = method('Long sizeAt(');
    expect(size).toContain(
      'return row != null && row.moveToFirst() && !row.isNull(0) ? row.getLong(0) : null;',
    );
    expect(size).toMatch(/catch \(RuntimeException unanswered\) \{\s*return null;/);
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
