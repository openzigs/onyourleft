// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every "Settings → <place>" in the client names a group that exists — #3651.
 *
 * #3642 turned Settings into a list of groups (`groups.ts`), and a sentence or
 * a comment that sends someone to "Settings → Ride HUD" after the card it
 * named was gone sends them nowhere. This reads every source file under
 * `src/` and `browser/` — tests and specs aside, which name groups by id and
 * build such phrases from variables — and checks that the words after each
 * arrow begin with a group's label, on either platform (*Server and storage*
 * is *Storage* where no instance is offered).
 *
 * What it cannot see: a place named without the arrow ("in Settings", "the
 * Ride HUD card"). #3651 read those by hand; a sentence that names only
 * Settings names a place that exists.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { EVERYTHING_OFFERED, IOS_OFFERED } from '../../shell/offered';

import { SETTINGS_GROUPS } from './groups';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Every group's label, on every platform. */
const LABELS: readonly string[] = [
  ...new Set(
    SETTINGS_GROUPS.flatMap((group) => [group.label(EVERYTHING_OFFERED), group.label(IOS_OFFERED)]),
  ),
];

/** The source files to read: `.ts` and `.tsx`, tests, specs and builds aside. */
function sourceFiles(): string[] {
  return ['src', 'browser'].flatMap((top) =>
    readdirSync(join(WEB, top), { recursive: true, encoding: 'utf8' })
      .filter((path) => /\.tsx?$/u.test(path))
      .filter((path) => !/\.(test|spec)\.tsx?$/u.test(path))
      .filter(
        (path) => !path.split(/[\\/]/u).some((part) => part === 'dist' || part === 'node_modules'),
      )
      .map((path) => join(WEB, top, path)),
  );
}

/** Each "Settings → <rest of line>" in `text`, and the place it names. */
function arrowPlaces(text: string): string[] {
  return [...text.matchAll(/Settings → ([^\n]*)/gu)].map((match) => match[1] ?? '');
}

/**
 * Places in the phone's own Settings app, which a sentence may send the rider
 * to: not this app's groups. #1774: iOS's Local Network permission is under
 * Settings → Privacy & Security.
 */
const SYSTEM_SETTINGS_PLACES: readonly string[] = ['Privacy & Security'];

/** Whether `place` begins with one of `labels`, as a whole word. */
function namesAGroup(place: string, labels: readonly string[]): boolean {
  return labels.some(
    (label) => place.startsWith(label) && !/^[\p{L}\p{N}-]/u.test(place.slice(label.length)),
  );
}

describe('#3651 — "Settings → <place>" names a group that exists', () => {
  it('reads the files it means to, and finds arrows in them', () => {
    const files = sourceFiles();
    expect(files.length, 'no source files were read').toBeGreaterThan(100);
    const arrows = files.flatMap((file) => arrowPlaces(readFileSync(file, 'utf8')));
    expect(arrows.length, 'no arrow was found, so this checks nothing').toBeGreaterThan(5);
  });

  it('every arrow names a group label from views/settings/groups.ts', () => {
    const wrong = sourceFiles().flatMap((file) =>
      arrowPlaces(readFileSync(file, 'utf8'))
        .filter((place) => !namesAGroup(place, [...LABELS, ...SYSTEM_SETTINGS_PLACES]))
        .map((place) => `${relative(WEB, file)}: Settings → ${place.slice(0, 40)}`),
    );
    expect(wrong, `groups are: ${LABELS.join(', ')}`).toEqual([]);
  });

  it('a label must end where a word ends', () => {
    expect(namesAGroup('Maps to ride one.', LABELS)).toBe(true);
    expect(namesAGroup('AI analysis’s one disclosure', LABELS)).toBe(true);
    expect(namesAGroup('Storage (Storage where …', LABELS)).toBe(true);
    expect(namesAGroup('Ride HUD sets it', LABELS)).toBe(false);
    expect(namesAGroup('Mapsearch', LABELS)).toBe(false);
    expect(namesAGroup('You-know-what', LABELS)).toBe(false);
  });

  it('admits the phone’s own Settings places, and only those named', () => {
    const admitted = [...LABELS, ...SYSTEM_SETTINGS_PLACES];
    expect(namesAGroup('Privacy & Security → Local Network', admitted)).toBe(true);
    expect(namesAGroup('Privacy & Security → Local Network', LABELS)).toBe(false);
    expect(namesAGroup('General → About', admitted)).toBe(false);
  });

  it('finds every arrow on a line, and the place after each', () => {
    expect(arrowPlaces('a Settings → Maps b\nc Settings → You')).toEqual(['Maps b', 'You']);
  });
});
