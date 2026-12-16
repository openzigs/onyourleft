// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import * as rateLimit from './rate-limit.ts';
import { createRateLimiters, sweepPeriodMs, type RateLimit } from './rate-limit.ts';

/** One limiter, made the only way there is: in a set (#4469). */
const limiterOf = (rate: RateLimit, now: () => number) => createRateLimiters(now).make(rate);

/**
 * #892's review: the privacy policy says the project's instance holds an
 * internet address "in memory only, for at most an hour". A key here is that
 * address, so it must be gone when its window ends — with NO further request.
 */
describe('a rate limiter holds a key no longer than its window', () => {
  it('forgets a key at the end of its window with no further request, and not a millisecond before', () => {
    const clock = { ms: 120_000 + 17 };
    const limiter = limiterOf({ limit: 5, windowMs: 60_000 }, () => clock.ms);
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
    const limiter = limiterOf({ limit: 2, windowMs: 60_000 }, () => clock.ms);
    expect(limiter.allow('a')).toBe(true);
    clock.ms = 30_000;
    limiter.sweep();
    expect(limiter.allow('a')).toBe(true);
    expect(limiter.allow('a')).toBe(false);
  });

  it('holds an address counted at the start of an hour-long window for the hour and no longer', () => {
    const hour = 3_600_000;
    const clock = { ms: 5 * hour };
    const limiter = limiterOf({ limit: 3, windowMs: hour }, () => clock.ms);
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
    expect(limiters.size).toBe(1);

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

  it('refuses a limiter made once the set’s sweep period has been read', () => {
    // #4477's review: a sweep is armed on the period read once, at start-up,
    // so a limiter made after that read — per request, or by a module built
    // later — would miss it. Refused loudly, so every test that reaches one is red.
    const limiters = createRateLimiters(() => 0);
    limiters.make({ limit: 5, windowMs: 60_000 });
    expect(limiters.periodMs()).toBe(60_000);
    expect(() => limiters.make({ limit: 5, windowMs: 10_000 })).toThrow(
      'a rate limiter was made after its set’s sweep period was read',
    );
    expect(limiters.periodMs()).toBe(60_000);
  });

  it('is the only way the module offers to make a limiter, under any name', () => {
    // #4469: a limiter made outside a set is swept by nothing and counted by
    // nothing (#4300). The module's exports are read, not its text, so an
    // import that renames the constructor cannot step round this: with no
    // such export, there is nothing to import under any name. The list is
    // exact, so a new export — a second way to make one — is read here first.
    expect(Object.keys(rateLimit).sort()).toEqual([
      'UNKNOWN_ADDRESS_KEY',
      'addressKey',
      'clientKey',
      'createRateLimiters',
      'sweepPeriodMs',
    ]);
  });
});
