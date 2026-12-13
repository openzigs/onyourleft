// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **No file input in this client offers the camera in the iOS app** — App
 * Review's rejection of 2026-12-08, guideline 2.1(a); `file-accept.ts` says
 * what went wrong and why the value.
 *
 * Every file input under `apps/web/src` is found by walking each source's TSX
 * syntax tree ({@link scan}), its `accept` read as the iOS app's WebKit reads
 * it ({@link iosOffersCameraOrPhotos}, a port of `WKFileUploadPanel.mm`'s
 * `presentWithParameters:`), and refused when that WebKit would put *Photo
 * Library* and *Take Photo or Video* beside *Choose Files*. An input whose
 * `type` or `accept` the walk cannot read, through a spread or a value it does
 * not know, is refused too, as is any input made outside JSX syntax.
 *
 * ⚠️ **What it cannot do: open a picker.** The value's effect on a real iOS
 * picker (the menu gone, a FIT, GPX, TCX, ZIP and GZ file still selectable) was
 * checked on iOS simulators for the pull request that added it; the port of
 * WebKit's rule is what a later change is held to. A spread is followed only
 * through same-file consts and arrows, by name, without scope.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';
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
  // iOS gives each a UTI that conforms to public.image, public.movie or
  // public.audio, so WebKit offers the media menu for it too.
  '.svg',
  '.avif',
  '.3gp',
  '.mpg',
  '.mpeg',
  '.mkv',
  '.ogg',
  '.flac',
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

/** A value the scan read from the syntax tree, or why it could not. */
type Read = { readonly value: string | undefined } | { readonly problem: string };

/** The only `fileOnlyAccept` call credited with the iOS value: the real shell's kind. */
const SHELL_CALL = 'fileOnlyAccept(shellKind(platformCapacitor()))';

/** Callees that make an element outside JSX syntax: `createElement('input', …)` and the rest. */
const ELEMENT_FACTORIES = new Set(['createElement', 'jsx', 'jsxs', 'jsxDEV']);

function unwrap(node: ts.Expression): ts.Expression {
  let at = node;
  while (
    ts.isParenthesizedExpression(at) ||
    ts.isAsExpression(at) ||
    ts.isSatisfiesExpression(at) ||
    ts.isNonNullExpression(at)
  ) {
    at = at.expression;
  }
  return at;
}

function stringOf(node: ts.Expression): string | undefined {
  const at = unwrap(node);
  return ts.isStringLiteral(at) || ts.isNoSubstitutionTemplateLiteral(at) ? at.text : undefined;
}

/** What `name` is bound to in `file`: a const's initialiser, or a function. */
function declarationOf(
  name: string,
  file: ts.SourceFile,
): ts.Expression | ts.FunctionDeclaration | undefined {
  let found: ts.Expression | ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node): void => {
    if (found !== undefined) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      found = node.initializer;
    } else if (ts.isFunctionDeclaration(node) && node.name?.text === name) {
      found = node;
    } else {
      ts.forEachChild(node, visit);
    }
  };
  visit(file);
  return found;
}

/**
 * The object literals a spread may carry: written inline, a same-file const, a
 * conditional of those, or what a same-file arrow returns from an expression
 * body. `undefined` for anything else, which the scan cannot read.
 */
function objectsOf(
  node: ts.Expression,
  file: ts.SourceFile,
  depth = 0,
): readonly ts.ObjectLiteralExpression[] | undefined {
  if (depth > 8) return undefined;
  const at = unwrap(node);
  if (ts.isObjectLiteralExpression(at)) return [at];
  if (ts.isConditionalExpression(at)) {
    const whenTrue = objectsOf(at.whenTrue, file, depth + 1);
    const whenFalse = objectsOf(at.whenFalse, file, depth + 1);
    return whenTrue === undefined || whenFalse === undefined
      ? undefined
      : [...whenTrue, ...whenFalse];
  }
  if (ts.isIdentifier(at)) {
    const declared = declarationOf(at.text, file);
    return declared === undefined || ts.isFunctionDeclaration(declared)
      ? undefined
      : objectsOf(declared, file, depth + 1);
  }
  if (ts.isCallExpression(at) && ts.isIdentifier(at.expression)) {
    const declared = declarationOf(at.expression.text, file);
    const fn =
      declared === undefined || ts.isFunctionDeclaration(declared) ? undefined : unwrap(declared);
    if (fn !== undefined && ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) {
      return objectsOf(fn.body, file, depth + 1);
    }
  }
  return undefined;
}

/** The `type` an expression gives an input. */
function typeOf(node: ts.Expression, file: ts.SourceFile): Read {
  const value = stringOf(node);
  return value === undefined
    ? { problem: `has a type this check cannot read: {${node.getText(file)}}` }
    : { value: value.toLowerCase() };
}

/**
 * The `accept` an expression gives the iOS app. Accepted forms: a string, a
 * name in {@link NAMED_ACCEPT}, or {@link SHELL_CALL} exactly: a call with any
 * other argument is not known to be given `'ios'` in the iOS app.
 */
function acceptOf(node: ts.Expression, file: ts.SourceFile): Read {
  const at = unwrap(node);
  const value = stringOf(at);
  if (value !== undefined) return { value };
  if (at.getText(file).replace(/\s+/g, '') === SHELL_CALL) return { value: fileOnlyAccept('ios') };
  if (ts.isIdentifier(at) && Object.hasOwn(NAMED_ACCEPT, at.text)) {
    return { value: NAMED_ACCEPT[at.text] };
  }
  return { problem: `has an accept this check cannot read: {${at.getText(file)}}` };
}

const READERS = { type: typeOf, accept: acceptOf } as const;

/** What a JSX attribute gives, read by `reader`; a bare `accept` cannot be read. */
function attributeValue(
  attribute: ts.JsxAttribute,
  reader: (node: ts.Expression, file: ts.SourceFile) => Read,
  file: ts.SourceFile,
): Read {
  const init = attribute.initializer;
  if (init !== undefined && ts.isStringLiteral(init)) return reader(init, file);
  if (init !== undefined && ts.isJsxExpression(init) && init.expression !== undefined) {
    return reader(init.expression, file);
  }
  return { problem: `has a ${attribute.name.getText(file)} this check cannot read` };
}

/**
 * What a spread's objects set `key` to: `'absent'` if none names it, the value
 * if every one gives the same readable value, and a problem otherwise.
 */
function spreadValue(
  objects: readonly ts.ObjectLiteralExpression[],
  key: keyof typeof READERS,
  file: ts.SourceFile,
): Read | 'absent' {
  const unreadable = { problem: `spreads a ${key} this check cannot read` };
  const found: Read[] = [];
  let absentSomewhere = false;
  for (const object of objects) {
    let here: Read | undefined;
    for (const property of object.properties) {
      if (ts.isSpreadAssignment(property)) {
        const inner = objectsOf(property.expression, file);
        const value = inner === undefined ? unreadable : spreadValue(inner, key, file);
        if (value !== 'absent') here = value;
        continue;
      }
      const name = property.name;
      if (name === undefined || ts.isComputedPropertyName(name)) return unreadable;
      if (!(ts.isIdentifier(name) || ts.isStringLiteral(name)) || name.text !== key) continue;
      here = ts.isPropertyAssignment(property)
        ? READERS[key](property.initializer, file)
        : unreadable;
    }
    if (here === undefined) absentSomewhere = true;
    else found.push(here);
  }
  if (found.length === 0) return 'absent';
  const [first] = found;
  return !absentSomewhere &&
    first !== undefined &&
    'value' in first &&
    found.every((read) => 'value' in read && read.value === first.value)
    ? first
    : unreadable;
}

/** The name a callee calls: `createElement` for `React.createElement`. */
function calleeName(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return undefined;
}

/**
 * Every file input in one source's syntax tree that would offer the camera in
 * the iOS app, or that the scan cannot read. Comments and strings are the
 * parser's to skip, so prose naming an input is not read as one, and an
 * `accept="image/*"` is never mistaken for the start of a comment.
 */
function scan(text: string, where: string): { inputs: number; faults: string[] } {
  // No JSDoc: the scan reads none, and parsing it was a fifth of the walk's time under
  // coverage (#1688's class: the nightly `coverage-4` part, 2026-12-09 to 2026-12-13).
  const file = ts.createSourceFile(
    where,
    text,
    { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone },
    true,
    ts.ScriptKind.TSX,
  );
  let inputs = 0;
  const found: string[] = [];

  const element = (node: ts.JsxOpeningElement | ts.JsxSelfClosingElement): void => {
    if (node.tagName.getText(file) !== 'input') return;
    const read: { type?: Read; accept?: Read } = {};
    let id = '<input>';
    // A later attribute wins in JSX, so they are read in order.
    for (const attribute of node.attributes.properties) {
      if (ts.isJsxSpreadAttribute(attribute)) {
        const objects = objectsOf(attribute.expression, file);
        const problem = `spreads {${attribute.expression.getText(file)}}, which this check cannot read`;
        for (const key of ['type', 'accept'] as const) {
          const value = objects === undefined ? { problem } : spreadValue(objects, key, file);
          if (value !== 'absent') read[key] = value;
        }
        continue;
      }
      const name = attribute.name.getText(file);
      if (name === 'type' || name === 'accept') {
        read[name] = attributeValue(attribute, READERS[name], file);
      } else if (name === 'id' && attribute.initializer !== undefined) {
        const value = attribute.initializer;
        if (ts.isStringLiteral(value)) id = value.text;
        else if (ts.isJsxExpression(value) && value.expression !== undefined) {
          id = value.expression.getText(file);
        }
      }
    }
    const label = `${where} ${id}`;
    if (read.type === undefined) return;
    if ('problem' in read.type) {
      found.push(`${label} ${read.type.problem}`);
      return;
    }
    if (read.type.value !== 'file') return;
    inputs += 1;
    if (read.accept === undefined) found.push(`${label} has no accept attribute`);
    else if ('problem' in read.accept) found.push(`${label} ${read.accept.problem}`);
    else if (iosOffersCameraOrPhotos(read.accept.value)) {
      found.push(`${label}: accept ${JSON.stringify(read.accept.value)} offers the camera on iOS`);
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) element(node);
    // An input made outside JSX syntax would escape the reading above.
    if (ts.isCallExpression(node)) {
      const callee = calleeName(node.expression);
      const [first, second] = node.arguments;
      if (
        callee !== undefined &&
        ELEMENT_FACTORIES.has(callee) &&
        first !== undefined &&
        stringOf(first)?.toLowerCase() === 'input'
      ) {
        found.push(`${where}: makes an input with ${callee}(), which this check cannot read`);
      }
      // HTML attribute names are case-insensitive: `setAttribute('TYPE', …)` too.
      if (
        callee === 'setAttribute' &&
        first !== undefined &&
        second !== undefined &&
        stringOf(first)?.toLowerCase() === 'type' &&
        stringOf(second)?.toLowerCase() === 'file'
      ) {
        found.push(`${where}: makes a file input outside JSX, which this check cannot read`);
      }
      // `Object.assign(element, { type: 'file' })`.
      if (
        callee === 'assign' &&
        node.arguments.slice(1).some((source) => {
          const at = unwrap(source);
          return (
            ts.isObjectLiteralExpression(at) &&
            at.properties.some(
              (property) =>
                ts.isPropertyAssignment(property) &&
                property.name.getText(file).replace(/^['"`]|['"`]$/g, '') === 'type' &&
                stringOf(property.initializer)?.toLowerCase() === 'file',
            )
          );
        })
      ) {
        found.push(`${where}: makes a file input outside JSX, which this check cannot read`);
      }
    }
    // `element.type = 'file'` and `element['type'] = 'file'`.
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ((ts.isPropertyAccessExpression(node.left) && node.left.name.text === 'type') ||
        (ts.isElementAccessExpression(node.left) &&
          stringOf(node.left.argumentExpression) === 'type')) &&
      stringOf(node.right)?.toLowerCase() === 'file'
    ) {
      found.push(`${where}: makes a file input outside JSX, which this check cannot read`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { inputs, faults: found };
}

/** Every file input under `files` that would offer the camera in the iOS app. */
function faults(files: readonly string[]): { inputs: number; faults: string[] } {
  let inputs = 0;
  const found: string[] = [];
  for (const path of files) {
    const result = scan(readFileSync(path, 'utf8'), relative(SRC, path));
    inputs += result.inputs;
    found.push(...result.faults);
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
    ['.svg,application/json', true],
    ['.avif,application/json', true],
    ['.json,application/json', false],
    ['.txt,.md,.markdown,text/plain,text/markdown', false],
    ['application/octet-stream', false],
  ])('%j → %s', (accept, offers) => {
    expect(iosOffersCameraOrPhotos(accept)).toBe(offers);
  });
});

describe('the scan, on fixtures', () => {
  const later = '\n/** A later comment, as nearly every file has. */\nexport const later = 1;\n';
  const of = (jsx: string, before = ''): { inputs: number; faults: string[] } =>
    scan(`${before}\nexport const View = () => ${jsx};${later}`, 'fixture.tsx');

  it.each(
    ['image/*', 'video/*', 'audio/*', '*/*'].flatMap((accept) => [
      [`<input type="file" accept="${accept}" />`, accept],
      [`<input accept="${accept}" type="file" />`, accept],
    ]),
  )('refuses %s with a JSDoc after it', (jsx, accept) => {
    expect(of(jsx)).toEqual({
      inputs: 1,
      faults: [`fixture.tsx <input>: accept ${JSON.stringify(accept)} offers the camera on iOS`],
    });
  });

  it.each([
    ['<input type={"file"} />', 'fixture.tsx <input> has no accept attribute'],
    [
      `<input type={'file'} accept="image/*" />`,
      'fixture.tsx <input>: accept "image/*" offers the camera on iOS',
    ],
    [`<input {...{ type: 'file' }} />`, 'fixture.tsx <input> has no accept attribute'],
    [`<input type="text" {...{ type: 'file' }} />`, 'fixture.tsx <input> has no accept attribute'],
    ['<input {...props} />', 'fixture.tsx <input> spreads {props}, which this check cannot read'],
    [
      `<input type="file" accept={fileOnlyAccept('android')} />`,
      `fixture.tsx <input> has an accept this check cannot read: {fileOnlyAccept('android')}`,
    ],
    [
      '<input type="file" accept={fileOnlyAccept(undefined)} />',
      'fixture.tsx <input> has an accept this check cannot read: {fileOnlyAccept(undefined)}',
    ],
    [
      '<input type="file" accept={SOMETHING} />',
      'fixture.tsx <input> has an accept this check cannot read: {SOMETHING}',
    ],
    ['<input type="file" />', 'fixture.tsx <input> has no accept attribute'],
    ['<input id="pick" type="file" />', 'fixture.tsx pick has no accept attribute'],
  ])('refuses %s', (jsx, fault) => {
    expect(of(jsx).faults).toEqual([fault]);
  });

  it('reads a spread through a same-file const or arrow', () => {
    expect(of('<input {...PICK} />', `const PICK = { type: 'file' } as const;`).faults).toEqual([
      'fixture.tsx <input> has no accept attribute',
    ]);
    expect(
      of(
        '<input type="text" {...pick(1)} />',
        `const pick = (n: number) => (n > 0 ? { type: 'file' } : {});`,
      ).faults,
    ).toEqual(['fixture.tsx <input> spreads a type this check cannot read']);
  });

  it.each([
    [`createElement('input', { type: 'file' })`, 'createElement'],
    [`React.createElement('input', { type: 'file' })`, 'createElement'],
    [`jsx('input', { type: 'file' })`, 'jsx'],
  ])('refuses %s', (call, callee) => {
    expect(of(call).faults).toEqual([
      `fixture.tsx: makes an input with ${callee}(), which this check cannot read`,
    ]);
  });

  it.each([
    `element.type = 'file'`,
    `element.setAttribute('type', 'file')`,
    `element['type'] = 'file'`,
    `element.setAttribute('TYPE', 'file')`,
    `element.setAttribute('Type', 'File')`,
    `Object.assign(element, { type: 'file' })`,
    `Object.assign(element, { 'type': 'file' })`,
  ])('refuses %s', (code) => {
    expect(of(`{ ${code}; }`).faults).toEqual([
      'fixture.tsx: makes a file input outside JSX, which this check cannot read',
    ]);
  });

  it.each([
    ['<input type="file" accept={fileOnlyAccept(shellKind(platformCapacitor()))} />', '', 1],
    ['<input accept={DOCUMENT_ACCEPT} type="file" />', '', 1],
    ['<input type="file" accept=".json,application/json" />', '', 1],
    [
      '<input {...PICKER} type="file" accept="application/octet-stream" />',
      `const PICKER = { webkitdirectory: '' };`,
      1,
    ],
    ['<input {...props} type="text" accept="image/*" />', '', 0],
    [
      `<input type="number" {...marked('x')} />`,
      `const marked = (f: string) => (f === 'x' ? { 'aria-invalid': true } : {});`,
      0,
    ],
  ])('passes %s', (jsx, before, inputs) => {
    expect(of(jsx, before)).toEqual({ inputs, faults: [] });
  });

  it('reads no input in a comment or a string', () => {
    const text =
      '// <input type="file" />\n/* <input type="file" accept="image/*" /> */\n' +
      `export const s = '<input type="file" />';\n`;
    expect(scan(text, 'fixture.tsx')).toEqual({ inputs: 0, faults: [] });
  });
});

/**
 * The whole tree in parts of about {@link PART_BYTES} of source each, in path order: one case
 * a part, so no one case holds the whole walk. As one case the walk took 7 to 9 s under the
 * nightly coverage run on every runner it met (EPYC 7763, 9V74, 9V45, Xeon 6975P-C), past
 * Vitest's 5 s, and its two cases each walked it (#1688's ruling: a cheaper case, never a longer
 * timeout). A part is named by its first and last file.
 */
const PART_BYTES = 1_000_000;

function parts(files: readonly string[]): string[][] {
  const out: string[][] = [];
  let part: string[] = [];
  let bytes = 0;
  for (const path of files) {
    const size = statSync(path).size;
    if (part.length > 0 && bytes + size > PART_BYTES) {
      out.push(part);
      part = [];
      bytes = 0;
    }
    part.push(path);
    bytes += size;
  }
  if (part.length > 0) out.push(part);
  return out;
}

/** The inputs known on 2026-12-08: Files' two, the route, the workout and the document. */
const KNOWN_INPUTS = [
  'transfer/TransferView.tsx',
  'views/RoutesView.tsx',
  'views/WorkoutsView.tsx',
  'rider-text/DocumentsPanel.tsx',
];

describe('every file input in this client, in the iOS app', () => {
  const files = sources(SRC);
  const split = parts(files);

  it('scans the inputs it is meant to', () => {
    // A scan that read nothing would pass every part below. Five on 2026-12-08.
    expect(faults(KNOWN_INPUTS.map((path) => join(SRC, path))).inputs).toBeGreaterThanOrEqual(5);
  });

  it('walks every source once, in some part', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(split.flat()).toEqual(files);
  });

  it.each(
    split.map((part) => [relative(SRC, part[0]!), relative(SRC, part.at(-1)!), part] as const),
  )(
    'opens the Files picker alone: no Photo Library, no Take Photo or Video — %s to %s',
    (_first, _last, part) => {
      expect(faults(part).faults).toEqual([]);
    },
  );
});
