// SPDX-License-Identifier: AGPL-3.0-or-later

/** #5059, ADR 0123 D-6: what a release keeps of the ones before it, read back from disk. */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { carryOver, parseCarryOver } from './carry-over';
import { filesUnder } from './web-app-build';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const scratch = mkdtempSync(join(tmpdir(), 'oyl-carry-over-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function output(files: Record<string, string>): string {
  const directory = mkdtempSync(join(scratch, 'output-'));
  for (const [name, text] of Object.entries({ _headers: '/*\n', 'index.html': 'x', ...files })) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), text);
  }
  return directory;
}

const read = (directory: string, name: string): string =>
  readFileSync(join(directory, name), 'utf8');

const EARLIER = {
  'index.html': 'earlier',
  'sw.js': 'earlier',
  'assets/ride-AAAAAAAA.js': 'the ride',
  'assets/same-CCCCCCCC.js': 'same',
  'realistic/0123456789ab/sky.hdr': 'the sky',
};

describe('what a release keeps of the one before it — #5059', () => {
  it('has every earlier file it lacks, and its own copy of every file it has', () => {
    const from = output(EARLIER);
    const into = output({
      'index.html': 'later',
      'sw.js': 'later',
      'assets/ride-BBBBBBBB.js': 'a later ride',
      'assets/same-CCCCCCCC.js': 'same',
    });
    expect(carryOver(from, into)).toEqual([
      'assets/ride-AAAAAAAA.js',
      'realistic/0123456789ab/sky.hdr',
    ]);
    expect(read(into, 'assets/ride-AAAAAAAA.js')).toBe('the ride');
    expect(read(into, 'realistic/0123456789ab/sky.hdr')).toBe('the sky');
    expect(read(into, 'assets/ride-BBBBBBBB.js')).toBe('a later ride');
    expect(read(into, 'index.html')).toBe('later');
    expect(read(into, 'sw.js')).toBe('later');
    expect(read(from, 'index.html')).toBe('earlier');
  });

  it('refuses one content name for two sets of bytes, and copies nothing', () => {
    const from = output(EARLIER);
    const into = output({ 'assets/same-CCCCCCCC.js': 'other' });
    expect(() => carryOver(from, into)).toThrow(/assets\/same-CCCCCCCC\.js is two different files/);
    expect(filesUnder(into)).toEqual(['_headers', 'assets/same-CCCCCCCC.js', 'index.html']);
  });

  it('refuses a directory that is not a build of the browser copy', () => {
    const plain = mkdtempSync(join(scratch, 'plain-'));
    expect(() => carryOver(plain, output({}))).toThrow(/is not a build of the browser copy/);
    expect(() => carryOver(output({}), plain)).toThrow(/is not a build of the browser copy/);
  });

  it('takes --from and --into past pnpm’s --, and nothing else', () => {
    expect(parseCarryOver(['--', '--from', '/a', '--into', '/b'])).toEqual({
      from: '/a',
      into: '/b',
    });
    expect(() => parseCarryOver(['--from', '/a'])).toThrow(/both required/);
    expect(() => parseCarryOver(['--from', '--into', '/b'])).toThrow(/needs a directory/);
    expect(() => parseCarryOver(['--force', '/a'])).toThrow(/unknown argument/);
  });

  it('runs under node as package.json spells it', () => {
    const { scripts } = JSON.parse(readFileSync(join(WEB, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const [node, ...words] = (scripts['web-app:carry-over'] ?? '').split(/\s+/);
    expect(node).toBe('node');
    const into = output({});
    const run = spawnSync(
      process.execPath,
      [...words, '--', '--from', output(EARLIER), '--into', into],
      { cwd: WEB, encoding: 'utf8' },
    );
    expect(run.stderr).toBe('');
    expect(run.stdout).toMatch(/4 files kept from/);
    expect(read(into, 'assets/ride-AAAAAAAA.js')).toBe('the ride');
  });
});
