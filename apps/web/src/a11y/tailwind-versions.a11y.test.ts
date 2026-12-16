// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * ADR 0042 D-1: `@tailwindcss/node` and `@tailwindcss/oxide` sit beside `tailwindcss` and
 * `@tailwindcss/vite` at the same version, because `tailwind-shipped-testing.ts` compiles the
 * utilities with them and a build compiles them with the other two. Two versions would let the
 * gate check a compiler the product does not ship.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const PACKAGE_JSON = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');
const TAILWIND_PACKAGES = [
  'tailwindcss',
  '@tailwindcss/vite',
  '@tailwindcss/node',
  '@tailwindcss/oxide',
] as const;

describe('the Tailwind packages the gate and the build use', () => {
  it('are one version', () => {
    const manifest = JSON.parse(readFileSync(PACKAGE_JSON, 'utf8')) as {
      devDependencies: Record<string, string>;
    };
    const versions = Object.fromEntries(
      TAILWIND_PACKAGES.map((name) => [name, manifest.devDependencies[name]]),
    );
    expect(new Set(Object.values(versions)).size, JSON.stringify(versions)).toBe(1);
  });
});
