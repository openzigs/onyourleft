// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The loader and the size rule count the same files — #4335 (PR #4352's
 * review). `presets.ts` reads the presets through `import.meta.glob`, and rule
 * `PRESET001` in `scripts/check-repo-rules.sh` restates its directory and
 * extension to hold them to ADR 0112 D-2.3's ceiling. Were the glob to move to
 * another directory or another pattern, the rule would count fewer files, or
 * none, and stay green; this reads both and holds them to each other.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

const LOADER = read('./presets.ts');
const RULES = read('../../../../../scripts/check-repo-rules.sh');

describe('PRESET001 and the presets loader (#4335)', () => {
  it('count the same files: `.json` directly in the same directory', () => {
    const globs = [...LOADER.matchAll(/import\.meta\.glob\(\s*'([^']+)'/g)].map(
      (match) => match[1],
    );
    expect(globs).toStrictEqual(['./data/*.json']);

    const directory = /^PRESET_DIR="([^"]+)"$/m.exec(RULES)?.[1];
    expect(directory).toBe('apps/web/src/game/presets/data');
    const find = RULES.split('\n').find((line) => line.includes('find "${ROOT}/${PRESET_DIR}/"'));
    expect(find).toContain('-maxdepth 1');
    expect(find).toContain("-name '*.json'");
  });
});
