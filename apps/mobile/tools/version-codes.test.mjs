// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The `versionCode` check (#5101), against throwaway repositories with real tags,
 * and what this repository declares.
 *
 * ⚠️ Only the cases under "this repository" read the live `VERSION_CODES`, and they
 * name no version: a release, a tag and a code kept for a hotfix each change that
 * list, and a right edit must not turn a case red. The others have {@link RECORDED}.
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

/** A list of the test's own. It never changes when the app's version does. */
const RECORDED = [
  { name: '0.9.0', code: 1 },
  { name: '0.10.0', code: 2 },
  { name: '0.10.1', code: 3, reserved: true },
  { name: '0.11.0', code: 4 },
];
const CURRENT = gradleFile('0.11.0', 4);
const NEXT = { name: '0.12.0', code: 5 };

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

/** The releases {@link RECORDED} has before 0.11.0, with the codes it gives them. */
function earlierReleases() {
  release('v0.9.0', gradleFile('0.9.0', 1));
  release('v0.10.0', gradleFile('0.10.0', 2));
}

describe('this repository', () => {
  it('has a row in the list for the version it declares', () => {
    const { name, code } = declaredVersion(readFileSync(join(ROOT, GRADLE), 'utf8'));
    expect(
      VERSION_CODES.filter((row) => row.name === name && row.code === code),
      'a new version, or a new Play upload, needs its own row with the next versionCode',
    ).toHaveLength(1);
  });

  it('never gives two rows one versionCode, or a lower one', () => {
    const codes = VERSION_CODES.map((row) => row.code);
    expect(codes).toEqual([...new Set(codes)].sort((a, b) => a - b));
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
    earlierReleases();
    const run = check(CURRENT, remote, RECORDED);
    expect(run.lines.join('\n')).toContain('Tags read: v0.10.0 (2), v0.9.0 (1)');
    expect(run.status).toBe(0);
  });

  it('passes the version a tag names, after its tag is made', () => {
    earlierReleases();
    release('v0.11.0', CURRENT);
    expect(check(CURRENT, remote, RECORDED).status).toBe(0);
  });

  it('refuses a code a tag used, even one the list does not have', () => {
    earlierReleases();
    release('v0.11.0', gradleFile('0.11.0', 4));
    // A release branch's tag, whose code nobody brought back.
    release('v0.11.1', gradleFile('0.11.1', 5));
    const run = check(gradleFile('0.12.0', 5), remote, [...RECORDED, NEXT]);
    expect(run.status).toBe(1);
    expect(run.lines).toEqual([
      'versionCode 5 was used by the tag v0.11.1, and build.gradle gives it to 0.12.0.',
    ]);
  });

  it('refuses the code kept for 0.10.1, and lets 0.10.1 itself have it', () => {
    earlierReleases();
    release('v0.11.0', gradleFile('0.11.0', 4));
    const wrong = [...RECORDED, { name: '0.12.0', code: 3 }];
    expect(check(gradleFile('0.12.0', 3), remote, wrong).lines).toEqual([
      'versionCode 3 is kept for 0.10.1, and build.gradle gives it to 0.12.0.',
    ]);
    expect(check(gradleFile('0.10.1', 3), remote, RECORDED).status).toBe(0);
  });

  it('refuses a version, or a code, that has no row', () => {
    earlierReleases();
    release('v0.11.0', CURRENT);
    expect(check(gradleFile('0.12.0', 5), remote, RECORDED)).toEqual({
      status: 1,
      lines: [
        '0.12.0 with versionCode 5 has no row in VERSION_CODES. Add it, with a code no other row has.',
      ],
    });
    expect(check(gradleFile('0.11.0', 5), remote, RECORDED)).toMatchObject({ status: 1 });
    expect(check(gradleFile('0.12.0', 5), remote, [...RECORDED, NEXT])).toMatchObject({
      status: 0,
    });
  });

  it('reads no tag but the app’s own', () => {
    earlierReleases();
    release('hosted-v0.10.1', gradleFile('9.9.9', 4));
    release('vps-1', 'not a build file');
    expect(check(CURRENT, remote, RECORDED).status).toBe(0);
  });
});

describe('what it cannot see is a failure', () => {
  it('a remote that does not answer', () => {
    const run = check(CURRENT, join(remote, 'nowhere'), RECORDED);
    expect(run.status).toBe(1);
    expect(run.lines[0]).toContain('Cannot check the versionCode: git ls-remote failed');
  });

  it('a remote with no release tag', () => {
    release('hosted-v0.10.0', gradleFile('0.10.0', 2));
    const run = check(CURRENT, remote, RECORDED);
    expect(run.status).toBe(1);
    expect(run.lines[0]).toContain('no v* tag');
  });

  it('a remote that has some of the releases and not all', () => {
    release('v0.9.0', gradleFile('0.9.0', 1));
    const run = check(CURRENT, remote, RECORDED);
    expect(run.status).toBe(1);
    expect(run.lines[0]).toContain('The tag v0.10.0 was not found');
  });

  it('a tag whose code cannot be read', () => {
    earlierReleases();
    release('v0.10.9', 'android { }\n');
    const run = check(CURRENT, remote, RECORDED);
    expect(run.status).toBe(1);
    expect(run.lines[0]).toContain('the tag v0.10.9 states no one versionCode');
  });

  it('a build.gradle whose code cannot be read', () => {
    earlierReleases();
    expect(check('versionCode project.code\nversionName "0.11.0"\n', remote, RECORDED).status).toBe(
      1,
    );
    expect(declaredVersion(`${CURRENT}${CURRENT}`)).toBeUndefined();
  });
});

/** CI's checkout: one commit deep, and no tags. The real command, so the live list. */
it('works from a checkout that has no tags', () => {
  const released = VERSION_CODES.filter((row) => !row.reserved);
  for (const { name, code } of released) release(`v${name}`, gradleFile(name, code));
  const [last] = released.slice(-1);
  const tool = join('apps', 'mobile', 'tools', 'version-codes.mjs');
  mkdirSync(dirname(join(remote, tool)), { recursive: true });
  cpSync(join(ROOT, tool), join(remote, tool));
  writeFileSync(join(remote, GRADLE), gradleFile('999.0.0', last.code));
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
      `::error::version-codes: versionCode ${last.code} was used by the tag v${last.name}`,
    );
    expect(run.status).toBe(1);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

it('names each tag’s own version', () => {
  earlierReleases();
  expect(taggedVersions(remote)).toContainEqual({ tag: 'v0.9.0', name: '0.9.0', code: 1 });
  expect(versionCodeFaults({ name: '0.9.0', code: 1 }, [], [{ name: '0.9.0', code: 1 }])).toEqual(
    [],
  );
});
