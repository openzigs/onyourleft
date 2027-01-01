// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * *Erase everything* finds and removes every key this directory keeps (#5097).
 * The keys are read out of the sources, so the next one cannot be forgotten.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { stripComments } from '../units/no-inline-units';
import { instanceEraser, INSTANCE_SESSION_STORAGE_KEY } from './instance-port';
import { HYBRID_STATE_STORAGE_KEY } from './hybrid-sealing';
import { markReviewed, reviewStorageKey } from './recovery-review';
import { signInEraser } from '../sign-in-ports';
import { INSTANCE_ACCOUNT_STORAGE_KEY } from './sign-in';

const here = fileURLToPath(new URL('.', import.meta.url));

/** What a built key ends in here: an address and a device's key, as the review's does. */
const REST = 'https://instance.example.AAAA';

/**
 * The keys that a source keeps something under: each written out, and each
 * that is only begun there, completed. ⚠️ Begun is one that goes on in a
 * template, or that ends in a dot: no storage key does (#5219).
 */
const keysIn = (source: string): readonly string[] =>
  [...stripComments(source).matchAll(/['"`](oyl\.[\w.-]+)(['"`]|\$\{)/g)].map(
    ([, key = '', end]) => (end === '${' || key.endsWith('.') ? `${key}${REST}` : key),
  );

const storedKeys = [
  ...new Set(
    readdirSync(here, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .flatMap((file) => keysIn(readFileSync(`${here}/${file}`, 'utf8'))),
  ),
];

/** A browser's storage over a map: what is there is found by its place too. */
function storageOver(kept: Map<string, string>): Storage {
  return {
    get length() {
      return kept.size;
    },
    key: (index) => [...kept.keys()][index] ?? null,
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => void kept.set(name, value),
    removeItem: (name) => void kept.delete(name),
    clear: () => {
      kept.clear();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('instanceEraser', () => {
  it('reads the keys it is held to out of the sources', () => {
    expect(storedKeys).toEqual(
      expect.arrayContaining([
        INSTANCE_SESSION_STORAGE_KEY,
        INSTANCE_ACCOUNT_STORAGE_KEY,
        HYBRID_STATE_STORAGE_KEY,
        reviewStorageKey('https://instance.example', 'AAAA'),
      ]),
    );
  });

  it('reads a key that a source only begins, however it goes on — #5219', () => {
    expect(
      keysIn("const a = `oyl.one.v1.${origin}`; const b = 'oyl.two.v1.' + origin; f('oyl.three');"),
    ).toEqual([`oyl.one.v1.${REST}`, `oyl.two.v1.${REST}`, 'oyl.three']);
  });

  it.each(storedKeys)('finds %s when it is all there is, and removes it', (key) => {
    const kept = new Map([[key, '{}']]);
    const eraser = instanceEraser(storageOver(kept));
    expect(eraser.held()).toBe(true);
    eraser.forget();
    expect([...kept.keys()]).toEqual([]);
    expect(eraser.held()).toBe(false);
  });

  it('removes every review on the device, and no other key — #5219', () => {
    const others = [
      'oyl.instance.review.v2.x',
      'oyl.instance.reviewer',
      'another.oyl.instance.review.v1.x',
    ];
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', storageOver(kept));
    // Each beside the last, so that one removed moves the next into its place.
    for (const origin of ['https://one.example', 'https://two.example'])
      for (const device of ['AAAA', 'BBBB']) markReviewed(localStorage, origin, device, 1);
    for (const other of others) kept.set(other, 'kept');
    // What the app gives the erase, over the browser's own storage.
    const eraser = signInEraser();
    expect(eraser.held()).toBe(true);
    eraser.forget();
    expect([...kept.keys()]).toEqual(others);
    expect(eraser.held()).toBe(false);
  });

  it('takes no storage that cannot list its keys: the typecheck refuses one', () => {
    const getItem = () => null;
    const removeItem = () => undefined;
    const key = () => null;
    // ⚠️ The assertion is `pnpm run typecheck`, which goes red on an unused
    // directive. Such a storage would read as holding no review.
    // @ts-expect-error — no `length`.
    instanceEraser({ getItem, removeItem, key });
    // @ts-expect-error — no `key`.
    instanceEraser({ getItem, removeItem, length: 0 });
  });
});

describe('main.tsx — no export to call, so its code is read', () => {
  it('gives the erase the eraser over the real storage', () => {
    const main = stripComments(readFileSync(`${here}/../main.tsx`, 'utf8'));
    const port = main.slice(main.indexOf('function buildTransferPort('));
    expect(port.slice(0, port.indexOf('\n}\n'))).toMatch(/\n {4}instance: signInEraser\(\),\n/);
  });
});
