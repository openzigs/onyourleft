// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4735: what `packages/store` pins of `@noble/*`, held against what the
 * device's X-Wing needs (ADR 0109 D-2 condition 1, as amended on 2026-12-23).
 *
 * The pins are derived before they are listed: the one module
 * `packages/store/src/hpke-xwing.ts` imports names a package, and that
 * package's own manifest names what it depends on. `@noble/post-quantum`
 * 0.8.0 stopped depending on `@noble/ciphers`, and nothing said so: the pin
 * stayed, installed and in the third-party notices, with nothing loading it
 * (#4651). A bump that drops or adds a dependency now fails here.
 *
 * It is here and not beside the port file because `packages/store` compiles
 * with `types: []`, so a test there cannot read a file.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const read = (path: string): string =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

interface Manifest {
  readonly dependencies?: Readonly<Record<string, string>>;
}

const manifest = (path: string): Manifest => JSON.parse(read(path)) as Manifest;

const STORE = 'packages/store';
const PORT_FILE = read(`${STORE}/src/hpke-xwing.ts`);

/** The store's `@noble/*` pins, name to version. */
const PINS = Object.fromEntries(
  Object.entries(manifest(`${STORE}/package.json`).dependencies ?? {}).filter(([name]) =>
    name.startsWith('@noble/'),
  ),
);

/** A `@noble/*` package's own `@noble/*` dependencies, read from the installed copy. */
function nobleDependenciesOf(name: string): Record<string, string> {
  const { dependencies = {} } = manifest(`${STORE}/node_modules/${name}/package.json`);
  return Object.fromEntries(
    Object.entries(dependencies).filter(([dependency]) => dependency.startsWith('@noble/')),
  );
}

/**
 * The port file's code, comments removed: its header quotes specifiers in
 * backticks, which are prose and not imports.
 */
const CODE = PORT_FILE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

/**
 * Every `@noble/*` import in the port file's code, one entry per occurrence:
 * `from '…'`, a bare `import '…'`, `import('…')` and the type `import('…')`,
 * in single quotes, double quotes or a template literal.
 */
const IMPORTS = [
  ...CODE.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(['"`])(@noble\/[^'"`]+)\1/g),
].flatMap(([, , specifier]) => (specifier === undefined ? [] : [specifier]));

/** The specifiers among them, each once. */
const IMPORTED = [...new Set(IMPORTS)];

/**
 * The names read off the imported module, one per import that has one of the
 * two shapes the port file uses: `(typeof import('…'))['name']` and
 * `import('…').then((module) => module.name)`. An import of any other shape
 * (a static one, a destructuring, the module kept whole) has no entry here,
 * so the test below counts them against {@link IMPORTS}.
 */
const NAMES_READ = [
  ...CODE.matchAll(
    /\bimport\s*\(\s*(['"`])@noble\/[^'"`]+\1\s*\)\s*(?:\)\s*\[\s*'(\w+)'\s*\]|\.then\(\s*\((\w+)\)\s*=>\s*\3\.(\w+)\s*,?\s*\))/g,
  ),
].flatMap(([, , indexed, , member]) => {
  const name = indexed ?? member;
  return name === undefined ? [] : [name];
});

/** `@noble/post-quantum/hybrid.js` → `@noble/post-quantum`. */
const packageOf = (specifier: string): string => specifier.split('/').slice(0, 2).join('/');

/** The port file's header comment as one line of prose. */
const HEADER = PORT_FILE.slice(0, PORT_FILE.indexOf('*/'))
  .replace(/^\s*\/?\*+ ?/gm, '')
  .replace(/\s+/g, ' ');

describe('the device’s X-Wing library, as pinned — #4735, ADR 0109 D-2 condition 1', () => {
  it('imports one module of it, so a second is a deliberate change with its own reading', () => {
    expect(IMPORTED).toEqual(['@noble/post-quantum/hybrid.js']);
  });

  it('reads one name off that module, so another export of it is a deliberate change too', () => {
    // The module also exports presets X-Wing does not use, over SHA-256 and
    // the NIST curves: reading one changes no specifier. What this cannot see
    // is a name reached some other way once the value is in hand.
    expect(NAMES_READ).toHaveLength(IMPORTS.length);
    expect([...new Set(NAMES_READ)]).toEqual(['ml_kem768_x25519']);
  });

  it('pins the imported package and what it depends on, and nothing else', () => {
    const needed = new Map<string, string>();
    const visit = (name: string): void => {
      for (const [dependency, version] of Object.entries(nobleDependenciesOf(name))) {
        // The library pins its own dependencies exactly, so one version each.
        expect(needed.get(dependency) ?? version, `${name} → ${dependency}`).toBe(version);
        if (!needed.has(dependency)) {
          needed.set(dependency, version);
          visit(dependency);
        }
      }
    };
    for (const name of IMPORTED.map(packageOf)) {
      const version = PINS[name];
      if (version === undefined) throw new Error(`${name} is imported and not pinned`);
      needed.set(name, version);
      visit(name);
    }

    expect(PINS).toEqual(Object.fromEntries(needed));
    // The three ADR 0109's amendment names. A fourth is that ADR's to admit,
    // in a dated entry, before it is this list's.
    expect(Object.keys(PINS).sort()).toEqual([
      '@noble/curves',
      '@noble/hashes',
      '@noble/post-quantum',
    ]);
  });

  it('pins each exactly: no range, no tag', () => {
    for (const [name, version] of Object.entries(PINS)) {
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('states the chunk’s size once in the port file, for the version that is pinned', () => {
    const sizes = [...HEADER.matchAll(/[\d.]+ KB/g)];
    expect(sizes).toHaveLength(1);
    // A bump leaves this red until the chunk is measured again and the line says so.
    expect(HEADER).toContain(
      `${sizes[0]?.[0]} gzipped with \`@noble/post-quantum\` ${PINS['@noble/post-quantum']} `,
    );
  });

  it('is told, in the port file, to read and test a module before importing it', () => {
    expect(HEADER).toContain(
      'A module of these packages that is not loaded today must be read and tested before anything imports it.',
    );
  });
});

describe('.github/dependabot.yml — #4735', () => {
  it('groups @noble/* in the npm ecosystem, so the three are proposed together', () => {
    const dependabot = read('.github/dependabot.yml')
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');
    // The npm entry, to the next ecosystem's entry or the end of the file.
    const entries = dependabot.split(/^(?= *- package-ecosystem:)/m);
    const npm = entries.find((entry) => /^ *- package-ecosystem:\s*(['"]?)npm\1\s*\n/.test(entry));
    if (npm === undefined) throw new Error('no npm entry found in .github/dependabot.yml');

    expect(npm).toMatch(
      /\n {4}groups:\n(?:.*\n)*? {6}noble:\n {8}patterns:\n {10}- (['"]?)@noble\/\*\1\n/,
    );
    // An `ignore` entry for the same names would silence the group.
    expect(npm).not.toMatch(/dependency-name:\s*['"]?@noble\//);
  });
});
