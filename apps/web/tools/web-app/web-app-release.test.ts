// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The workflow that publishes the browser copy, read as text — #5059, ADR 0123
 * D-5 — and its input check, run in a shell over a repository made here.
 *
 * It runs by hand, after review, and is never a required check, so nothing in a
 * pull request would see it rot. ⚠️ What this does NOT claim: that anything was
 * published. The maintainer settles that by running it (`docs/web-app.md`).
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'web-app-release.yml'), 'utf8');
const CODE = WORKFLOW.split('\n')
  .filter((line) => !line.trimStart().startsWith('#'))
  .join('\n');

/** The lines of one job, from its key to the next one's. */
function job(name: string): string {
  const lines = CODE.split('\n');
  const start = lines.indexOf(`  ${name}:`);
  expect(start, `web-app-release.yml has no job ${name}`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((line, index) => index > start && /^ {2}\S/.test(line));
  return lines.slice(start, end === -1 ? lines.length : end).join('\n');
}

/** The script of the step called `name`. */
function script(name: string): string {
  const step = WORKFLOW.split(/^ {6}- name: /m).find((each) => each.startsWith(`${name}\n`));
  const body = /\n {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(step ?? '')?.[1];
  expect(body, `no step called ${name}, or it runs nothing`).toBeDefined();
  return (body ?? '').replace(/^ {10}/gm, '');
}

describe('web-app-release.yml — #5059', () => {
  it('runs by hand only', () => {
    const on = /^on:\n((?:[ \t]+[^\n]*\n)+)/m.exec(CODE)?.[1] ?? '';
    expect([...on.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1])).toStrictEqual([
      'workflow_dispatch',
    ]);
    expect(CODE).not.toMatch(/pull_request/);
  });

  it('runs on the standard runner, with every action pinned to a commit', () => {
    expect([...CODE.matchAll(/runs-on: (\S+)/g)].map((match) => match[1])).toStrictEqual([
      'ubuntu-latest',
      'ubuntu-latest',
    ]);
    const uses = [...CODE.matchAll(/uses: (\S+)/g)].map((match) => match[1]);
    expect(uses).toHaveLength(5);
    for (const reference of uses) expect(reference).toMatch(/@[0-9a-f]{40}$/);
    // And the tool the token is handed to is one version, not whichever is newest.
    expect(job('publish')).toMatch(/wranglerVersion: \d+\.\d+\.\d+$/m);
  });

  it('holds the token in the job that runs no repository code, and nothing may write', () => {
    expect(CODE.match(/permissions:/g)).toHaveLength(1);
    expect(CODE).toMatch(/^permissions:\n {2}contents: read\n/m);
    const publish = job('publish');
    expect(publish).toMatch(/^ {4}environment: web-app$/m);
    expect(publish).toMatch(/^ {4}needs: build$/m);
    expect(publish).not.toMatch(/actions\/checkout|pnpm|node /);
    expect(publish.match(/secrets\.\w+/g)).toStrictEqual([
      'secrets.CLOUDFLARE_API_TOKEN',
      'secrets.CLOUDFLARE_ACCOUNT_ID',
    ]);
    expect(job('build')).not.toMatch(/secrets\.|vars\.|environment:/);
  });

  it('names no host, project or address of the maintainer’s', () => {
    expect(publishedNames()).toStrictEqual(['${{ vars.OYL_WEB_APP_PROJECT }}']);
    expect(CODE).not.toMatch(/https?:\/\//);
    function publishedNames(): string[] {
      return [...CODE.matchAll(/--project-name=(\$\{\{[^}]*\}\}|\S+)/g)].map((m) => String(m[1]));
    }
  });

  it('passes each input as an environment variable, never into a script', () => {
    for (const line of CODE.split('\n').filter((text) => text.includes('inputs.'))) {
      expect(line.trim()).toMatch(
        /^(?:TAG: \$\{\{ inputs\.tag|PREVIOUS: \$\{\{ inputs\.previous) \}\}$/,
      );
    }
    for (const name of [
      'Check the releases named',
      'Build each release, and keep the earlier ones’ files',
      'Check that the host applies the headers',
    ]) {
      expect(script(name), name).not.toContain('${{');
    }
  });

  it('builds the release last and adds the earlier ones’ files to it before the upload', () => {
    const steps = script('Build each release, and keep the earlier ones’ files');
    const order = [
      'for tag in ${previous[@]+"${previous[@]}"} "$TAG"; do',
      'git checkout --quiet --detach "refs/tags/$tag"',
      'pnpm install --frozen-lockfile',
      'run build:web-app',
      'run web-app:carry-over -- \\',
      '--from "$kept/$tag" --into "$kept/$TAG"',
      'mv "$kept/$TAG" "$RUNNER_TEMP/web-app"',
    ].map((text) => steps.indexOf(text));
    for (const at of order) expect(at).toBeGreaterThan(-1);
    expect([...order].sort((a, b) => a - b)).toStrictEqual(order);
  });
});

describe('which releases it takes — #5059', () => {
  let repository: string;
  const git = (...words: string[]): void => {
    const run = spawnSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.org',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'tag.gpgsign=false',
        ...words,
      ],
      { cwd: repository, encoding: 'utf8' },
    );
    expect(run.status, run.stderr).toBe(0);
  };
  /** A commit whose app is `version`, tagged `tag`. */
  const release = (version: string, tag: string): void => {
    mkdirSync(join(repository, 'apps', 'mobile'), { recursive: true });
    writeFileSync(
      join(repository, 'apps', 'mobile', 'package.json'),
      `{\n  "name": "app",\n  "version": "${version}",\n  "private": true\n}\n`,
    );
    git('add', '-A');
    git('commit', '--quiet', '--allow-empty', '-m', tag);
    git('tag', tag);
  };

  beforeAll(() => {
    repository = mkdtempSync(join(tmpdir(), 'oyl-web-app-release-'));
    git('init', '--quiet', '--initial-branch', 'main');
    release('1.0.0', 'v1.0.0');
    release('1.1.0', 'v1.1.0');
    release('1.2.0', 'v1.2.0');
    release('1.2.0', 'v9.9.9');
    git('tag', 'demo-2026-01-01');
    git('checkout', '--quiet', '-b', 'aside');
    release('2.0.0', 'v2.0.0');
    git('checkout', '--quiet', 'main');
  });
  afterAll(() => {
    rmSync(repository, { recursive: true, force: true });
  });

  /** What the step says of these inputs: '' where it takes them. */
  function said(tag: string, previous: string): string {
    const run = spawnSync('bash', ['-c', script('Check the releases named')], {
      cwd: repository,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, TAG: tag, PREVIOUS: previous },
    });
    expect(run.stderr).toBe('');
    expect(run.status === 0).toBe(run.stdout === '');
    return run.stdout.trim();
  }

  it('takes a release on main, with the ones before it or none', () => {
    expect(said('v1.2.0', 'none')).toBe('');
    expect(said('v1.2.0', 'v1.1.0')).toBe('');
    expect(said('v1.2.0', 'v1.1.0 v1.0.0')).toBe('');
  });

  it('refuses anything else, and says what', () => {
    expect(said('v3.0.0', 'none')).toMatch(/There is no tag v3\.0\.0/);
    expect(said('demo-2026-01-01', 'none')).toMatch(/is not a release's tag/);
    expect(said('main', 'none')).toMatch(/is not a release's tag/);
    expect(said('v2.0.0', 'none')).toMatch(/v2\.0\.0 is not on main/);
    expect(said('v9.9.9', 'none')).toMatch(/names a build of version 1\.2\.0/);
    expect(said('v1.2.0', '')).toMatch(/Name the releases published before/);
    expect(said('v1.2.0', 'v1.1.0 nonsense')).toMatch(/nonsense is not a release's tag/);
    expect(said('v1.2.0', 'v1.2.0')).toMatch(/cannot come before itself/);
    expect(said('v1.2.0; touch x', 'none')).toMatch(/is not a release's tag/);
  });
});
