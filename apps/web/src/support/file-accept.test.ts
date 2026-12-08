// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **No file input in this client offers the camera in the iOS app** — App
 * Review's rejection of 2026-12-08, guideline 2.1(a); `file-accept.ts` says
 * what went wrong and why the value.
 *
 * Every `<input … type="file" …>` under `apps/web/src` is found, its `accept`
 * read as the iOS app's WebKit reads it ({@link iosOffersCameraOrPhotos}, a
 * port of `WKFileUploadPanel.mm`'s `presentWithParameters:`), and refused when
 * that WebKit would put *Photo Library* and *Take Photo or Video* beside
 * *Choose Files*.
 *
 * ⚠️ **What it cannot do: open a picker.** The value's effect on a real iOS
 * picker (the menu gone, a FIT, GPX, TCX, ZIP and GZ file still selectable) was
 * checked on iOS simulators for the pull request that added it; the port of
 * WebKit's rule is what a later change is held to.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DOCUMENT_ACCEPT } from '../rider-text/document-file';
import { fileOnlyAccept, IOS_FILE_ACCEPT } from './file-accept';

const SRC = join(import.meta.dirname, '..');

/**
 * Whether iOS's WebKit opens its media menu for this `accept`: an empty set of
 * types it knows, or any image, movie or audio type, means *Photo Library* and
 * *Take Photo or Video* are offered.
 *
 * Conservative where WebKit's own tables decide: an extension is credited with
 * nothing (WebKit drops one it has no MIME type for, and `.fit` and `.tcx` are
 * such), unless it is a picture or film extension, which counts against.
 */
function iosOffersCameraOrPhotos(accept: string | undefined): boolean {
  const tokens = (accept ?? '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token !== '');
  let knownFileType = false;
  for (const token of tokens) {
    if (token === '*/*') return true;
    if (token.startsWith('.')) {
      if (MEDIA_EXTENSIONS.has(token)) return true;
      continue;
    }
    if (/^(?:image|video|audio)\//.test(token)) return true;
    if (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(token)) knownFileType = true;
  }
  return !knownFileType;
}

const MEDIA_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.heic',
  '.heif',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
  '.mov',
  '.mp4',
  '.m4v',
  '.avi',
  '.webm',
  '.mp3',
  '.m4a',
  '.wav',
  '.aac',
]);

/**
 * The named `accept` values a file input may use, each as the iOS app sees it.
 * A new name is added here, by the person who adds the input.
 */
const NAMED_ACCEPT: Readonly<Record<string, string | undefined>> = {
  DOCUMENT_ACCEPT,
};

/** Every non-test `.ts`/`.tsx` file under `apps/web/src`. */
function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$|testing\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

/**
 * `text` with its block comments and whole-line `//` comments blanked, so that
 * prose naming an input is not read as one.
 */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, '');
}

/** The text of each `<input …>` JSX element in `text`, braces and strings respected. */
function inputTags(text: string): string[] {
  const tags: string[] = [];
  for (const match of text.matchAll(/<input\b/g)) {
    let depth = 0;
    let quote: string | undefined;
    for (let at = match.index; at < text.length; at += 1) {
      const char = text[at];
      if (quote !== undefined) {
        if (char === quote) quote = undefined;
        continue;
      }
      if (char === '"' || char === "'" || char === '`') quote = char;
      else if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) {
        tags.push(text.slice(match.index, at + 1));
        break;
      }
    }
  }
  return tags;
}

/**
 * The `accept` a file input's tag gives the iOS app, or why it cannot be read.
 * Accepted forms: a string literal, a name in {@link NAMED_ACCEPT}, or a call
 * of {@link fileOnlyAccept}.
 */
function iosAccept(tag: string): { accept: string | undefined } | { problem: string } {
  const literal = /\baccept="([^"]*)"/.exec(tag);
  if (literal !== null) return { accept: literal[1] };
  const expression = /\baccept=\{([^}]*)\}/.exec(tag)?.[1]?.trim();
  if (expression === undefined) return { problem: 'has no accept attribute' };
  if (/^fileOnlyAccept\(/.test(expression)) return { accept: fileOnlyAccept('ios') };
  if (Object.hasOwn(NAMED_ACCEPT, expression)) return { accept: NAMED_ACCEPT[expression] };
  return { problem: `has an accept this check cannot read: {${expression}}` };
}

/** Every file input under `files` that would offer the camera in the iOS app. */
function faults(files: readonly string[]): { inputs: number; faults: string[] } {
  let inputs = 0;
  const found: string[] = [];
  for (const file of files) {
    const text = withoutComments(readFileSync(file, 'utf8'));
    const where = relative(SRC, file);
    // A file input made outside JSX would escape the scan below.
    if (/\.type\s*=\s*['"]file['"]|setAttribute\(\s*['"]type['"]\s*,\s*['"]file['"]/.test(text)) {
      found.push(`${where}: makes a file input outside JSX, which this check cannot read`);
    }
    for (const tag of inputTags(text)) {
      if (!/\btype="file"/.test(tag)) continue;
      inputs += 1;
      const id = /\bid=(?:"([^"]*)"|\{([^}]*)\})/.exec(tag);
      const name = `${where} ${id?.[1] ?? id?.[2] ?? '<input>'}`;
      const read = iosAccept(tag);
      if ('problem' in read) found.push(`${name} ${read.problem}`);
      else if (iosOffersCameraOrPhotos(read.accept)) {
        found.push(`${name}: accept ${JSON.stringify(read.accept)} offers the camera on iOS`);
      }
    }
  }
  return { inputs, faults: found };
}

describe('fileOnlyAccept', () => {
  it('is public.data in the iOS app, and nothing in Android or a browser (#51)', () => {
    expect(fileOnlyAccept('ios')).toBe(IOS_FILE_ACCEPT);
    expect(fileOnlyAccept('android')).toBeUndefined();
    expect(fileOnlyAccept(undefined)).toBeUndefined();
  });

  it('is a value iOS opens the Files picker for, with no camera', () => {
    expect(iosOffersCameraOrPhotos(IOS_FILE_ACCEPT)).toBe(false);
  });
});

describe('iosOffersCameraOrPhotos — WebKit’s rule', () => {
  it.each([
    [undefined, true],
    ['', true],
    ['*/*', true],
    ['image/*', true],
    ['video/mp4', true],
    ['audio/*', true],
    ['application/json,image/png', true],
    // WebKit has no MIME type for these, so the set is empty: the menu.
    ['.fit,.gpx,.tcx', true],
    ['.json,.jpg', true],
    ['.json,application/json', false],
    ['.txt,.md,.markdown,text/plain,text/markdown', false],
    ['application/octet-stream', false],
  ])('%j → %s', (accept, offers) => {
    expect(iosOffersCameraOrPhotos(accept)).toBe(offers);
  });
});

describe('iosAccept — reading a tag', () => {
  it.each([
    ['<input type="file" />', 'has no accept attribute'],
    [
      '<input type="file" accept={SOMETHING} />',
      'has an accept this check cannot read: {SOMETHING}',
    ],
  ])('%s → %s', (tag, problem) => {
    expect(iosAccept(tag)).toEqual({ problem });
  });

  it('reads a literal, a named value and the helper', () => {
    expect(iosAccept('<input type="file" accept=".json,application/json" />')).toEqual({
      accept: '.json,application/json',
    });
    expect(iosAccept('<input accept={DOCUMENT_ACCEPT} type="file" />')).toEqual({
      accept: DOCUMENT_ACCEPT,
    });
    expect(iosAccept('<input type="file" accept={fileOnlyAccept(kind)} />')).toEqual({
      accept: IOS_FILE_ACCEPT,
    });
  });

  it('finds a tag whose attributes hold a `>` inside braces', () => {
    expect(inputTags('a <input onChange={(e) => go(e)} type="file" /> b')).toEqual([
      '<input onChange={(e) => go(e)} type="file" />',
    ]);
  });
});

describe('every file input in this client, in the iOS app', () => {
  const files = sources(SRC);

  it('scans the inputs it is meant to', () => {
    // A walk that found nothing would pass the case below. Five on 2026-12-08:
    // Files' two, the route, the workout and the rider-text document.
    expect(faults(files).inputs).toBeGreaterThanOrEqual(5);
  });

  it('opens the Files picker alone: no Photo Library, no Take Photo or Video', () => {
    expect(faults(files).faults).toEqual([]);
  });
});
