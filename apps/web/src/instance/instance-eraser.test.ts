// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * *Erase everything* finds and removes every key this directory keeps (#5097).
 * The keys are read out of the sources, so the next one cannot be forgotten.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { stripComments } from '../units/no-inline-units';
import { instanceEraser, INSTANCE_SESSION_STORAGE_KEY } from './instance-port';
import { HYBRID_STATE_STORAGE_KEY } from './hybrid-sealing';
import { INSTANCE_ACCOUNT_STORAGE_KEY } from './sign-in';

const here = fileURLToPath(new URL('.', import.meta.url));

const storedKeys = [
  ...new Set(
    readdirSync(here, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .flatMap((file) =>
        [
          ...stripComments(readFileSync(`${here}/${file}`, 'utf8')).matchAll(
            /['"`](oyl\.[\w.-]+)['"`]/g,
          ),
        ].map((match) => match[1] ?? ''),
      ),
  ),
];

describe('instanceEraser', () => {
  it('reads the keys it is held to out of the sources', () => {
    expect(storedKeys).toEqual(
      expect.arrayContaining([
        INSTANCE_SESSION_STORAGE_KEY,
        INSTANCE_ACCOUNT_STORAGE_KEY,
        HYBRID_STATE_STORAGE_KEY,
      ]),
    );
  });

  it.each(storedKeys)('finds %s when it is all there is, and removes it', (key) => {
    const kept = new Map([[key, '{}']]);
    const eraser = instanceEraser({
      getItem: (name) => kept.get(name) ?? null,
      removeItem: (name) => void kept.delete(name),
    });
    expect(eraser.held()).toBe(true);
    eraser.forget();
    expect([...kept.keys()]).toEqual([]);
    expect(eraser.held()).toBe(false);
  });
});

describe('main.tsx — no export to call, so its code is read', () => {
  it('gives the erase the eraser over the real storage', () => {
    const main = stripComments(readFileSync(`${here}/../main.tsx`, 'utf8'));
    const port = main.slice(main.indexOf('function buildTransferPort('));
    expect(port.slice(0, port.indexOf('\n}\n'))).toMatch(/\n {4}instance: signInEraser\(\),\n/);
  });
});
