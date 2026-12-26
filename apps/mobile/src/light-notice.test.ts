// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A release has the stored light's notice and the files it offers, or neither
 * — #4846, ADR 0118. `tools/light-notice.sh` is executed against made-up trees,
 * and both release workflows are read for where they run it: neither is a
 * required check, so nothing else looks at them between releases.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = 'apps/mobile/tools/light-notice.sh';
const NOTICE = 'apps/web/public/licences/light-ODbL.txt';

/** Runs the check in a tree of these files and no other. */
function checked(
  files: readonly string[],
  ...options: readonly string[]
): { readonly status: number; readonly log: string } {
  const tree = mkdtempSync(join(tmpdir(), 'oyl-light-notice-'));
  try {
    for (const file of files) {
      mkdirSync(dirname(join(tree, file)), { recursive: true });
      writeFileSync(join(tree, file), 'x');
    }
    const run = spawnSync('bash', [join(ROOT, SCRIPT), ...options], {
      cwd: tree,
      encoding: 'utf8',
    });
    return { status: run.status ?? -1, log: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
}

describe('a release with the stored light’s notice in it — #4846', () => {
  it('is refused with no light file, though a notice is in the folder it names', () => {
    for (const files of [[NOTICE], [NOTICE, 'apps/web/public/light/some-loop/LICENCE.txt']]) {
      const { status, log } = checked(files);
      expect(status, log).toBe(1);
      expect(log).toContain('::error::');
    }
  });

  it('is only warned of for a TestFlight build off a tag, and said nothing of with its files', () => {
    const without = checked([NOTICE], '--warn');
    expect(without.status, without.log).toBe(0);
    expect(without.log).toContain('::warning::');
    expect(without.log).not.toContain('::error::');
    const light = 'apps/web/public/light/some-loop/0_0.0123456789ab.light';
    expect(checked([NOTICE, light], '--warn').log).not.toContain('::');
  });

  it('goes out with a light file, and with neither', () => {
    const light = 'apps/web/public/light/some-loop/0_0.0123456789ab.light';
    for (const files of [[NOTICE, light], []]) {
      const { status, log } = checked(files);
      expect(status, log).toBe(0);
    }
  });

  it('is about the notice the app has', () => {
    expect(readFileSync(join(ROOT, NOTICE), 'utf8')).toContain('/tree/main/apps/web/public/light');
  });

  it.each([
    ['release.yml', "startsWith(github.ref, 'refs/tags/')", ''],
    [
      'ios-release.yml',
      "startsWith(github.ref, 'refs/tags/') || inputs.channel == 'app-store'",
      '',
    ],
    [
      'ios-release.yml',
      "!startsWith(github.ref, 'refs/tags/') && inputs.channel == 'testflight'",
      ' --warn',
    ],
  ])('is checked by %s before anything is installed or built, where %s', (name, when, option) => {
    const workflow = readFileSync(join(ROOT, '.github', 'workflows', name), 'utf8');
    const step = `        if: \${{ ${when} }}\n` + `        run: bash ${SCRIPT}${option}\n`;
    const at = workflow.indexOf(step);
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(workflow.indexOf('pnpm install --frozen-lockfile'));
  });
});
