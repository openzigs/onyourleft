// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike S1's read-back of the probe log (#1753). THROWAWAY, never merged.
 *
 * Pure, so that the numbers the spike reports rest on a function a test has
 * seen fail, not on a reading of a console.
 */

export type ProbeKind =
  'boot' | 'notify' | 'tick' | 'visibility' | 'pagehide' | 'pageshow' | 'freeze' | 'resume';

export interface ProbeEvent {
  readonly kind: ProbeKind;
  /** `Date.now()` when the row was made. */
  readonly ms: number;
  /** `performance.now()` when the row was made: restarts at a `boot`. */
  readonly perf: number;
  readonly detail?: string;
}

/** A stretch of the window with no row of one kind in it. */
export interface Gap {
  readonly fromMs: number;
  readonly toMs: number;
  readonly lengthMs: number;
}

export interface ProbeSummary {
  readonly fromMs: number;
  readonly toMs: number;
  readonly notifies: number;
  readonly ticks: number;
  /** Each `boot` row inside the window: a reload, which in a locked run is a WebContent kill. */
  readonly boots: readonly number[];
  /** Every gap between notifications longer than {@link GAP_MS}, window edges included. */
  readonly notifyGaps: readonly Gap[];
  /** The same for the 1 s tick: when JS itself was not running. */
  readonly tickGaps: readonly Gap[];
  /** Notifications per ten-minute bucket from `fromMs`: where the losses fall. */
  readonly perTenMinutes: readonly number[];
  readonly lifecycle: readonly {
    readonly kind: ProbeKind;
    readonly ms: number;
    readonly detail?: string;
  }[];
}

/** A gap shorter than this is a heart-rate strap's ordinary spacing, not a loss. */
export const GAP_MS = 3000;

const TEN_MINUTES_MS = 600_000;

function gaps(instants: readonly number[], fromMs: number, toMs: number): Gap[] {
  const out: Gap[] = [];
  let previous = fromMs;
  for (const at of [...instants, toMs]) {
    if (at - previous > GAP_MS) {
      out.push({ fromMs: previous, toMs: at, lengthMs: at - previous });
    }
    previous = at;
  }
  return out;
}

/** Summarises the rows in `[fromMs, toMs)`. */
export function summarise(
  events: readonly ProbeEvent[],
  fromMs: number,
  toMs: number,
): ProbeSummary {
  const inWindow = events
    .filter((event) => event.ms >= fromMs && event.ms < toMs)
    .toSorted((a, b) => a.ms - b.ms);
  const at = (kind: ProbeKind): number[] =>
    inWindow.filter((event) => event.kind === kind).map((event) => event.ms);
  const notifies = at('notify');
  const ticks = at('tick');
  const end = Math.min(toMs, Math.max(fromMs, ...inWindow.map((event) => event.ms)));
  const buckets = new Array<number>(Math.max(1, Math.ceil((end - fromMs) / TEN_MINUTES_MS))).fill(
    0,
  );
  for (const instant of notifies) {
    const bucket = Math.min(buckets.length - 1, Math.floor((instant - fromMs) / TEN_MINUTES_MS));
    buckets[bucket] = (buckets[bucket] ?? 0) + 1;
  }
  return {
    fromMs,
    toMs,
    notifies: notifies.length,
    ticks: ticks.length,
    boots: at('boot'),
    notifyGaps: gaps(notifies, fromMs, end),
    tickGaps: gaps(ticks, fromMs, end),
    perTenMinutes: buckets,
    lifecycle: inWindow
      .filter((event) => event.kind !== 'notify' && event.kind !== 'tick')
      .map((event) => ({
        kind: event.kind,
        ms: event.ms,
        ...(event.detail === undefined ? {} : { detail: event.detail }),
      })),
  };
}
