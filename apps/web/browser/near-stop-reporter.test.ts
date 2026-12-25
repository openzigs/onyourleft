// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `near-stop-reporter.ts` — #4797. Drives the reporter the way Playwright
 * does, `onBegin` with the run's config, `onTestBegin` for each test begun
 * and `onEnd` with the run's result, and reads back what it printed.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { TestCase } from '@playwright/test/reporter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import config, { CHROMIUM_PART_MS, GAME_PART_MS } from '../playwright.config';

import NearStopReporter, { NEAR_STOP, isNearStop, nearStopLines } from './near-stop-reporter';

const testOf = (project: string): Pick<TestCase, 'titlePath'> => ({
  titlePath: () => ['', project, 'ride.browser.spec.ts', 'a describe', 'a case'],
});

function run(durationMs: number, stopMs: number, projects: string[] = ['chromium']): string[] {
  const printed: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((line: string) => {
    printed.push(line);
  });
  const reporter = new NearStopReporter();
  reporter.onBegin({ globalTimeout: stopMs });
  for (const project of projects) reporter.onTestBegin(testOf(project));
  reporter.onEnd({ duration: durationMs });
  log.mockRestore();
  return printed;
}

// Off unless a case turns it on: CI itself sets `CI`, and the cases that read
// the printed lines must read the same lines there as on a laptop.
beforeEach(() => {
  vi.stubEnv('CI', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('a browser run says how near its stop it came — #4797', () => {
  it('is a reporter of every run the config makes, beside `list` and the not-run reporter', () => {
    // One config stops the required parts, the game run and the nightly runs
    // alike, so each says its share.
    expect(config.reporter).toEqual([
      ['list'],
      ['./browser/not-run-reporter.ts'],
      ['./browser/near-stop-reporter.ts'],
    ]);
  });

  it('warns from 80 % of the stop, which is 576 s of a part’s 720 s', () => {
    expect(NEAR_STOP).toBe(0.8);
    expect(NEAR_STOP * CHROMIUM_PART_MS).toBe(576_000);
    const at = (durationMs: number): boolean =>
      isNearStop({ projects: 'chromium', durationMs, stopMs: CHROMIUM_PART_MS });
    expect(at(575_999)).toBe(false);
    expect(at(576_000)).toBe(true);
    expect(at(720_000)).toBe(true);
    // The run that started this: 12.0 m on an EPYC 7763, and the green ones
    // before it at 636 to 678 s, none of which said anything.
    expect(at(636_000)).toBe(true);
  });

  it('prints one plain line for a run well inside its stop, and no annotation, even on CI', () => {
    vi.stubEnv('CI', 'true');
    expect(run(468_000, CHROMIUM_PART_MS)).toEqual([
      'The chromium run took 468 s of its 720 s stop, 65 % — #4797.',
    ]);
  });

  it('says a run at 80 % is near its stop, with what to do about it', () => {
    expect(run(576_000, CHROMIUM_PART_MS)).toEqual([
      'The chromium run took 576 s of its 720 s stop, 80 % — #4797. That is 80 % or more: ' +
        'make this run room before a slow runner reaches the stop (docs/agents/ci.md §4c, ' +
        '“When a run warns”, says how for each run). Do not raise the stop.',
    ]);
  });

  it('says the same of the game run, which has no spec files to draw again — #4808', () => {
    const [line = ''] = run(71_000, GAME_PART_MS, ['game']);
    expect(line).toMatch(/^The game run took 71 s of its 85 s stop, 83 % /);
    expect(line).toContain('make this run room');
    expect(line).not.toMatch(/\bpart\b|spec files/);
  });

  it('names a paragraph of ci.md that is there, and says what to do for each run', () => {
    const [line = ''] = run(71_000, GAME_PART_MS, ['game']);
    const named = /ci\.md §4c, “([^”]+)”/.exec(line)?.[1] ?? 'nothing named';
    const paragraphs = readFileSync(
      join(import.meta.dirname, '../../../docs/agents/ci.md'),
      'utf8',
    ).split('\n\n');
    const told = paragraphs.filter((each) => each.startsWith(`⚠️ **${named}`)).join('\n');
    expect(told).toContain('`chromium`');
    expect(told).toContain('`game`');
    expect(told).toContain('`nightly`');
  });

  it('files one warning annotation for it on CI, and only there', () => {
    expect(run(678_000, CHROMIUM_PART_MS).filter((line) => line.startsWith('::'))).toEqual([]);
    vi.stubEnv('CI', 'true');
    const printed = run(678_000, CHROMIUM_PART_MS);
    expect(printed).toHaveLength(2);
    expect(printed[1]).toBe(
      '::warning title=A browser run used 94 %25 of its stop::The chromium run took 678 s of ' +
        'its 720 s stop, 94 %25 — #4797. That is 80 %25 or more: make this run room before a ' +
        'slow runner reaches the stop (docs/agents/ci.md §4c, “When a run warns”, says how for ' +
        'each run). Do not raise the stop.',
    );
  });

  it('rounds the share down, so a run under 80 % is never printed as 80 %', () => {
    const [line = ''] = nearStopLines(
      { projects: 'chromium', durationMs: 575_999, stopMs: CHROMIUM_PART_MS },
      true,
    );
    expect(line).toBe('The chromium run took 576 s of its 720 s stop, 79 % — #4797.');
  });

  it('reads the stop of the run it is in: the game run’s is its own 85 s', () => {
    vi.stubEnv('CI', 'true');
    expect(run(56_000, GAME_PART_MS, ['game'])).toEqual([
      'The game run took 56 s of its 85 s stop, 65 % — #4797.',
    ]);
    expect(run(71_000, GAME_PART_MS, ['game'])[1]).toMatch(
      /^::warning title=A browser run used 83 %25 of its stop::The game run took 71 s of its 85 s stop/,
    );
  });

  it('names every project the run began a test of, once each', () => {
    expect(run(100_000, 840_000, ['game', 'chromium', 'chromium'])).toEqual([
      'The chromium, game run took 100 s of its 840 s stop, 11 % — #4797.',
    ]);
  });

  it('says nothing about a listing, `playwright test --list`, which begins no test', () => {
    expect(run(700_000, CHROMIUM_PART_MS, [])).toEqual([]);
  });

  it('says nothing about a run with no stop', () => {
    expect(run(700_000, 0)).toEqual([]);
    expect(isNearStop({ projects: 'chromium', durationMs: 700_000, stopMs: 0 })).toBe(false);
  });
});
