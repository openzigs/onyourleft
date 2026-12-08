// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What this device remembers about sealing post-quantum to its instance**
 * (#3913, ADR 0109 D-5): the hybrid-required mark, the probe's negative answer
 * and the serial it holds for, and the "probes only" state — and the back-off
 * a probe with no readable reply waits under.
 *
 * ## Stored with the pin, per origin
 *
 * Under its own storage key, beside the account (`sign-in.ts`
 * §`INSTANCE_ACCOUNT_STORAGE_KEY`), by ORIGIN — so:
 *
 * - **it survives an app restart** (D-5 limit 2: a device in "probes only"
 *   is still in it after the app is closed and opened);
 * - **the mark survives a re-pin of the same origin** (D-5): a card printed
 *   before the instance had a hybrid key cannot undo it, and nothing an edge
 *   can write clears it. Nothing here ever clears the mark.
 *
 * ## The back-off (D-5 limit 3)
 *
 * Probes share the instance's sessionless per-address bucket (30 a minute,
 * one bucket for every rider when the client-address header is not set), so a
 * probe with no readable reply is retried only after an exponential back-off
 * with a cap and random jitter — {@link PROBE_BACKOFF}, *the author's choice*:
 * 2 s doubling to 5 minutes, each wait drawn between half and all of it — and
 * the rider can see it and start one at once ({@link ProbeBackoff.retryNow}),
 * but not more often than every {@link PROBE_BACKOFF.manualMinimumMs}, so a
 * tap cannot get round the back-off.
 */

/** What this module needs of `localStorage`. */
interface InstanceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The storage key: one record per origin. */
export const HYBRID_STATE_STORAGE_KEY = 'oyl.instance.hybrid.v1';

/** ADR 0109 D-5 limit 3's numbers: the author's choice, minutes not hours. */
export const PROBE_BACKOFF = {
  baseMs: 2_000,
  factor: 2,
  capMs: 5 * 60_000,
  /** The least time between two of the rider's taps on "Try now". */
  manualMinimumMs: 10_000,
} as const;

/** One origin's state. */
export interface HybridState {
  /** The mark (D-5): never `v: 1` to this instance again. */
  readonly hybridRequired: boolean;
  /** The classical serial a negative probe answer was sealed to, or `undefined` for none. */
  readonly negativeSerial: number | undefined;
  /** A real request got no readable sealed reply: nothing but probes until one is read. */
  readonly probesOnly: boolean;
}

const NONE: HybridState = { hybridRequired: false, negativeSerial: undefined, probesOnly: false };

type Stored = Record<string, { h?: true; n?: number; p?: true }>;

function readAll(storage: Pick<InstanceStorage, 'getItem'>): Stored {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(HYBRID_STATE_STORAGE_KEY) ?? '{}');
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Stored)
      : {};
  } catch {
    return {};
  }
}

/** `origin`'s state, or none. A value this build did not write reads as none, the mark aside. */
export function readHybridState(
  storage: Pick<InstanceStorage, 'getItem'>,
  origin: string,
): HybridState {
  const held = readAll(storage)[origin];
  if (held === undefined) return NONE;
  return {
    hybridRequired: held.h === true,
    negativeSerial:
      typeof held.n === 'number' && Number.isSafeInteger(held.n) && held.n >= 0
        ? held.n
        : undefined,
    probesOnly: held.p === true,
  };
}

/**
 * Change `origin`'s state. ⚠️ **The mark only ever goes on**: a change that
 * says `hybridRequired: false` is ignored, so no code path can clear it.
 */
export function writeHybridState(
  storage: Pick<InstanceStorage, 'getItem' | 'setItem'>,
  origin: string,
  change: Partial<HybridState>,
): HybridState {
  const all = readAll(storage);
  const was = readHybridState(storage, origin);
  const next: HybridState = {
    hybridRequired: was.hybridRequired || change.hybridRequired === true,
    negativeSerial: 'negativeSerial' in change ? change.negativeSerial : was.negativeSerial,
    probesOnly: change.probesOnly ?? was.probesOnly,
  };
  all[origin] = {
    ...(next.hybridRequired ? { h: true } : {}),
    ...(next.negativeSerial === undefined ? {} : { n: next.negativeSerial }),
    ...(next.probesOnly ? { p: true } : {}),
  };
  storage.setItem(HYBRID_STATE_STORAGE_KEY, JSON.stringify(all));
  return next;
}

/** The back-off one instance's probes wait under. In memory: a restart may probe at once. */
export class ProbeBackoff {
  #failures = 0;
  #nextAt = 0;
  #lastManualAt = Number.NEGATIVE_INFINITY;
  readonly #random: () => number;

  constructor(random: () => number = Math.random) {
    this.#random = random;
  }

  /** Whether a probe may go now (`now`, Unix milliseconds). */
  mayProbe(now: number): boolean {
    return now >= this.#nextAt;
  }

  /** Whether the last probe went unanswered: what the rider is told about. */
  get waiting(): boolean {
    return this.#failures > 0;
  }

  /** When the next probe may go, Unix milliseconds. */
  get nextAt(): number {
    return this.#nextAt;
  }

  /** A probe got no readable reply: wait longer, up to the cap, with jitter. */
  failed(now: number): void {
    this.#failures += 1;
    const full = Math.min(
      PROBE_BACKOFF.capMs,
      PROBE_BACKOFF.baseMs * PROBE_BACKOFF.factor ** (this.#failures - 1),
    );
    this.#nextAt = now + full / 2 + this.#random() * (full / 2);
  }

  /** A probe's reply was read. */
  succeeded(): void {
    this.#failures = 0;
    this.#nextAt = 0;
  }

  /**
   * The rider's tap: a probe may go at once and the back-off starts again —
   * unless the last tap was under {@link PROBE_BACKOFF.manualMinimumMs} ago.
   */
  retryNow(now: number): boolean {
    if (now - this.#lastManualAt < PROBE_BACKOFF.manualMinimumMs) return false;
    this.#lastManualAt = now;
    this.#failures = 0;
    this.#nextAt = 0;
    return true;
  }
}

/**
 * A port's probe back-offs, ONE PER ORIGIN (#3935): a probe to one instance
 * that went unanswered must not hold back the first probe to another — after
 * the rider moves to a new instance, say — and probes to one instance share
 * its bucket there, so every call to that origin shares one back-off.
 */
export class ProbeBackoffs {
  readonly #byOrigin = new Map<string, ProbeBackoff>();
  readonly #random: (() => number) | undefined;

  constructor(random?: () => number) {
    this.#random = random;
  }

  /** `origin`'s back-off, made on first use. */
  for(origin: string): ProbeBackoff {
    let backoff = this.#byOrigin.get(origin);
    if (backoff === undefined) {
      backoff = new ProbeBackoff(this.#random);
      this.#byOrigin.set(origin, backoff);
    }
    return backoff;
  }
}

/** What the rider is told. ⚠️ Draft wording, for the owner (ADR 0109 D-5). */
export const HYBRID_TEXT = {
  /** The probe went unanswered: the app is waiting, and offers a tap. */
  waiting:
    'Waiting for your instance to answer before anything else is sent to it. The app tries again on its own; you can try now.',
  /** The tap that sends one probe at once. */
  'try-now': 'Try now',
  /** The mark is held and no post-quantum key is trusted: nothing is sent. */
  'no-hybrid-key':
    'Your instance uses post-quantum encryption, but its post-quantum key could not be checked just now, so nothing was sent. Try again in a moment; if it goes on, ask its operator.',
} as const;
