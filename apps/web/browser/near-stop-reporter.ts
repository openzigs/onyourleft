// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Says how much of its stop a run used, and warns from 80 % — #4797.
 *
 * A run that reaches its `--global-timeout` is red, and until then nothing
 * said how near it was: on 2026-12-24 `browser-5`'s `chromium` run had taken
 * 636 to 678 s of its 720 s on every EPYC 7763 it drew for a day, each one
 * green, and the first sign was a run stopped at 720 s with 39 cases not run,
 * which put an unrelated pull request out of the merge queue. This reporter,
 * beside `list`, prints one line for every run that has a stop (the seconds
 * it took, its stop and the share), and from {@link NEAR_STOP} of the stop it
 * files one `::warning` annotation on GitHub Actions as well, so the run's
 * summary page says it while the run is still green.
 *
 * ⚠️ **It never fails a run.** A slow green run is a reason to make it room,
 * not a red check: the stop itself is what fails, and `not-run-reporter.ts`
 * names what it cut off. What makes room depends on the run, so the warning
 * says where that is written and not how: a part's spec files are drawn again,
 * and the game run is one file whose time is its loads' (#4808;
 * docs/agents/ci.md §4c §"Seven browser shards — #5305").
 *
 * The duration is Playwright's own, the figure of its `passed (…)` line, and
 * the stop is the run's `globalTimeout` as the command line left it
 * (`playwright.config.ts` §`CHROMIUM_PART_MS`, §`GAME_PART_MS`). A run with
 * no stop, and a listing (`playwright test --list` runs reporters too, and
 * begins no test), say nothing.
 */

import type { FullConfig, FullResult, Reporter, TestCase } from '@playwright/test/reporter';

/** The share of its stop from which a run is reported as near it. */
export const NEAR_STOP = 0.8;

/** One run, as the line reads it. */
export interface StopReading {
  /** The projects the run began a test of, as `chromium` or `chromium, game`. */
  readonly projects: string;
  /** How long the run took, in milliseconds: Playwright's own figure. */
  readonly durationMs: number;
  /** The run's stop, in milliseconds; 0 when it has none. */
  readonly stopMs: number;
}

/** Whether a run used {@link NEAR_STOP} of its stop or more. A run with no stop never did. */
export function isNearStop({ durationMs, stopMs }: StopReading): boolean {
  return stopMs > 0 && durationMs >= NEAR_STOP * stopMs;
}

/** A GitHub workflow command's message, escaped as the runner reads it. */
const escapeAnnotation = (text: string): string =>
  text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** The lines this reporter prints for a run; none for a run with no stop. */
export function nearStopLines(reading: StopReading, github: boolean): string[] {
  const { projects, durationMs, stopMs } = reading;
  if (stopMs <= 0) return [];
  const seconds = (ms: number): string => String(Math.round(ms / 1000));
  // Rounded down, so the share printed never says 80 % of a run under it.
  const share = String(Math.floor((durationMs / stopMs) * 100));
  const took = `The ${projects} run took ${seconds(durationMs)} s of its ${seconds(stopMs)} s stop, ${share} % — #4797.`;
  if (!isNearStop(reading)) return [took];
  const near =
    `${took} That is ${String(NEAR_STOP * 100)} % or more: make this run room before a slow ` +
    'runner reaches the stop (docs/agents/ci.md §4c, “When a run warns”, says how for each run). ' +
    'Do not raise the stop.';
  const lines = [near];
  if (github) {
    lines.push(
      `::warning title=A browser run used ${share} %25 of its stop::${escapeAnnotation(near)}`,
    );
  }
  return lines;
}

export default class NearStopReporter implements Reporter {
  private stopMs = 0;
  private readonly projects = new Set<string>();

  onBegin(config: Pick<FullConfig, 'globalTimeout'>): void {
    this.stopMs = config.globalTimeout;
  }

  onTestBegin(test: Pick<TestCase, 'titlePath'>): void {
    // titlePath() is ['', project, file, ...describes, title].
    this.projects.add(test.titlePath()[1] ?? '');
  }

  onEnd(result: Pick<FullResult, 'duration'>): void {
    // A listing: see the file header.
    if (this.projects.size === 0) return;
    const lines = nearStopLines(
      {
        projects: [...this.projects].sort().join(', '),
        durationMs: result.duration,
        stopMs: this.stopMs,
      },
      // `CI`, as `not-run-reporter.ts` reads it, and for its reason (ENV001).
      process.env['CI'] === 'true',
    );
    for (const line of lines) console.log(line);
  }

  printsToStdio(): boolean {
    return true;
  }
}
