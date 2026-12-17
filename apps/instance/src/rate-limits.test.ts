// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Every rate limiter the running instance makes is swept when its window
 * ends** (#4469). A limiter is made only in a set (`auth/rate-limit.ts`
 * exports no other way), and this reads every limiter made, by whichever
 * module made it, through a wrapped `createRateLimiters`: it starts an instance
 * with the accounts, the rooms, the analysis, the routing, the admin pages and
 * the setup wizard on, counts one key in every limiter, then runs the
 * instance's own timers through to the end of the longest window. Each key
 * must be gone by the first moment after its own window ends — a set that
 * nothing sweeps, or one swept on a period that misses a window, is red here.
 *
 * Until #4469 the analysis's and the routing's limiters were made one at a
 * time and swept by nothing: an athlete id stayed until that athlete's next
 * request. Its own file because `vi.mock` holds for a whole file.
 */

import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { TEST_ORIGIN } from './auth/identity-testing.ts';
import { sweepPeriodMs, type RateLimit, type RateLimiter } from './auth/rate-limit.ts';
import { startInstance, type StartedInstance } from './instance.ts';
import { testConfig } from './instance-testing.ts';
import type { SweepTimers } from './node-listener.ts';
import { readServerConfig } from './server-config.ts';
import { migrateForDeploy } from './store/serving.ts';

interface Made {
  readonly limiter: RateLimiter;
  readonly rate: RateLimit;
  /** The module that made it, as `src/<path>.ts`, read from the call's stack. */
  readonly by: string;
}

const made = vi.hoisted(() => [] as Made[]);

/** Every set the instance made, in the order made, and the window added to it. */
const sets = vi.hoisted(() => [] as { readonly by: string; readonly windowMs: number }[]);

/**
 * A window added to EVERY set the instance makes (#4477's review), so that a
 * sweep's period that leaves out a set's own period is red here. Without it
 * the gap is invisible: every window held today is a multiple of 60 s, and so
 * of every period a sweep runs on whether or not the set's own is in it.
 *
 * The identity's, the rooms' and the instance's own set share one sweep, so
 * the three windows differ, chosen so that the period of any two of them
 * never divides the third: each is 11 × (60 s ÷ 2, 3 or 5), so a set's period
 * is 30 s, 20 s or 12 s, and the other two's together are 4 s, 6 s or 10 s.
 * Sets take them in the order they are made, so any three made in a row get
 * all three; the admin's and the setup's are each swept beside a 60 s period.
 * The key is counted once, so only the first end after the pinned start is
 * read: the multiple 11 is one for which that end falls on none of those
 * shortened periods (7 is not), and the test reads that it still does.
 */
const OFF_PERIOD_WINDOWS = vi.hoisted(() => [330_000, 220_000, 132_000] as const);

/**
 * The module below this file on the current stack, as `src/<path>.ts`: its
 * path from the directory this file is in, which is the app's `src`. Read
 * from that directory rather than from the first `/src/` in the frame, so a
 * checkout under a directory named `src` reads the same (#4477's review), and
 * with `\` read as `/`, so a Windows path reads the same.
 */
const callerOf = vi.hoisted(() => {
  const root = `${import.meta.dirname.replaceAll('\\', '/')}/`;
  return (): string =>
    `src/${
      (new Error().stack ?? '')
        .split('\n')
        .slice(1)
        .map((line) => {
          const frame = line.replaceAll('\\', '/');
          const at = frame.indexOf(root);
          return at < 0 ? undefined : /^[\w/.-]+\.ts/.exec(frame.slice(at + root.length))?.[0];
        })
        .find((file) => file !== undefined && file !== 'rate-limits.test.ts') ?? 'unknown'
    }`;
});

vi.mock('./auth/rate-limit.ts', async (original) => {
  const real = await original<typeof import('./auth/rate-limit.ts')>();
  return {
    ...real,
    createRateLimiters: (now: () => number) => {
      const set = real.createRateLimiters(now);
      const by = callerOf();
      const windowMs = OFF_PERIOD_WINDOWS[sets.length % OFF_PERIOD_WINDOWS.length] as number;
      sets.push({ by, windowMs });
      const rate = { limit: 1, windowMs };
      made.push({
        limiter: set.make(rate),
        rate,
        by: `${by} (the window added to its set)`,
      });
      return {
        make: (rate: RateLimit) => {
          const limiter = set.make(rate);
          made.push({ limiter, rate, by: callerOf() });
          return limiter;
        },
        sweep: () => {
          set.sweep();
        },
        get size() {
          return set.size;
        },
        periodMs: () => set.periodMs(),
      };
    },
  };
});

let directory: string | undefined;
let running: StartedInstance | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
  made.splice(0);
  sets.splice(0);
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

/**
 * The modules that make a limiter on an instance with everything on: each must be seen here.
 *
 * This reads only the limiters made under the one start-up config below, while
 * the instance is built. A new maker built only behind a flag this test leaves
 * off (`allowance`, `shareModelKey`, voice, a routing of kind `on`) must turn
 * that flag on here, or a set it leaves unswept is never read. A limiter made
 * later, per request, is not read either: `RateLimiters.make` forbids that.
 */
const MAKERS = [
  'src/admin/admin.ts',
  'src/analysis/hosted-settings.ts',
  'src/analysis/jobs.ts',
  'src/analysis/tactics.ts',
  'src/auth/identity.ts',
  'src/rooms/rooms.ts',
  'src/routing/routing.ts',
  'src/setup/setup.ts',
];

describe('every rate limiter in the running instance is swept when its window ends — #4469', () => {
  it('reads every limiter any module made emptied by the instance’s own timers, at its window’s end', async () => {
    directory = await mkdtemp(join(tmpdir(), 'oyl-instance-rate-limits-'));
    const path = join(directory, 'instance.sqlite');
    await migrateForDeploy(path);
    const secrets = join(directory, 'secrets');
    await mkdir(secrets, { mode: 0o700 });
    const read = readServerConfig(
      {
        database: path,
        origin: TEST_ORIGIN,
        roomWorkers: '1',
        adminPages: 'on',
        adminLoopbackPort: '1',
      },
      1,
    );
    if (!read.ok) throw new Error(read.problems.join(' '));
    // A pinned epoch 13 min 20 s into an hour, as `instance.test.ts` pins one.
    const clock = { ms: 1_790_000_000_000 };
    const pending: { at: number; run: () => void }[] = [];
    const timers: SweepTimers = {
      now: () => clock.ms,
      setTimeout: (run, delayMs) => {
        const entry = { at: clock.ms + delayMs, run };
        pending.push(entry);
        return entry;
      },
      clearTimeout: (handle) => {
        const at = pending.indexOf(handle as { at: number; run: () => void });
        if (at >= 0) pending.splice(at, 1);
      },
    };
    running = await startInstance({
      now: () => clock.ms,
      sweepTimers: timers,
      // No owner named, so the setup wizard runs beside the admin pages.
      config: testConfig({ registration: 'open', moderators: {} }),
      server: {
        ...read.config,
        adminLoopbackPort: 0,
        blobsPath: join(directory, 'blobs'),
        secretKey: new Uint8Array(32).fill(9),
      },
      secretsDirectory: secrets,
      version: '9.8.7',
      notices: 'notices',
      log: () => undefined,
      migrationPollMs: 50,
    });
    await running.opened;

    // Every module that makes one was built, so its limiters are read below.
    expect([...new Set(made.map(({ by }) => by))].sort()).toEqual(expect.arrayContaining(MAKERS));
    // The three sets one sweep runs got three different windows, or leaving
    // one's period out of that sweep could stay green.
    const shared = ['src/auth/identity.ts', 'src/rooms/rooms.ts', 'src/instance.ts'].map((module) =>
      sets.filter(({ by }) => by === module).map(({ windowMs }) => windowMs),
    );
    expect(shared.map((windows) => windows.length)).toEqual([1, 1, 1]);
    expect(new Set(shared.flat()).size).toBe(3);

    const startedAt = clock.ms;
    const endOf = (windowMs: number): number => (Math.floor(startedAt / windowMs) + 1) * windowMs;
    // Each added window's first end, the only one read, falls on no period a
    // sweep would be left with if it dropped that set's own: 60 s beside the
    // admin's or the setup's, or the other two sets' in the shared sweep.
    const period = (...windows: number[]): number =>
      sweepPeriodMs(windows.map((windowMs) => ({ limit: 1, windowMs })));
    for (const windowMs of OFF_PERIOD_WINDOWS) {
      const others = OFF_PERIOD_WINDOWS.filter((other) => other !== windowMs);
      const shortened = [60_000, period(60_000, ...others)];
      const end = endOf(windowMs);
      expect(shortened.filter((each) => end % each === 0)).toEqual([]);
    }
    for (const { limiter } of made) limiter.count('athlete-or-address');
    expect(made.every(({ limiter }) => limiter.size === 1)).toBe(true);

    // The instance's own timers, in the order they fall due, to the end of
    // the longest window: after the last timer due at each moment, every
    // limiter whose window has ended by then must hold nothing.
    const last = Math.max(...made.map(({ rate }) => endOf(rate.windowMs)));
    const late = new Set<string>();
    const lateBy = (ended: (end: number) => boolean): void => {
      for (const each of made) {
        if (ended(endOf(each.rate.windowMs)) && each.limiter.size > 0) {
          late.add(`${each.by} (${String(each.rate.windowMs)} ms window)`);
        }
      }
    };
    for (let step = 0; step < 100_000; step += 1) {
      pending.sort((a, b) => a.at - b.at);
      const next = pending.shift();
      if (next === undefined || next.at > last) break;
      // Nothing runs between two timers, so a window that ended before the
      // next one is due is still held until it runs: read that as late too,
      // or a sweep that misses a boundary but lands on a later one is green.
      lateBy((end) => end < next.at);
      clock.ms = next.at;
      next.run();
      if ((pending[0]?.at ?? Infinity) === clock.ms) continue;
      lateBy((end) => end <= clock.ms);
    }
    expect([...late]).toEqual([]);
    expect(clock.ms).toBe(last);
    expect(made.filter(({ limiter }) => limiter.size > 0).map(({ by }) => by)).toEqual([]);
    expect(running.heldRateLimitKeys()).toBe(0);
  });
});
