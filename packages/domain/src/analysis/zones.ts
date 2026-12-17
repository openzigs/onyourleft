// SPDX-License-Identifier: Apache-2.0

/**
 * Training zones, and how long a ride spent in each.
 *
 * #78 calls zones *"the simplest analysis feature and the one most likely to be
 * quietly wrong at the boundaries"*, which is the whole reason this file states
 * two rules in words before it computes anything.
 *
 * ## Rule 1 — the boundary is inclusive below, exclusive above
 *
 * A zone covers `[lower, upper)`. A sample exactly on a boundary lands in the
 * **upper** of the two zones it touches, and the top zone has no upper bound at
 * all.
 *
 * Either convention works; what does not work is leaving it implicit. With no
 * stated rule, a sample on a boundary either lands in both zones — and the
 * totals sum to more than the ride — or in neither, and they sum to less. #78:
 * *"an untested boundary rule is how time-in-zone totals fail to sum to ride
 * duration."* {@link zoneOf} is total over every finite value ≥ 0 precisely so
 * that neither can happen.
 *
 * ## Rule 2 — a gap is not zone one
 *
 * A sample the sensor never reported is excluded from every zone. It is the
 * same invariant `recording/channels.ts` states and `analysis/power-duration.ts`
 * applies: **a gap is `undefined`, never a sentinel and never zero.** Assigning
 * it to the bottom zone would turn a dead sensor into an hour of recovery
 * riding, which reads as data and is not.
 *
 * ## ⚠️ What time in zone sums to, and what it does not
 *
 * #78 asks that *"time in zone across all zones sums to the ride's moving
 * time"*. It does — **on a ride where the channel reported for every moving
 * second**, which is what its fixture builds and what {@link timeInZones}
 * guarantees by construction.
 *
 * On real data the two can differ, in **both** directions, and pretending
 * otherwise is how a number goes quietly wrong:
 *
 * - A sensor dropout means fewer covered seconds than moving seconds.
 * - An ERG trainer holds a power target while the rider is off the bike, so a
 *   *paused* second can carry a reading — `channels.ts` records that a recorder
 *   fed only power auto-pauses for exactly this reason.
 *
 * So {@link timeInZones} reports {@link TimeInZones.covered} beside the
 * per-zone totals, and a caller comparing it with the ride's moving time can
 * say "this ride is 94% covered" rather than showing a total that is short by
 * an unexplained six per cent. The sum of the per-zone entries **always**
 * equals `covered`; that is the invariant this file actually enforces, and the
 * one a test can assert without knowing anything about the ride.
 *
 * ## Naming
 *
 * The zone names below are ordinary descriptors of physiological intensity —
 * "endurance", "tempo", "threshold" — in general use across the training
 * literature. #76 flags that the common names for *its* metrics are reported to
 * be registered trademarks; those are metric names, none of which appears here,
 * and the register check for them remains #76's. The fractions are published
 * numbers, and a number is not copyrightable (docs/agents/scope-and-ip.md §6).
 */

import {
  beatsPerMinute,
  seconds,
  watts,
  type BeatsPerMinute,
  type Seconds,
  type Watts,
} from '../quantities';

/** Which channel a zone set reads. */
export type ZoneBasis = 'power' | 'heartRate';

export interface Zone {
  /** 1-based, so zone 1 is the first zone rather than the second. */
  readonly index: number;
  /** A descriptor, not a number, so a chart can label rather than colour. */
  readonly name: string;
  /** Inclusive. Zone 1's lower bound is always 0. */
  readonly lower: number;
  /** Exclusive. `undefined` in the top zone, which is open above. */
  readonly upper: number | undefined;
}

/**
 * Lower bounds as fractions of threshold power, inclusive.
 *
 * Seven zones, the division the cycling training literature settles on. The
 * first is 0 because a zone set that does not start at zero cannot classify a
 * coasting rider, and a coasting rider is not a gap.
 */
export const POWER_ZONE_LOWER_FRACTIONS: readonly number[] = [
  0, 0.56, 0.76, 0.91, 1.06, 1.21, 1.51,
];

export const POWER_ZONE_NAMES: readonly string[] = [
  'Recovery',
  'Endurance',
  'Tempo',
  'Threshold',
  'VO₂',
  'Anaerobic',
  'Sprint',
];

/**
 * Sweet spot, as fractions of threshold power: **0.88 to 0.94**, both ends
 * inclusive — the band the training literature writes it as (#2295's survey).
 *
 * ⚠️ **A band, not an eighth zone.** It straddles the boundary between Tempo
 * and Threshold at 0.91, and neither of its ends is in
 * {@link POWER_ZONE_LOWER_FRACTIONS}, so no zone or pair of zones can say it
 * without also admitting a tempo or a threshold set. Spike 0038 §5.2 (R-3)
 * found that and proposed this: one named constant beside the zone tables,
 * stated once and cited, which the built-in library's category check reads
 * (`workout/library/catalogue.test.ts`). It classifies nothing, and no
 * trainer target is computed from it.
 */
export const SWEET_SPOT_FRACTIONS: { readonly lower: number; readonly upper: number } = {
  lower: 0.88,
  upper: 0.94,
};

/**
 * Lower bounds as fractions of threshold heart rate, inclusive.
 *
 * Five zones rather than seven, and that is not an oversight: heart rate does
 * not resolve the short, hard efforts the top power zones distinguish. It lags
 * an effort by tens of seconds and saturates, so a sprint and a VO₂ interval
 * look alike in it. Reporting seven heart-rate zones would be claiming a
 * resolution the signal does not have.
 */
export const HEART_RATE_ZONE_LOWER_FRACTIONS: readonly number[] = [0, 0.81, 0.9, 0.94, 1.0];

export const HEART_RATE_ZONE_NAMES: readonly string[] = [
  'Recovery',
  'Endurance',
  'Tempo',
  'Threshold',
  'Maximal',
];

function zonesFrom(
  threshold: number,
  fractions: readonly number[],
  names: readonly string[],
): readonly Zone[] {
  return fractions.map((fraction, index) => ({
    index: index + 1,
    // The names table is the same length as the fractions table, asserted by a
    // test, so this cannot be undefined in practice — but a `?? ` here would
    // hide a mismatch rather than surface it, so the test is the guard.
    name: names[index] ?? `Zone ${String(index + 1)}`,
    lower: fraction * threshold,
    upper: index + 1 < fractions.length ? (fractions[index + 1] ?? 0) * threshold : undefined,
  }));
}

/** Zone boundaries from one threshold. @see zoneOf */
export function powerZones(threshold: Watts): readonly Zone[] {
  return zonesFrom(threshold, POWER_ZONE_LOWER_FRACTIONS, POWER_ZONE_NAMES);
}

/** @see powerZones */
export function heartRateZones(threshold: BeatsPerMinute): readonly Zone[] {
  return zonesFrom(threshold, HEART_RATE_ZONE_LOWER_FRACTIONS, HEART_RATE_ZONE_NAMES);
}

/**
 * The zone a reading falls in — inclusive below, exclusive above.
 *
 * Total over every finite value ≥ 0, which is what makes the per-zone totals
 * sum to the covered time exactly rather than approximately.
 */
export function zoneOf(zones: readonly Zone[], value: number): Zone | undefined {
  if (!Number.isFinite(value) || value < 0) {
    return undefined;
  }
  for (const zone of zones) {
    if (value >= zone.lower && (zone.upper === undefined || value < zone.upper)) {
      return zone;
    }
  }
  return undefined;
}

export interface TimeInZones {
  /** Seconds in each zone, indexed as the zone list was ordered. */
  readonly perZone: readonly Seconds[];
  /**
   * The total the per-zone entries sum to: how long the channel actually
   * reported.
   *
   * Compare it with the ride's moving time to say how much of the ride the
   * chart is describing. See the file comment on why the two are not the same
   * number.
   */
  readonly covered: Seconds;
}

/**
 * How long a ride spent in each zone.
 *
 * `samples` is a 1 Hz-or-other fixed-interval series with `undefined` at every
 * instant the sensor said nothing; `sampleInterval` is what one sample is worth
 * in seconds, taken from the stream rather than assumed, so a stream stored at
 * anything other than 1 Hz does not silently report the wrong durations.
 */
export function timeInZones(
  zones: readonly Zone[],
  samples: readonly (number | undefined)[],
  sampleInterval: Seconds,
): TimeInZones {
  const fold = new TimeInZonesFold(zones, sampleInterval);
  for (const sample of samples) fold.add(sample);
  return fold.time;
}

/**
 * {@link timeInZones}, one sample at a time — #2283: the ride HUD's time in
 * each zone, counted as the recording grows rather than from its first sample
 * again every second. {@link timeInZones} is this over a whole channel, so the
 * two cannot disagree.
 */
export class TimeInZonesFold {
  #perZone: number[];
  #covered = 0;

  readonly zones: readonly Zone[];
  readonly sampleInterval: Seconds;

  constructor(zones: readonly Zone[], sampleInterval: Seconds) {
    this.zones = zones;
    this.sampleInterval = sampleInterval;
    this.#perZone = new Array<number>(zones.length).fill(0);
  }

  /** The next sample's reading, or `undefined` for none. */
  add(sample: number | undefined): void {
    if (sample === undefined) {
      return;
    }
    const zone = zoneOf(this.zones, sample);
    if (zone === undefined) {
      // A reading no zone claims — negative, or not finite. Excluded rather
      // than forced into zone one, on the same reasoning as a gap: it is not a
      // measurement of an intensity.
      return;
    }
    const slot = zone.index - 1;
    // `?? 0` is unreachable — `perZone` was filled to `zones.length` and
    // `zone.index` is 1-based within it — but the index signature does not know
    // that, and a non-null assertion would hide a real bug if the invariant
    // ever broke. The test that walks every zone is what proves it holds.
    this.#perZone[slot] = (this.#perZone[slot] ?? 0) + this.sampleInterval;
    this.#covered += this.sampleInterval;
  }

  /** What {@link timeInZones} gives for the samples added so far. */
  get time(): TimeInZones {
    return {
      perZone: this.#perZone.map((total) => seconds(total)),
      covered: seconds(this.#covered),
    };
  }

  /** Another fold that has had the same samples, and goes on alone. */
  copy(): TimeInZonesFold {
    const next = new TimeInZonesFold(this.zones, this.sampleInterval);
    next.#perZone = [...this.#perZone];
    next.#covered = this.#covered;
    return next;
  }
}

/** The threshold defaults a new athlete starts from. @see AthleteRecord */
export const DEFAULT_THRESHOLD_POWER: Watts = watts(200);
export const DEFAULT_THRESHOLD_HEART_RATE: BeatsPerMinute = beatsPerMinute(160);

/**
 * The highest threshold power this program saves or rides against.
 *
 * ⚠️ **A plausibility bound on a number that sets trainer resistance**, in the
 * manner of `workout/workout.ts` §`MAXIMUM_SHARE` and
 * `workout/library/starting-point.ts` §`STARTING_POINT_TYPED_MAXIMUM`. Every
 * ERG target of a workout is a share of this number, so it is held to what a
 * rider can actually have.
 *
 * 600 W, for two reasons:
 *
 * - **It is above any rider's real threshold.** The strongest riders hold
 *   between 450 W and a little over 500 W for an hour; 600 W leaves room for
 *   the heaviest of them and refuses nobody who can ride to it.
 * - **Its ERG ceiling stays under the device cap.** `ergCeiling` allows
 *   `MAXIMUM_SHARE` (3) of a threshold, and 3 × 600 W is 1800 W, below the
 *   2000 W the trainer client refuses to write at all
 *   (`fitness-machine.ts` §`MAX_PLAUSIBLE_TARGET_POWER_WATTS`), so the per-ride
 *   ceiling is always the tighter of the two. A test in `erg-writer.test.ts`
 *   holds that.
 *
 * A number above it is refused rather than clamped, so the rider is told and
 * types again; a workout is not started against one (`apps/web` §`session.ts`).
 */
export const THRESHOLD_POWER_MAXIMUM: Watts = watts(600);

/**
 * A stored threshold power as this program uses it: `undefined` when there is
 * none, **and when it is above {@link THRESHOLD_POWER_MAXIMUM}**, not above
 * zero, or not a number at all.
 *
 * A row saved before the maximum existed may hold such a number. The store
 * keeps it as it is (`packages/store` reads faithfully, so nothing on disk is
 * lost and an export still carries it), and every reader that sets zones or
 * trainer targets reads it through this, so it counts as not set and the
 * default is assumed in its place.
 */
export function usableThresholdPower(power: Watts | undefined): Watts | undefined {
  // Written so that NaN fails it too: every comparison with NaN is false.
  return power !== undefined && power > 0 && power <= THRESHOLD_POWER_MAXIMUM ? power : undefined;
}
