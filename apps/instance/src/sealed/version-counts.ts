// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Counts of classical sealed requests by app version** (#3913, ADR 0109
 * D-7, Q4): what the owner reads to decide when phase 3 — refusing `v: 1` by
 * default — is safe.
 *
 * - **The counting period is one UTC calendar day.** At the first count of a
 *   new UTC day every count starts again from nothing, the distinct-value caps
 *   included. `docs/operating-an-instance.md` says the same.
 * - **`v: 1` requests** are counted by their frame header's `appVersion`; one
 *   with none is counted as {@link OLDER_THAN_BUILD}, which is as far as an
 *   app older than the build can be told apart. **Probes are counted apart**
 *   ({@link SealedVersionCounts.countProbe}): they carry no content and every
 *   unmarked device sends them, so they would swamp the `v: 1` counts.
 * - ⚠️ **`appVersion` is unauthenticated input**: an edge cannot change it
 *   (the AEAD covers it), but anyone may seal a probe, 30 a minute per
 *   address. So a value counts as itself only if it passes the strict grammar
 *   (`@onyourleft/domain` §`isAppVersion`: three numbers of at most four
 *   digits, no leading zero) and is one of the first
 *   {@link APP_VERSION_CAP} distinct values of the period — a cap kept
 *   SEPARATELY for probes and for `v: 1` requests. Anything else is
 *   {@link OTHER_VERSION}. A value is never refused because of this, and never
 *   logged as given: it reaches `/metrics` only as a label the grammar made.
 * - ⚠️ **A `v: 1` request is counted BEFORE its signature is checked**
 *   (#3935): the count is taken as soon as the request has opened and is told
 *   apart from a probe, so the early-refuse setting can answer it. Anyone who
 *   can seal to the instance's classical key — which it publishes — can
 *   therefore fill the period's {@link APP_VERSION_CAP} distinct `v: 1`
 *   values with versions no app has, after which a real new version counts
 *   as {@link OTHER_VERSION} until the next UTC day. The counts are a guide
 *   for the owner's phase-3 decision, never an attestation, and a cap that
 *   fills early is itself a sign to read them with care.
 */

import { isAppVersion } from '@onyourleft/domain';

/** At most this many distinct versions per period, per kind (probes, `v: 1`). */
export const APP_VERSION_CAP = 64;
/** A `v: 1` request with no `appVersion`: an app older than the build. */
export const OLDER_THAN_BUILD = 'older';
/** A value that fails the grammar, or a new value past the cap. */
export const OTHER_VERSION = 'other';

const DAY_MS = 86_400_000;

/** One kind's counts: by version, and what fell into the two buckets. */
class Tally {
  readonly counts = new Map<string, number>();

  add(label: string): void {
    this.counts.set(label, (this.counts.get(label) ?? 0) + 1);
  }

  /** The label `value` counts under: itself, or `other`, or `older` when there is none. */
  labelOf(value: unknown, missing: string): string {
    if (value === undefined) return missing;
    if (!isAppVersion(value)) return OTHER_VERSION;
    if (this.counts.has(value)) return value;
    const distinct = [...this.counts.keys()].filter(
      (key) => key !== OTHER_VERSION && key !== OLDER_THAN_BUILD,
    ).length;
    return distinct < APP_VERSION_CAP ? value : OTHER_VERSION;
  }
}

/** What `/metrics` writes: the period's start, and the two kinds' counts. */
export interface SealedVersionNumbers {
  /** The current period's start, Unix seconds (a UTC midnight). */
  readonly periodStart: number;
  readonly classical: ReadonlyMap<string, number>;
  readonly probes: ReadonlyMap<string, number>;
}

export class SealedVersionCounts {
  readonly #now: () => number;
  #day = Number.NaN;
  #classical = new Tally();
  #probes = new Tally();

  /** `now` is Unix milliseconds. */
  constructor(now: () => number) {
    this.#now = now;
  }

  /** A `v: 1` request that opened and is not a probe. */
  countClassical(appVersion: unknown): void {
    this.#roll();
    this.#classical.add(this.#classical.labelOf(appVersion, OLDER_THAN_BUILD));
  }

  /** A probe, `v: 1` or `v: 2`. Only the build sends probes, so one with no version is `other`. */
  countProbe(appVersion: unknown): void {
    this.#roll();
    this.#probes.add(this.#probes.labelOf(appVersion, OTHER_VERSION));
  }

  numbers(): SealedVersionNumbers {
    this.#roll();
    return {
      periodStart: (this.#day * DAY_MS) / 1000,
      classical: new Map(this.#classical.counts),
      probes: new Map(this.#probes.counts),
    };
  }

  /** A new UTC day starts every count, and both caps, again. */
  #roll(): void {
    const day = Math.floor(this.#now() / DAY_MS);
    if (day === this.#day) return;
    this.#day = day;
    this.#classical = new Tally();
    this.#probes = new Tally();
  }
}
