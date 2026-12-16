// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { createRateLimiter, createRateLimiters, sweepPeriodMs } from './rate-limit.ts';

/**
 * #892's review: the privacy policy says the project's instance holds an
 * internet address "in memory only, for at most an hour". A key here is that
 * address, so it must be gone when its window ends — with NO further request.
 */
describe('a rate limiter holds a key no longer than its window', () => {
  it('forgets a key at the end of its window with no further request, and not a millisecond before', () => {
    const clock = { ms: 120_000 + 17 };
    const limiter = createRateLimiter({ limit: 5, windowMs: 60_000 }, () => clock.ms);
    expect(limiter.allow('203.0.113.9')).toBe(true);
    expect(limiter.size).toBe(1);

    clock.ms = 179_999;
    limiter.sweep();
    expect(limiter.size).toBe(1);

    clock.ms = 180_000;
    limiter.sweep();
    expect(limiter.size).toBe(0);
  });

  it('keeps counting inside the window across a sweep', () => {
    const clock = { ms: 0 };
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 }, () => clock.ms);
    expect(limiter.allow('a')).toBe(true);
    clock.ms = 30_000;
    limiter.sweep();
    expect(limiter.allow('a')).toBe(true);
    expect(limiter.allow('a')).toBe(false);
  });

  it('holds an address counted at the start of an hour-long window for the hour and no longer', () => {
    const hour = 3_600_000;
    const clock = { ms: 5 * hour };
    const limiter = createRateLimiter({ limit: 3, windowMs: hour }, () => clock.ms);
    limiter.allow('rider@example.org');
    clock.ms = 6 * hour - 1;
    limiter.sweep();
    expect(limiter.size).toBe(1);
    clock.ms = 6 * hour;
    limiter.sweep();
    expect(limiter.size).toBe(0);
  });
});

describe('sweepPeriodMs', () => {
  it('is a period every window ends on a boundary of', () => {
    expect(
      sweepPeriodMs([
        { limit: 1, windowMs: 60_000 },
        { limit: 1, windowMs: 3_600_000 },
      ]),
    ).toBe(60_000);
    expect(
      sweepPeriodMs([
        { limit: 1, windowMs: 40_000 },
        { limit: 1, windowMs: 60_000 },
      ]),
    ).toBe(20_000);
  });
});

// That the running instance runs the sweep — #892's "at most an hour" — is
// held by behaviour, not here: `instance.test.ts` §"#892" starts an instance
// with hand timers and reads `heldRateLimitKeys()` fall to 0 on the hour
// (#903 item 5, which replaced the string tripwire that stood here).

/**
 * #4300: a limiter is registered with the sweep as it is made, so there is no
 * hand-kept list for one to be missing from.
 */
describe('a set of limiters sweeps every limiter made in it', () => {
  it('sweeps, counts and times a limiter made after the others, with no list to add it to', () => {
    const clock = { ms: 0 };
    const limiters = createRateLimiters(() => clock.ms);
    const minute = limiters.make({ limit: 5, windowMs: 60_000 });
    minute.allow('203.0.113.9');
    expect(limiters.periodMs()).toBe(60_000);

    // A new one, made later: nothing else is written for it to be swept.
    const tenSeconds = limiters.make({ limit: 5, windowMs: 10_000 });
    tenSeconds.allow('rider@example.org');
    expect(limiters.size).toBe(2);
    expect(limiters.periodMs()).toBe(10_000);

    clock.ms = 10_000;
    limiters.sweep();
    expect(tenSeconds.size).toBe(0);
    expect(limiters.size).toBe(1);

    clock.ms = 60_000;
    limiters.sweep();
    expect(limiters.size).toBe(0);
  });

  it('is the only way the identity makes a limiter', () => {
    // A limiter made with `createRateLimiter` directly would be swept by
    // nothing and counted by nothing, and no other test would notice (#4300).
    const identity = readFileSync(new URL('./identity.ts', import.meta.url), 'utf8');
    expect(identity.match(/\bcreateRateLimiter\(/g) ?? []).toEqual([]);
    expect((identity.match(/\brateLimiters\.make\(/g) ?? []).length).toBeGreaterThan(0);
  });
});
