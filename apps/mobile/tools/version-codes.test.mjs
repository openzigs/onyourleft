// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The `versionCode` check (#5101), against throwaway repositories with real tags,
 * and what this repository declares.
 */

import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  VERSION_CODES,
  check,
  declaredVersion,
  taggedVersions,
  versionCodeFaults,
} from './version-codes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GRADLE = join('apps', 'mobile', 'android', 'app', 'build.gradle');

const gradleFile = (name, code) =>
  `android {\n    defaultConfig {\n        versionCode ${code}\n        versionName "${name}"\n    }\n}\n`;

let remote;

beforeEach(() => {
  remote = mkdtempSync(join(tmpdir(), 'oyl-version-remote-'));
  git('init', '--quiet');
});

afterEach(() => {
  rmSync(remote, { recursive: true, force: true });
});

function git(...args) {
  const run = spawnSync(
    'git',
    ['-c', 'user.name=T', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args],
    { cwd: remote, encoding: 'utf8' },
  );
  expect(run.status, run.stderr).toBe(0);
}

/** A commit whose app has this version, tagged. */
function release(tag, gradle) {
  mkdirSync(dirname(join(remote, GRADLE)), { recursive: true });
  writeFileSync(join(remote, GRADLE), gradle);
  git('add', '.');
  git('commit', '--quiet', '--allow-empty', '-m', tag);
  git('tag', tag);
}

/** The tags the committed list says were released, with the codes it gives them. */
function releasesOfTheList() {
  const [current] = VERSION_CODES.slice(-1);
  for (const { name, code, reserved } of VERSION_CODES) {
    if (!reserved && name !== current.name) release(`v${name}`, gradleFile(name, code));
  }
}

describe('this repository', () => {
  it('declares the last version of the list, with its code', () => {
    const [last] = VERSION_CODES.slice(-1);
    expect(
      declaredVersion(readFileSync(join(ROOT, GRADLE), 'utf8')),
      'build.gradle is not the last row of VERSION_CODES: a new version, or a new Play upload, needs its own row with the next versionCode',
    ).toEqual({ name: last.name, code: last.code });
    expect(last.reserved, 'a code kept for a version that is not sent out').toBeUndefined();
  });

  it('never gives two rows one versionCode, or a lower one', () => {
    const codes = VERSION_CODES.map((row) => row.code);
    expect(codes).toEqual([...new Set(codes)].sort((a, b) => a - b));
  });

  it('keeps versionCode 3 for 0.10.1', () => {
    expect(VERSION_CODES).toContainEqual({ name: '0.10.1', code: 3, reserved: true });
  });

  it('runs the check on every pull request and in the merge queue', () => {
    const workflow = readFileSync(join(ROOT, '.github', 'workflows', 'rules.yml'), 'utf8');
    expect(workflow).toMatch(
      /^ {10}'version codes' 'node apps\/mobile\/tools\/version-codes\.mjs'$/m,
    );
  });
});

describe('the check, against a remote', () => {
  it('passes a new code', () => {
    releasesOfTheList();
    const [last] = VERSION_CODES.slice(-1);
    const run = check(gradleFile(last.name, last.code), remote);
    expect(run.lines.join('\n')).toContain('Tags read: v0.10.0 (2), v0.9.0 (1)');
    expect(run.status).toBe(0);
  });

  it('passes the version a tag names, after its tag is made', () => {
    releasesOfTheList();
    release('v0.11.0', gradleFile('0.11.0', 4));
    expect(check(gradleFile('0.11.0', 4), remote).status).toBe(0);
  });

  it('refuses a code a tag used, even one the list does not have', () => {
    releasesOfTheList();
    release('v0.11.0', gradleFile('0.11.0', 4));
    // A release branch's tag, whose code nobody brought back.
    release('v0.11.1', gradleFile('0.11.1', 5));
    const run = check(gradleFile('0.12.0', 5), remote);
    expect(run.status).toBe(1);
    expect(run.lines).toEqual([
      'versionCode 5 was used by the tag v0.11.1, and build.gradle gives it to 0.12.0.',
    ]);
  });

  it('refuses the code kept for 0.10.1, and lets 0.10.1 itself have it', () => {
    releasesOfTheList();
    release('v0.11.0', gradleFile('0.11.0', 4));
    expect(check(gradleFile('0.12.0', 3), remote).lines).toEqual([
      'versionCode 3 is kept for 0.10.1, and build.gradle gives it to 0.12.0.',
    ]);
    expect(check(gradleFile('0.10.1', 3), remote).status).toBe(0);
  });

  it('reads no tag but the app’s own', () => {
    releasesOfTheList();
    release('hosted-v0.10.1', gradleFile('9.9.9', 4));
    release('vps-1', 'not a build file');
    expect(check(gradleFile('0.11.0', 4), remote).status).toBe(0);
  });
});

describe('what it cannot see is a failure', () => {
  const CURRENT = gradleFile('0.11.0', 4);

  it('a remote that does not answer', () => {
    const run = check(CURRENT, join(remote, 'nowhere'));
    expect(run.status).toBe(1);
    expect(run.lines[0]).toContain('Cannot check the versionCode: git ls-remote failed');
  });

  it('a remote with no release tag', () => {
    release('hosted-v0.10.0', gradleFile('0.10.0', 2));
    const run = check(CURRENT, remote);
    expect(run.status).toBe(1);
    expect(run.lines[0]).toContain('no v* tag');
  });

  it('a remote that has some of the releases and not all', () => {
    release('v0.9.0', gradleFile('0.9.0', 1));
    const run = check(CURRENT, remote);
    expect(run.status).toBe(1);
    expect(run.lines[0]).toContain('The tag v0.10.0 was not found');
  });

  it('a tag whose code cannot be read', () => {
    releasesOfTheList();
    release('v0.10.9', 'android { }\n');
    const run = check(CURRENT, remote);
    expect(run.status).toBe(1);
    expect(run.lines[0]).toContain('the tag v0.10.9 states no one versionCode');
  });

  it('a build.gradle whose code cannot be read', () => {
    releasesOfTheList();
    expect(check('versionCode project.code\nversionName "0.11.0"\n', remote).status).toBe(1);
    expect(declaredVersion(`${CURRENT}${CURRENT}`)).toBeUndefined();
  });
});

/** CI's checkout: one commit deep, and no tags. */
it('works from a checkout that has no tags', () => {
  releasesOfTheList();
  const tool = join('apps', 'mobile', 'tools', 'version-codes.mjs');
  release('v0.11.0', gradleFile('0.11.0', 4));
  mkdirSync(dirname(join(remote, tool)), { recursive: true });
  cpSync(join(ROOT, tool), join(remote, tool));
  writeFileSync(join(remote, GRADLE), gradleFile('0.12.0', 4));
  git('add', '.');
  git('commit', '--quiet', '-m', 'the next version, with a used code');

  const parent = mkdtempSync(join(tmpdir(), 'oyl-version-checkout-'));
  try {
    const checkout = join(parent, 'checkout');
    git('clone', '--quiet', '--depth=1', '--no-tags', `file://${remote}`, checkout);
    const tags = spawnSync('git', ['tag'], { cwd: checkout, encoding: 'utf8' });
    expect(tags.stdout).toBe('');

    const run = spawnSync(process.execPath, [join(checkout, tool)], { encoding: 'utf8' });
    expect(run.stdout).toContain(
      '::error::version-codes: versionCode 4 was used by the tag v0.11.0',
    );
    expect(run.status).toBe(1);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

it('names each tag’s own version', () => {
  releasesOfTheList();
  expect(taggedVersions(remote)).toContainEqual({ tag: 'v0.9.0', name: '0.9.0', code: 1 });
  expect(versionCodeFaults({ name: '0.9.0', code: 1 }, [], [{ name: '0.9.0', code: 1 }])).toEqual(
    [],
  );
});
