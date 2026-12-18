// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The four Tailwind packages move together — #4383, `docs/agents/project-state.md`.
 *
 * `tailwindcss` is never imported by the source: the build compiles through
 * `@tailwindcss/vite` and the a11y gate through `@tailwindcss/node`, and each
 * depends on `tailwindcss` at exactly its own version. A bump of `tailwindcss`
 * alone installs a compiler nothing runs, so the manifest names a version that
 * does not ship. This holds the manifest and the lockfile to one version.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const NAMES = ['tailwindcss', '@tailwindcss/vite', '@tailwindcss/node', '@tailwindcss/oxide'];
const root = resolve(import.meta.dirname, '../../../..');

const manifest = JSON.parse(readFileSync(resolve(root, 'apps/web/package.json'), 'utf8')) as {
  devDependencies: Record<string, string>;
};
const lock = readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8');

/** Every version the lockfile resolves for one package name. */
function lockedVersions(name: string): string[] {
  const escaped = name.replace(/[/@]/g, (c) => `\\${c}`);
  const found = new Set<string>();
  for (const m of lock.matchAll(new RegExp(`^ {2}'?${escaped}@(\\d[^':(]*)'?:`, 'gm'))) {
    found.add(m[1] as string);
  }
  return [...found];
}

describe('the Tailwind packages are pinned together', () => {
  it('names one exact version for all four in apps/web', () => {
    const versions = NAMES.map((n) => manifest.devDependencies[n]);
    expect(new Set(versions).size).toBe(1);
    expect(versions[0]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it.each(NAMES)('locks %s at exactly the manifest version and nowhere else', (name) => {
    expect(lockedVersions(name)).toEqual([manifest.devDependencies[name]]);
  });
});
