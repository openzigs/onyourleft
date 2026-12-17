// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A fixed-window rate limit, in memory (#772).
 *
 * Kept in memory on purpose: a limit exists to bound what one caller can make
 * the instance do in a minute, and forgetting the counts on a restart costs
 * one window's allowance at most.
 *
 * ⚠️ **A key is held for no longer than its window** (#892's review). The
 * privacy policy says the project's instance holds an internet address "in
 * memory only, for at most an hour", and a key here IS an address. Replacing
 * the counts only inside {@link RateLimiter.allow} did not keep that promise:
 * an address stayed until the NEXT request after its window ended, which on a
 * quiet instance is days. So a window's keys are dropped when the window ends
 * whether or not anybody asks again — by {@link RateLimiter.sweep}, which the
 * Node adapter runs on every {@link sweepPeriodMs} boundary
 * (`node-listener.ts` §`sweepOnBoundaries`). Windows are aligned to multiples
 * of their length from the epoch, so a sweep on each boundary ends a key's
 * life at the end of its window, never later. No clock is read here: time is
 * the `now` this is handed.
 */

export interface RateLimit {
  /** How many requests a key may make in one window. */
  readonly limit: number;
  /** The window, in milliseconds. */
  readonly windowMs: number;
}

export interface RateLimiter {
  /** Count one request against `key`. `false` when it is over the limit. */
  allow(key: string): boolean;
  /** Whether `key` is under the limit, counting nothing. */
  peek(key: string): boolean;
  /** Count one against `key`, whatever the count is. */
  count(key: string): void;
  /**
   * Count one request against `key` and answer how many it has made in this
   * window, this one included — for a caller that treats the first request
   * of a window differently from the rest (#883).
   */
  take(key: string): number;
  /** Forget every key whose window has ended. */
  sweep(): void;
  /** How many keys are held now. */
  readonly size: number;
}

/**
 * One limiter, for {@link RateLimiters.make} alone. Not exported (#4469): a
 * limiter made anywhere but in a set is swept by nothing, so there is no other
 * way to make one, under any name an import could give it.
 */
function createRateLimiter(rate: RateLimit, now: () => number): RateLimiter {
  let window = Number.NaN;
  let counts = new Map<string, number>();
  /** The counts of the current window, dropped when the window they were taken in has ended. */
  function current(): Map<string, number> {
    const at = Math.floor(now() / rate.windowMs);
    if (at !== window) {
      window = at;
      counts = new Map();
    }
    return counts;
  }
  function take(key: string): number {
    const held = current();
    const next = (held.get(key) ?? 0) + 1;
    held.set(key, next);
    return next;
  }
  return {
    allow: (key) => take(key) <= rate.limit,
    peek: (key) => (current().get(key) ?? 0) < rate.limit,
    count: (key) => {
      take(key);
    },
    take,
    sweep: () => {
      current();
    },
    get size() {
      return counts.size;
    },
  };
}

/**
 * Every limiter one owner makes, each registered with the sweep AS IT IS MADE
 * (#4300): a limiter has no way into the owner but {@link RateLimiters.make},
 * so none can be left out of {@link RateLimiters.sweep}, {@link
 * RateLimiters.size} or {@link RateLimiters.periodMs}. A hand-kept list beside
 * the limiters let a limiter missing from it go unswept and uncounted, and
 * every test stayed green: a key it held — an address, among them — would
 * outlive its window.
 *
 * Since #4469 a set is the only way to make a limiter anywhere in the
 * instance: `createRateLimiter` is not exported, and `rate-limits.test.ts`
 * starts an instance and reads every limiter made in it emptied by its sweep.
 */
export interface RateLimiters {
  /**
   * A new limiter, swept with the rest. Made while its owner is built, never
   * per request: a limiter made later would miss the period its owner has
   * already read, and each request would add one to the set for good.
   *
   * Kept, not only said (#4477's review): it throws once {@link periodMs} has
   * been read, since a set's sweep is armed on the period read then. Every
   * maker in the instance makes its limiters before it reads the period.
   */
  make(rate: RateLimit): RateLimiter;
  /** Forget every key whose window has ended, in every limiter made here. */
  sweep(): void;
  /** How many keys every limiter made here holds now. */
  readonly size: number;
  /** {@link sweepPeriodMs} of every limiter made here. Seals the set: no {@link make} after it. */
  periodMs(): number;
}

export function createRateLimiters(now: () => number): RateLimiters {
  const made: { readonly limiter: RateLimiter; readonly rate: RateLimit }[] = [];
  let sealed = false;
  return {
    make: (rate) => {
      if (sealed) {
        throw new Error('a rate limiter was made after its set’s sweep period was read');
      }
      const limiter = createRateLimiter(rate, now);
      made.push({ limiter, rate });
      return limiter;
    },
    sweep: () => {
      for (const { limiter } of made) limiter.sweep();
    },
    get size() {
      return made.reduce((held, { limiter }) => held + limiter.size, 0);
    },
    periodMs: () => {
      sealed = true;
      return sweepPeriodMs(made.map(({ rate }) => rate));
    },
  };
}

/**
 * The period a sweep has to run on for every one of `rates` to be swept at the
 * end of each of its windows: their greatest common divisor, since each
 * window's boundaries are multiples of its own length.
 */
export function sweepPeriodMs(rates: readonly RateLimit[]): number {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  return rates.reduce((period, rate) => gcd(rate.windowMs, period), 0);
}

/**
 * The key a per-address limit counts a client under (#775): an IPv4 address
 * as it is, and an IPv6 address by its first 64 bits, because one subscriber is
 * routinely handed a whole /64 and could otherwise take a fresh address for
 * every request. An IPv4 address written as IPv6 (`::ffff:192.0.2.1`) is
 * counted as the IPv4 address it is. Anything else is counted as it is.
 *
 * ⚠️ **It can still be varied**, and #775 asks for that to be said plainly: a
 * client with many IPv4 addresses, or more than one /64 (a /48 is a common
 * allocation), gets an allowance for each. What makes an identity cost
 * something is approval-required registration, not this limit; this limit
 * bounds how fast one address can fill the approval queue.
 */
export function addressKey(address: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped !== null) return mapped[1] as string;
  if (!address.includes(':')) return address;
  const [head = '', tail = ''] = address.toLowerCase().split('%')[0]!.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === '' ? [] : tail.split(':');
  const groups = address.includes('::')
    ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
    : left;
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/** The one bucket every request whose client address is not known is counted in (#3744). */
export const UNKNOWN_ADDRESS_KEY = 'unknown';

/**
 * The key a per-address limit counts a request under: {@link addressKey} of
 * its client address, or {@link UNKNOWN_ADDRESS_KEY} when the adapter did not
 * know the address.
 *
 * ⚠️ **The rule (#3744): no per-address limit skips a request because its
 * address is unknown.** Every such request is counted, in one shared bucket.
 * Until #3744 the challenge, the email-recovery request and the room join let
 * a request with no address through their per-address limit (#861's review
 * chose that, so that clients with no address would not block each other),
 * and a reviewer who remembers that is reading the old file. The trade is
 * stated in `docs/moderation.md` §"A request whose address is unknown": an
 * adapter that cannot tell addresses apart refuses past one address's
 * allowance, rather than letting an unbounded number of requests through.
 * The Node adapter knows the address of every request whose socket is still
 * open (`node-listener.ts`), so on it the bucket holds next to nothing.
 */
export function clientKey(address: string | null): string {
  return address === null ? UNKNOWN_ADDRESS_KEY : addressKey(address);
}
