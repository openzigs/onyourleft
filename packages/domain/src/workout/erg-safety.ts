// SPDX-License-Identifier: Apache-2.0

/**
 * The ERG spiral of death, and how a player gets out of it — #14.
 *
 * > *"cadence drops, the trainer raises resistance to hold target power, which
 * > drops cadence further, until the rider stalls. A workout player that does
 * > not detect and break this loop is actively unpleasant to use. This is a
 * > functional requirement, not a polish item."*
 *
 * ## Why it happens, which is what makes it detectable
 *
 * In ERG the trainer holds power, and power is torque times cadence. When
 * cadence falls the trainer must raise torque to keep the product constant — so
 * the pedals get heavier exactly when the rider is already struggling, which
 * drops cadence again. It is positive feedback with a rider inside it, and the
 * rider loses.
 *
 * The signature is therefore **not** "cadence is low". A rider grinding at 60
 * rpm on purpose is fine and must not be interrupted. The signature is
 * **cadence falling, over several seconds, while a target is being held** —
 * a *trend*, which is why {@link assessErgCadence} takes a history rather than
 * a reading.
 *
 * ## When no cadence is heard, power (#3620)
 *
 * A trainer that omits cadence from Indoor Bike Data, with no separate
 * sensor, left the rule above with nothing to read, and so no spiral
 * protection at all. Power is the other half of the same signature: in ERG
 * the trainer holds the target until the rider can no longer turn the pedals
 * against it, and then measured power falls away. {@link assessErgPower}
 * reads that, and the trainer going quiet altogether, and is consulted only
 * over a window with no cadence in it — the cadence rule wins whenever cadence
 * is heard. Like the cadence rule it only ever answers a verdict that lowers.
 *
 * ## What this module is not
 *
 * ⚠️ It writes nothing and knows no GATT. It answers one question — *is this
 * rider losing the fight, and what should the target become?* — and the caller
 * does something about it. That is the `packages/domain` rule (no platform API,
 * and the header of `packages/domain/src/trainer/simulation.ts` makes the same
 * split for gradients) and it is also what makes the spiral testable at all:
 * the #44 simulator can play a collapsing rider into a pure function.
 */

import {
  revolutionsPerMinute,
  seconds,
  watts,
  type RevolutionsPerMinute,
  type Seconds,
  type Watts,
} from '../quantities';
import { THRESHOLD_POWER_MAXIMUM } from '../analysis/zones';
import { MAXIMUM_SHARE } from './workout';

/**
 * Below this, a rider is about to stall whatever the trend says.
 *
 * ⚠️ **A floor, not the detector.** Reaching 50 rpm by choice on a steep
 * simulated climb is ordinary; reaching it in ERG means the trainer has already
 * won. The trend rule below is what catches the spiral early — this is the
 * backstop for the case where it started before the player was looking, which
 * is what a mid-workout reconnection looks like.
 */
export const STALLING_CADENCE = revolutionsPerMinute(50);

/**
 * The cadence loss, in rpm, that counts as a collapse over {@link TREND_WINDOW}.
 *
 * ⚠️ **This number is a judgement and has NOT been calibrated against a real
 * trainer**, which is #14's own breakdown trigger and is open as #137. It is
 * set where it is because a rider settling into an interval routinely loses ten
 * rpm in the first few seconds and must not trip it, while a spiral loses
 * fifteen and keeps going. Whoever gets a trainer should re-measure it and say
 * so here rather than leaving this paragraph in place.
 */
export const COLLAPSE_RPM = 15;

/** How far back the trend looks. Long enough to be a trend, short enough to act. */
export const TREND_WINDOW = seconds(8);

/**
 * How much of the target to keep when a spiral is detected.
 *
 * ⚠️ **Reduce rather than release**, and the difference matters to a rider
 * mid-interval. Releasing ERG drops all resistance at once, which throws
 * somebody pushing hard forward onto a suddenly weightless pedal; and it ends
 * the interval, which is the workout deciding the rider failed. Two thirds is
 * enough of a drop to let cadence recover and small enough that the interval is
 * still the interval.
 */
export const RELIEF_SHARE = 2 / 3;

/**
 * At or below this, the rider has stopped rather than slowed.
 *
 * Named rather than derived from {@link STALLING_CADENCE} by arithmetic: the
 * two answer different questions — one is "this target is too hard", the other
 * is "there is nobody pedalling" — and tying them together would mean a change
 * to one silently moved the other.
 */
export const STOPPED_CADENCE = revolutionsPerMinute(10);

/** One cadence reading, and when it was taken. */
export interface CadenceReading {
  readonly at: Seconds;
  readonly cadence: RevolutionsPerMinute;
}

export type ErgVerdict =
  /** Nothing wrong. Hold the target. */
  | { readonly kind: 'holding' }
  /**
   * Cadence is collapsing under the target. Reduce it.
   *
   * `relief` is the multiplier to apply to the workout's target — not a new
   * target, because this module does not know what the target is.
   */
  | { readonly kind: 'spiralling'; readonly relief: number; readonly reason: string }
  /**
   * The rider has effectively stopped.
   *
   * Distinct from `spiralling` because the answer is different: there is no
   * target that is a fraction of the interval low enough to ride at eight rpm,
   * so the player asks its caller to ease the trainer right off and waits.
   *
   * ⚠️ **"Ease right off" is the machine's LOWEST TARGET, not an FTMS Stop**
   * (#441), and this comment used to say "releases the trainer" — a reviewer
   * who remembers that is reading the old file. On the trainer #372 was
   * measured on, an acknowledged Stop left the ERG target applied, so a rescue
   * that stopped rescued nobody; the same trainer honoured a new `0x05` target
   * to within ±2 W. `apps/web/src/workout/session.ts` §`ease` writes it.
   */
  | { readonly kind: 'stalled'; readonly reason: string };

/**
 * Under this share of the target the trainer holds, measured power counts as
 * the rider losing the fight — #3620, the fallback for a ride with no cadence.
 *
 * ⚠️ **A pick, not a measurement**, and open with the cadence numbers under
 * #137. In ERG the trainer holds power by raising torque as cadence falls, so
 * measured power stays at the target until the rider can no longer turn the
 * pedals against it — and then it falls away. Half is far enough under the
 * target that a trainer still settling after a new target does not reach it,
 * and a collapse passes it on the way down.
 */
export const LOW_POWER_SHARE = 0.5;

/**
 * How long power must stay under {@link LOW_POWER_SHARE} of the target before
 * it is a spiral — #3620. ⚠️ **A pick**, inside the five to ten seconds other
 * apps are reported to wait before bailing out of ERG, and shorter than
 * {@link TREND_WINDOW} on purpose: a rescue started from power ends on a whole
 * trend window of `holding` (@see createErgRescue), so a stretch of low power
 * always becomes a verdict again before it could end one.
 */
export const LOW_POWER_SECONDS = seconds(5);

/**
 * At or below this, measured power is near zero: nobody is turning the
 * pedals — #3620. ⚠️ **A pick.** A trainer reports nought for a crank that is
 * not turning, whatever target it holds, and a rider pedalling at all at the
 * machine's lowest target reads well above this.
 */
export const STOPPED_POWER = watts(10);

/** Why a target is eased on power alone (#3620). */
export const LOW_POWER_REASON =
  'Power is falling well under the target, so it has been eased to let you spin back up.';

/** Why a target is at the trainer's lowest on power alone (#3620). */
export const NO_POWER_REASON =
  'Power has dropped to nothing, so the target has been dropped to the trainer’s lowest.';

/**
 * Why a target is at the trainer's lowest while the trainer sends nothing
 * (#3620): its link is up and its readings have stopped, so nobody is judging
 * the target it holds.
 */
export const TRAINER_SILENT_REASON =
  'The trainer has stopped sending readings, so the target has been dropped to its lowest until it does.';

/** Why a rescue started from power stays on while power has come back (#3620). */
export const POWER_RECOVERING_REASON =
  'Power is recovering, so the target stays eased until it has held steady.';

/** One power reading, and when it was taken, on the same clock as cadence. */
export interface PowerReading {
  readonly at: Seconds;
  readonly power: Watts;
}

/**
 * What the power fallback judges — #3620. Handed to {@link createErgRescue}
 * only by a caller that has heard power from this ride, so an empty or stale
 * history is a trainer gone quiet, never a trainer that reports no power.
 */
export interface PowerEvidence {
  readonly readings: readonly PowerReading[];
  /**
   * The workout's own target in force, before any relief: a rescue ends
   * only once power is back over the line drawn from it, never from the
   * eased number.
   */
  readonly target: Watts;
  /**
   * The earliest reading that may be judged against {@link target}: when the
   * trainer was last asked for a target it may not yet have reached (a block
   * that more than doubles, or the first write after a pause or a free ride).
   * `undefined` judges for silence only.
   */
  readonly since: Seconds | undefined;
  /** How long with no reading before the trainer counts as silent. */
  readonly silentAfter: Seconds;
}

/**
 * Read a power history against the target and say whether ERG is winning —
 * #3620, the fallback for a ride where no cadence is heard.
 *
 * - No reading for longer than `silentAfter`: `stalled`, with
 *   {@link TRAINER_SILENT_REASON}. A target nothing reports on is a target
 *   nobody is judging.
 * - Every reading for at least {@link LOW_POWER_SECONDS} (since `since`, and
 *   inside {@link TREND_WINDOW}) under {@link LOW_POWER_SHARE} of the target:
 *   `stalled` when the last is at or under {@link STOPPED_POWER}, `spiralling`
 *   otherwise.
 * - Anything else: `holding`.
 *
 * ⚠️ It only ever answers a verdict that LOWERS: a relief or the floor. What
 * raises a target again is the latch, and only on a whole window of `holding`.
 */
export function assessErgPower(evidence: PowerEvidence, now: Seconds): ErgVerdict {
  const heardBy = evidence.readings.filter((reading) => reading.at <= now);
  const newest = heardBy.reduce<PowerReading | undefined>(
    (latest, reading) => (latest === undefined || reading.at > latest.at ? reading : latest),
    undefined,
  );
  if (newest === undefined || now - newest.at > evidence.silentAfter) {
    return { kind: 'stalled', reason: TRAINER_SILENT_REASON };
  }
  const { target, since } = evidence;
  if (since === undefined) {
    return { kind: 'holding' };
  }
  const window = heardBy
    .filter((reading) => reading.at >= since && now - reading.at <= TREND_WINDOW)
    .sort((left, right) => left.at - right.at);
  // The reading that opens the run: the latest at least LOW_POWER_SECONDS
  // old. With none, the window does not yet reach back that far — not a
  // verdict, as one cadence reading is not a trend.
  const opening = window.filter((reading) => now - reading.at >= LOW_POWER_SECONDS).at(-1);
  if (opening === undefined) {
    return { kind: 'holding' };
  }
  const run = window.filter((reading) => reading.at >= opening.at);
  const line = target * LOW_POWER_SHARE;
  if (run.some((reading) => reading.power >= line)) {
    return { kind: 'holding' };
  }
  const last = run.at(-1);
  if (last !== undefined && last.power <= STOPPED_POWER) {
    return { kind: 'stalled', reason: NO_POWER_REASON };
  }
  return { kind: 'spiralling', relief: RELIEF_SHARE, reason: LOW_POWER_REASON };
}

/**
 * Read a cadence history and say whether ERG is winning.
 *
 * @param history readings in any order; only those within {@link TREND_WINDOW}
 * of `now` are considered. Unordered is accepted because a caller keeping a
 * ring buffer should not have to sort it to ask a question.
 * @param now the instant to judge at. **A parameter, not a clock** — this is
 * `packages/domain`, where the recording engine may not read one either.
 */
export function assessErgCadence(history: readonly CadenceReading[], now: Seconds): ErgVerdict {
  const window = history.filter((reading) => reading.at <= now && now - reading.at <= TREND_WINDOW);
  if (window.length < 2) {
    // One reading is not a trend, and no readings is a sensor that has not
    // spoken yet. Neither is evidence of a spiral, and treating silence as a
    // fault would drop the target every time a cadence sensor dropped out.
    return { kind: 'holding' };
  }

  const ordered = [...window].sort((left, right) => left.at - right.at);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (first === undefined || last === undefined) {
    return { kind: 'holding' };
  }

  if (last.cadence <= STOPPED_CADENCE) {
    // Ten rpm or less: the rider has stopped pedalling, or nearly. No target is
    // rideable here, so reducing one would only make the trainer quieter about
    // the same problem.
    return {
      kind: 'stalled',
      reason: 'Pedalling has stopped, so the target has been dropped to the trainer’s lowest.',
    };
  }

  const lost = first.cadence - last.cadence;
  if (lost >= COLLAPSE_RPM && last.cadence < STALLING_CADENCE + COLLAPSE_RPM) {
    // Both halves, and the second is what stops a false positive. A rider
    // coming down from a 120 rpm spin-up loses 15 rpm and is nowhere near
    // trouble; the same 15 rpm ending at 55 is the spiral. Without the second
    // clause every interval that begins with a fast start would trip this.
    return {
      kind: 'spiralling',
      relief: RELIEF_SHARE,
      reason: 'Cadence is falling under the target, so it has been eased to let you spin back up.',
    };
  }

  if (last.cadence < STALLING_CADENCE) {
    // The backstop. No trend needed: already low enough that holding the target
    // will finish the job.
    return {
      kind: 'spiralling',
      relief: RELIEF_SHARE,
      reason: 'Cadence is low for this target, so it has been eased.',
    };
  }

  return { kind: 'holding' };
}

/**
 * What a rescue asks the caller to hold now — the verdict with the latch
 * applied. @see createErgRescue
 */
export type ErgRescueStep =
  /** No rescue. Hold the target the rider (or the workout) asked for. */
  | { readonly kind: 'full' }
  /** Hold `share` of that target — raised to the machine's floor by the caller. */
  | { readonly kind: 'relief'; readonly share: number; readonly reason: string }
  /** The rider has stopped. Hold the machine's lowest target. */
  | { readonly kind: 'floor'; readonly reason: string };

/**
 * Why the relief is still on after cadence has come back — the latch's own
 * sentence, because {@link assessErgCadence} has nothing to say about a rider
 * who is no longer in trouble.
 */
export const RECOVERING_REASON =
  'Cadence is recovering, so the target stays eased until it has held steady.';

/**
 * Why a rescue is held where it is while no cadence is being heard — PR #582's
 * review. ⚠️ Not {@link RECOVERING_REASON}: a sensor that has gone quiet is no
 * evidence of recovery, and saying "recovering" over silence is a false
 * statement to a rider who may be stopped.
 */
export const CADENCE_SILENT_REASON =
  'No cadence is being reported, so the target stays eased until it is.';

/**
 * The rescue latch — how a rescue STARTS and how it ENDS, for every ERG writer
 * in the program (#441, #567).
 *
 * ⚠️ **One rule for two writers.** It used to be two variables inside
 * `player.ts`, which is why a manual ERG target set on the Ride screen had no
 * stall rescue at all (#567): the rule belonged to the workout. Now the
 * workout player and `apps/web/src/ride/manual-erg.ts` both hold one of these,
 * so "the same stall detection as a workout" is a fact about the call graph.
 *
 * A rescue starts on any `spiralling` or `stalled` verdict and ends only once
 * the verdict has been `holding` for a whole {@link TREND_WINDOW} — see
 * `player.ts` §"A rescue ends on a whole trend window of recovery" for why one
 * good reading is not enough.
 *
 * ⚠️ **Silence is not recovery (#567).** {@link assessErgCadence} answers
 * `holding` for a window with fewer than two readings, which is right for a
 * rider who was never rescued — a sensor that has not spoken is not a spiral.
 * It is wrong for one who was: a rider who stalled and whose cadence sensor
 * then went quiet had their full target put back after eight seconds of
 * nothing, on the strength of no evidence at all. While rescuing, a silent
 * window restarts the steady clock rather than advancing it.
 *
 * ⚠️ **And silence does not move a rescue UP either (PR #582's review).**
 * Restarting the clock was not enough: the step was still read off the
 * verdict, and a silent window's verdict is `holding`, so a rider at the floor
 * whose sensor went quiet was stepped up to relief — for a 150 W target, from
 * the 25 W floor to 100 W — with no evidence they were pedalling, for as long
 * as the silence lasted. While rescuing, a silent window now HOLDS the step
 * the last heard verdict chose (the floor stays the floor, a relief keeps its
 * share) and says {@link CADENCE_SILENT_REASON} rather than "recovering".
 */
export interface ErgRescue {
  /**
   * Judge the history at `now`, update the latch, and say what to hold.
   *
   * @param history `undefined` when the trainer reports no cadence — never a
   * rescue, and never a recovery from one.
   * @param power the fallback for a window with no cadence in it (#3620),
   * judged by {@link assessErgPower} only when `history` is not heard: the
   * cadence rule wins whenever cadence is heard. `undefined` when no power
   * has been heard, which judges nothing, as before #3620.
   *
   * ⚠️ **Power recovers only a rescue power started (or renewed).** A rescue
   * cadence started, whose cadence then went quiet, is held as #567 holds it:
   * a power verdict can renew it or drop it to the floor, and a `holding`
   * one is not evidence that the rider whose cadence collapsed has
   * recovered.
   */
  judge(
    history: readonly CadenceReading[] | undefined,
    now: Seconds,
    power?: PowerEvidence,
  ): ErgRescueStep;
  /** Forget any rescue — a new workout, or a target the rider set by hand. */
  reset(): void;
}

export function createErgRescue(): ErgRescue {
  let rescuing = false;
  /** When the current unbroken run of heard `holding` verdicts began. */
  let steadySince: number | undefined;
  /** The step the last HEARD verdict chose while rescuing — what silence holds. */
  let held: ErgRescueStep = { kind: 'full' };
  /** Which signal the last rescuing verdict came from (#3620). */
  let rescuedBy: 'cadence' | 'power' = 'cadence';

  const hold = (step: ErgRescueStep): ErgRescueStep => {
    held = step;
    return step;
  };

  return {
    judge(history, now, power): ErgRescueStep {
      // #3620: cadence first, power only over a window with no cadence in it.
      const byCadence = heard(history, now);
      const by: 'cadence' | 'power' | undefined = byCadence
        ? 'cadence'
        : power === undefined
          ? undefined
          : 'power';
      const verdict: ErgVerdict =
        history !== undefined && byCadence
          ? assessErgCadence(history, now)
          : power !== undefined
            ? assessErgPower(power, now)
            : { kind: 'holding' };

      if (verdict.kind === 'holding') {
        if (rescuing) {
          // Cadence heard recovers any rescue; power recovers only its own.
          const recovering = by === 'cadence' || (by === 'power' && rescuedBy === 'power');
          if (!recovering) {
            steadySince = undefined;
            // Hold, never step up: silence is no evidence either way.
            return held.kind === 'full' ? held : { ...held, reason: CADENCE_SILENT_REASON };
          } else {
            steadySince ??= now;
            if (now - steadySince >= TREND_WINDOW) {
              rescuing = false;
              steadySince = undefined;
            }
          }
        }
      } else {
        rescuing = true;
        steadySince = undefined;
        rescuedBy = by ?? 'cadence';
      }

      if (verdict.kind === 'stalled') {
        return hold({ kind: 'floor', reason: verdict.reason });
      }
      if (!rescuing) {
        return hold({ kind: 'full' });
      }
      return hold(
        verdict.kind === 'spiralling'
          ? { kind: 'relief', share: verdict.relief, reason: verdict.reason }
          : {
              kind: 'relief',
              share: RELIEF_SHARE,
              reason: by === 'power' ? POWER_RECOVERING_REASON : RECOVERING_REASON,
            },
      );
    },

    reset(): void {
      rescuing = false;
      steadySince = undefined;
      held = { kind: 'full' };
      rescuedBy = 'cadence';
    },
  };
}

/** Whether the window at `now` holds enough readings to be a verdict at all. */
function heard(history: readonly CadenceReading[] | undefined, now: Seconds): boolean {
  if (history === undefined) {
    return false;
  }
  const inWindow = history.filter(
    (reading) => reading.at <= now && now - reading.at <= TREND_WINDOW,
  );
  return inWindow.length >= 2;
}

/**
 * The most an ERG target may be in one ride, as a share of the threshold the
 * ride is ridden against: the workout format's own {@link MAXIMUM_SHARE}, so
 * a five-second sprint a workout may express is never cut short.
 *
 * A parsed workout cannot ask for more than this, but not every target comes
 * from a parsed share: a heart-rate hold, a re-plan and an ease each make
 * their own number. The ceiling is applied where every target of a workout is
 * written (`packages/sensors/protocol` §`createErgWriter`), so none of them
 * can reach the trainer above it.
 */
export const ERG_CEILING_SHARE = MAXIMUM_SHARE;

/**
 * The per-ride ERG ceiling for a rider riding against `thresholdPower`.
 *
 * - The threshold is taken at most at {@link THRESHOLD_POWER_MAXIMUM}, so a
 *   threshold that should never have been saved still gives a ceiling under
 *   the device cap (3 × 600 W = 1800 W against 2000 W).
 * - **Never under `powerFloor`**, the least the machine itself accepts: an
 *   ease writes the floor, and a ceiling under it would turn the ease into a
 *   write the machine refuses, which rescues nobody (#441).
 */
export function ergCeiling(thresholdPower: Watts, powerFloor: Watts): Watts {
  const threshold = Math.min(thresholdPower, THRESHOLD_POWER_MAXIMUM);
  return watts(Math.max(powerFloor, Math.round(threshold * ERG_CEILING_SHARE)));
}
