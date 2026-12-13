// SPDX-License-Identifier: Apache-2.0

/**
 * A threshold estimate from a completed threshold test — #2303, under the
 * library epic #2295.
 *
 * Two published protocols, and the arithmetic every surveyed app uses on them:
 *
 * - **A ramp test**: the estimate is **0.75 × the best one-minute average
 *   power** ridden during the ramp.
 * - **A 20-minute test**: the estimate is **0.95 × the twenty-minute average
 *   power** of the effort.
 *
 * ⚠️ **These multipliers are conventions from the training literature, not
 * this project's claim of accuracy**, and a screen that offers the estimate
 * says so (#2307). They are written down once, in {@link THRESHOLD_TEST_RULES},
 * so that a screen quoting them and this function computing with them cannot
 * disagree.
 *
 * ## A gap is never zero, and a short one is allowed — D3
 *
 * A missing second is never scored as zero watts (`zones.ts` Rule 2) and is
 * never filled in. Since Owner decision D3 (2026-12-06, #3835) a window need
 * not be whole to give an estimate:
 *
 * 1. **A short gap.** A window with at least {@link PRESENT_SHARE_NEEDED} of
 *    its seconds present (55 of a ramp's 60; 1100 of the 20-minute test's
 *    1200) gives an estimate from the mean of **the present seconds only**.
 *    The estimate says how many it was made from (`presentSeconds`), so a
 *    screen can say "from 57 of 60 seconds".
 * 2. **A bigger gap where the effort peaked.** The effort peaks in its last
 *    window — a ramp's last minute, a 20-minute test's whole effort. When that
 *    window has fewer seconds present than rule 1 needs there is no estimate,
 *    whatever the earlier windows hold: an earlier, easier minute would be a
 *    headline number about the warm-up end of the ramp. A ramp instead gets a
 *    `salvage`, from the best **whole** minute recorded (`power-duration.ts`
 *    §`bestMeanPower`, whose gap rule is that a window not entirely covered
 *    yields nothing), which a screen calls probably low and never shows as
 *    the headline. A 20-minute test has no second window, so no salvage.
 * 3. **No estimate.** The refusal names the window whose gap refused it
 *    (`peakWindow`), so the app can say which kind of gap it was: the app
 *    paused, or the sensor gone quiet.
 *
 * ## Refuse an unfinished test, rather than guess from it
 *
 * A recording that did not ride the test's minimum — a ramp abandoned in its
 * warm-up, a 20-minute effort stopped at ten — gets a refusal with a sentence
 * saying why, and **no number**. An estimate from half a test is a number a
 * rider would accept and train against, and nothing on the screen could tell
 * them it was half a test.
 *
 * ## Naming
 *
 * This is a **threshold estimate** of **threshold power**, the project's
 * wording (ADR 0048 D-12). It uses none of the load-metric marks
 * (`docs/agents/scope-and-ip.md` §6), and its output is checked for them.
 *
 * ## The range is a pick
 *
 * Since #3679 an estimate carries a range, because each multiplier is an
 * average across riders and one rider can sit well away from it. The bounds
 * are **picks**, approved as picks by the owner on 2026-12-03 (#3676 question
 * 8) and to be revisited after the owner's own test ride. The evidence each
 * one leans on is from the epic's research (#3675):
 *
 * - **Ramp, 0.70 to 0.80 of the best minute.** No peer-reviewed validation of
 *   the 0.75 was found. Coaches put one rider's real ratio between about 0.72
 *   and 0.82; peak power in a ramp moves with its step size and length (PMID
 *   34993576). The range is a little wider than the coaches' at the bottom and
 *   a little narrower at the top, because a ramp that reads high is the
 *   costlier error (a threshold set too high).
 * - **20-minute, 0.90 to 0.97 of the average.** Power at maximal lactate
 *   steady state was 88.5 % ± 4.8 % of the 20-minute average in one group
 *   (Inglis et al. 2020), 0.91 fitted better in another (PMID 31714462), and
 *   the estimate read 6.5 % low in recreational riders against lactate
 *   threshold (PMID 29745765), which is what the 0.97 allows for.
 *
 * ⚠️ **The range is not a confidence interval**, and no string may call it
 * one; nor may any string call the estimate validated or accurate (ADR 0030
 * R6). It is the span of multipliers the evidence above makes plausible,
 * applied to the same best average. It is rounded **outward** — the low bound
 * down, the high bound up — so it never looks narrower than it is.
 *
 * ## "At least", and steps the wrong size
 *
 * - A ramp ridden to its last written step (`reachedTop`) never found the
 *   rider's limit: the best minute is a floor on what they could do. Its
 *   result is `'at-least'`, with the same number and low bound and no high
 *   bound. A 20-minute test has no top, so the flag is ignored for one.
 * - The ramp's 0.75 goes with steps of about 6 % of threshold. Ridden from a
 *   number far from the rider's real threshold, the steps (`stepWatts`) are a
 *   much smaller or larger share of the estimate than that, and peak power
 *   moves with step size (PMID 34993576): under
 *   {@link RAMP_STEP_SHARE_SMALL} the estimate probably reads low
 *   (`'steps-small'`), over {@link RAMP_STEP_SHARE_LARGE} probably high
 *   (`'steps-large'`).
 *
 * ## A refusal a screen can act on
 *
 * Every refusal keeps its sentence and gains a {@link RefusalWhy} code and the
 * seconds of the effort that were ridden, so a screen can branch on why
 * without reading the sentence.
 */

import { watts, type Watts } from '../quantities';

import { bestMeanPower, type PowerSeries } from './power-duration';

/** Which threshold test a recording is of. */
export type ThresholdTestKind = 'ramp' | 'twenty-minute';

/** How one kind of test turns a recording into an estimate. */
export interface ThresholdTestRule {
  /** The window whose best average power the estimate is taken from, in seconds. */
  readonly windowSeconds: number;
  /** The share of that average the estimate is: a convention, not a measurement. */
  readonly multiplier: number;
  /**
   * The least of the test's effort, in seconds, that a recording must hold
   * before any estimate is made from it.
   */
  readonly minimumSeconds: number;
  /** The share of the basis the range runs from: a pick, with its evidence in the note. */
  readonly rangeLow: number;
  /** The share of the basis the range runs to: a pick, with its evidence in the note. */
  readonly rangeHigh: number;
}

/**
 * The two tests' rules.
 *
 * - **Ramp**: the best minute, × 0.75; at least **three steps** of the ramp
 *   ridden. Its first steps sit well under threshold, so a ramp given up in
 *   its first three minutes says only that its starting targets were too hard
 *   for the threshold it was ridden against, and an estimate from them would
 *   be a number about the warm-up.
 * - **Twenty-minute**: the twenty-minute average, × 0.95; the **whole twenty
 *   minutes** ridden, because the protocol is an average over exactly that.
 */
export const THRESHOLD_TEST_RULES: Readonly<Record<ThresholdTestKind, ThresholdTestRule>> = {
  ramp: { windowSeconds: 60, multiplier: 0.75, minimumSeconds: 180, rangeLow: 0.7, rangeHigh: 0.8 },
  'twenty-minute': {
    windowSeconds: 1200,
    multiplier: 0.95,
    minimumSeconds: 1200,
    rangeLow: 0.9,
    rangeHigh: 0.97,
  },
};

/**
 * D3: the share of a window's seconds that must hold power for an estimate to
 * be made from it — 55 of 60. The same proportion for both tests.
 */
export const PRESENT_SHARE_NEEDED = 55 / 60;

/** The seconds of a `windowSeconds` window that must be present: 55 of 60, 1100 of 1200. */
export function presentSecondsNeeded(windowSeconds: number): number {
  return Math.ceil(windowSeconds * PRESENT_SHARE_NEEDED - DUST);
}

/** Of the estimate: a ramp step smaller than this share gives `'steps-small'`. */
export const RAMP_STEP_SHARE_SMALL = 0.045;
/** Of the estimate: a ramp step larger than this share gives `'steps-large'`. */
export const RAMP_STEP_SHARE_LARGE = 0.08;

/** A test as it was ridden. */
export interface ThresholdTestRecording {
  /**
   * Power at 1 Hz from the workout's start, with `undefined` where no power
   * was reported (`power-duration.ts`'s series, and its sampling rule).
   */
  readonly power: PowerSeries;
  /** Where the test's effort began, in seconds from the workout's start. */
  readonly effortStartsAt: number;
  /**
   * Where it ended, in the same seconds: its written end, or the stall, the
   * rider's *I'm done* or the stop that ended it sooner. Nothing after it is
   * the test, so a cool-down sprint can never become a best minute.
   */
  readonly effortEndsAt: number;
  /** Ramp only: the effort ran to its last written step, with no stall and no stop. */
  readonly reachedTop?: boolean | undefined;
  /** Ramp only: what each step added, in watts, as it was ridden. */
  readonly stepWatts?: number | undefined;
}

/** Why an estimate may read off: the ramp's steps were small or large for this rider. */
export type EstimateCaveat = 'steps-small' | 'steps-large';

/** Why no estimate was made, for a screen to branch on. */
export type RefusalWhy = 'effort-not-reached' | 'effort-too-short' | 'power-dropout' | 'no-power';

/** An estimate, or a refusal to make one. */
export type ThresholdEstimate =
  | {
      /**
       * `'at-least'` for a ramp ridden to its top: the number is a floor on
       * the rider's threshold, not a result.
       */
      readonly kind: 'estimate' | 'at-least';
      /** The estimate, in whole watts: what a rider would set their threshold to. */
      readonly thresholdPower: Watts;
      /** The best average it was taken from, over {@link windowSeconds}. */
      readonly basis: Watts;
      readonly windowSeconds: number;
      readonly multiplier: number;
      /**
       * Whole watts, rounded outward; `low <= thresholdPower <= high`. For
       * `'at-least'`, `high` is undefined. Not a confidence interval.
       */
      readonly range: { readonly low: Watts; readonly high: Watts | undefined };
      readonly caveats: readonly EstimateCaveat[];
      /**
       * D3: the seconds of the {@link windowSeconds} window that held power,
       * and that {@link basis} is the mean of. Fewer than the window when the
       * estimate was made with a short gap.
       */
      readonly presentSeconds: number;
    }
  | {
      readonly kind: 'refused';
      readonly why: RefusalWhy;
      /** Whole seconds of the effort that the recording holds. */
      readonly riddenSeconds: number;
      readonly reason: string;
      /**
       * `'power-dropout'` only: the window the effort peaked in, whose gap
       * refused it, as sample indices `[from, to)` of the recording's series.
       */
      readonly peakWindow?: { readonly from: number; readonly to: number } | undefined;
      /**
       * `'power-dropout'` on a ramp only, where a whole minute was recorded:
       * the estimate from the best whole minute. Probably low, because the
       * minute the effort peaked in is not among them. Never a headline.
       */
      readonly salvage?: Salvage | undefined;
    };

/** D3 rule 2: a probably-low figure from the best whole window recorded. */
export interface Salvage {
  /** The multiplier × {@link basis}, in whole watts. */
  readonly thresholdPower: Watts;
  /** The best whole window's average. */
  readonly basis: Watts;
  readonly windowSeconds: number;
}

/**
 * Estimate threshold power from a threshold test's recording.
 *
 * Total: it returns an estimate or a refusal, and never throws on a recording
 * — a short one, an empty one or one of nothing but gaps is a refusal.
 */
export function estimateThreshold(
  test: ThresholdTestKind,
  recording: ThresholdTestRecording,
): ThresholdEstimate {
  const rule = THRESHOLD_TEST_RULES[test];
  // Whole seconds of the effort only: sample `i` is the second [i, i + 1), so
  // the first is the one at or after the start and the last ends by the end.
  const first = Math.max(0, Math.ceil(recording.effortStartsAt));
  const last = Math.min(recording.power.length, Math.floor(recording.effortEndsAt));
  const ridden = Math.max(0, last - first);

  if (!(ridden >= rule.minimumSeconds)) {
    return {
      kind: 'refused',
      why: ridden === 0 ? 'effort-not-reached' : 'effort-too-short',
      riddenSeconds: ridden,
      reason: unfinished(test, rule, ridden),
    };
  }

  const effort = recording.power.slice(first, last);
  const need = presentSecondsNeeded(rule.windowSeconds);
  // D3 rule 2: the effort peaks in its last window, and that window decides.
  const peakFrom = effort.length - rule.windowSeconds;
  if (presentIn(effort, peakFrom, effort.length) < need) {
    const salvage = test === 'ramp' ? salvageOf(effort, rule) : undefined;
    return {
      kind: 'refused',
      why: 'power-dropout',
      riddenSeconds: ridden,
      reason:
        `The ${windowText(rule.windowSeconds)} stretch where the test peaked has power in fewer ` +
        `than ${String(need)} of its ${String(rule.windowSeconds)} seconds, so no estimate is ` +
        'made: a dropout is never counted as zero watts.',
      peakWindow: { from: first + peakFrom, to: last },
      ...(salvage === undefined ? {} : { salvage }),
    };
  }
  // The peak window qualifies, so some window does and `found` is defined.
  const found = bestPresentMean(effort, rule.windowSeconds, need);
  const best = found?.mean ?? 0;
  if (best <= 0) {
    return {
      kind: 'refused',
      why: 'no-power',
      riddenSeconds: ridden,
      reason: 'No power above zero was recorded during the test, so no estimate is made.',
    };
  }

  const thresholdPower = watts(Math.round(best * rule.multiplier));
  const atLeast = test === 'ramp' && recording.reachedTop === true;
  return {
    kind: atLeast ? 'at-least' : 'estimate',
    thresholdPower,
    basis: watts(best),
    windowSeconds: rule.windowSeconds,
    multiplier: rule.multiplier,
    range: {
      low: watts(outwardDown(best * rule.rangeLow)),
      high: atLeast ? undefined : watts(outwardUp(best * rule.rangeHigh)),
    },
    caveats: test === 'ramp' ? stepCaveats(recording.stepWatts, thresholdPower) : [],
    presentSeconds: found?.present ?? rule.windowSeconds,
  };
}

/** How many samples of `series[from, to)` hold power. */
function presentIn(series: PowerSeries, from: number, to: number): number {
  let count = 0;
  for (let index = Math.max(0, from); index < to; index += 1) {
    if (series[index] !== undefined) count += 1;
  }
  return count;
}

/**
 * D3 rule 1: the best mean of the PRESENT seconds of any `windowSeconds`
 * window with at least `need` of them present, and how many that was. A
 * missing second is left out of the mean, never counted as zero. One pass,
 * with a rolling sum and count, as `bestMeanPower` keeps.
 */
function bestPresentMean(
  series: PowerSeries,
  windowSeconds: number,
  need: number,
): { readonly mean: number; readonly present: number } | undefined {
  let best: { mean: number; present: number } | undefined;
  let sum = 0;
  let present = 0;
  for (let index = 0; index < series.length; index += 1) {
    const sample = series[index];
    if (sample !== undefined) {
      sum += sample;
      present += 1;
    }
    const leaving = index - windowSeconds;
    const gone = leaving >= 0 ? series[leaving] : undefined;
    if (gone !== undefined) {
      sum -= gone;
      present -= 1;
    }
    if (leaving + 1 >= 0 && present >= need) {
      const mean = sum / present;
      if (best === undefined || mean > best.mean) best = { mean, present };
    }
  }
  return best;
}

/** D3 rule 2: the probably-low figure from the best whole window, if one was recorded. */
function salvageOf(effort: PowerSeries, rule: ThresholdTestRule): Salvage | undefined {
  const whole = bestMeanPower(effort, rule.windowSeconds);
  if (whole === undefined || whole <= 0) return undefined;
  return {
    thresholdPower: watts(Math.round(whole * rule.multiplier)),
    basis: whole,
    windowSeconds: rule.windowSeconds,
  };
}

/**
 * The ramp's caveats: none without a step size, and none at a boundary.
 * A step that is not a finite number compares false both ways, so it gives none.
 */
function stepCaveats(stepWatts: number | undefined, estimate: Watts): readonly EstimateCaveat[] {
  if (stepWatts === undefined) {
    return [];
  }
  const share = stepWatts / estimate;
  if (share < RAMP_STEP_SHARE_SMALL) {
    return ['steps-small'];
  }
  if (share > RAMP_STEP_SHARE_LARGE) {
    return ['steps-large'];
  }
  return [];
}

/**
 * Down to a whole watt, and up below. A product that is a whole number but
 * for floating-point dust (`90 × 0.7 = 62.99999999999999`) is that whole
 * number, so dust never widens the range by a watt.
 */
function outwardDown(value: number): number {
  return Math.floor(value + DUST);
}

function outwardUp(value: number): number {
  return Math.ceil(value - DUST);
}

const DUST = 1e-9;

function unfinished(test: ThresholdTestKind, rule: ThresholdTestRule, ridden: number): string {
  const had =
    ridden === 0
      ? 'none of it was ridden'
      : ridden === 1
        ? '1 second of it was ridden'
        : `${String(ridden)} seconds of it were ridden`;
  return test === 'ramp'
    ? `An estimate needs at least ${minutesText(rule.minimumSeconds)} of the ramp's steps, ` +
        `and ${had}. If its first steps were too hard, lower your threshold and ride it again.`
    : `An estimate needs the whole ${String(rule.minimumSeconds / 60)}-minute effort, and ${had}.`;
}

/** `60` → `"minute-long"`, `1200` → `"20-minute"`. */
function windowText(windowSeconds: number): string {
  return windowSeconds === 60 ? 'minute-long' : `${String(windowSeconds / 60)}-minute`;
}

function minutesText(totalSeconds: number): string {
  return `${String(totalSeconds / 60)} minutes`;
}
