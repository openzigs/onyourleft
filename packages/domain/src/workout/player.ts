// SPDX-License-Identifier: Apache-2.0

/**
 * The workout player — #14.
 *
 * A pure state machine over a {@link WorkoutTimeline}. It decides **what the
 * trainer should be told and when**; it writes nothing, holds no link and reads
 * no clock. Time arrives as a parameter, which is `packages/domain`'s rule and
 * the same one the recording engine follows.
 *
 * ## It emits an INTENT, and the caller does the writing
 *
 * `tick` returns what the player wants to happen next, not a promise of it
 * happening. The caller — `apps/web`, holding an `ErgWriter` — turns that into
 * a control-point write and reports back through {@link acknowledge} or
 * {@link writeFailed}. That split is what lets the whole of #14's control-loop
 * logic be tested without a trainer, and it is why this file is in the package
 * that may not name one.
 *
 * ## An interval has not begun until its target is acknowledged
 *
 * > *"A test proves each interval's target is sent **and acknowledged** before
 * > the interval is treated as begun."*
 *
 * So the player carries a **pending** target across ticks. While one is
 * outstanding it does not ask for another, which is also what keeps it from
 * feeding the writer faster than the control point drains — #14 calls queue
 * depth *"a live design constraint, not a detail"*, and the player is the other
 * end of the bound `erg-writer.ts` enforces.
 *
 * ⚠️ **The clock does not stop while a target is pending.** A machine that
 * takes four seconds to answer does not make the interval four seconds longer:
 * the rider is riding throughout, and stretching the workout to match a slow
 * device would drift the plan away from the clock the rider is watching. What
 * waits is the *next* write, not the ride.
 *
 * ## An acknowledged target is not written again (#542)
 *
 * ⚠️ **This player used to refresh an unchanged target every second, and a
 * reviewer who remembers `REFRESH_SECONDS` is reading the old file.** #14's
 * revision block recorded a host writing at about 1 Hz, and the refresh was
 * meant to notice a machine that had silently lost the session. On the owner's
 * trainer (validation 0002 Part S, 2026-09-25) it wrote `05 C8 00` fourteen
 * times in sixteen seconds against a target acknowledged `80 05 01` every time
 * — a write a second on the one channel that applies resistance to a person.
 * It was not the quantisation trap {@link WorkoutPlayer.acknowledge} guards
 * against; it was the refresh doing exactly what it was written to do.
 *
 * The refresh is gone because what it was for is covered by the protocol
 * rather than by polling: a machine that revokes control says so with a
 * `0xFF` Fitness Machine Status, and one that refuses a write answers `0x05`
 * Control Not Permitted — both reach the ride controller's `onControlLost`,
 * which pauses the workout. So a target is written again only when it
 * CHANGES, in the whole watts that would go on the wire, or when the write
 * did not land — refused, timed out, or superseded ({@link
 * WorkoutPlayer.writeFailed}) — or after a pause, when the trainer has been
 * eased to its floor and no longer holds it. ⚠️ The case this gives up is a
 * machine that drops its target WITHOUT saying so; nothing measured here does.
 *
 * ⚠️ **The refresh also used to undo any OTHER writer in the program**, and
 * that is what removing it exposed (PR #574's review): a target set by hand on
 * the Ride screen's ERG form stayed on the machine for the rest of the block
 * while this player reported its own acknowledged. So a workout owns the
 * control point outright — `apps/web/src/ride/controller.ts`
 * §`setTargetPower` refuses a hand-set target while one runs, and
 * §`clearTargetPower` ends the workout rather than stopping underneath it.
 * This player assumes it is the only thing writing a target; a new writer to
 * the same characteristic has to be refused the same way.
 *
 * ## A disconnect pauses, and never discards
 *
 * > *"A test proves a trainer disconnect mid-workout pauses the workout and
 * > preserves the recording rather than losing the session."*
 *
 * {@link linkLost} moves to `paused` and keeps every offset. The recording is
 * not this module's to preserve — that is `packages/domain/src/recording` and
 * the checkpoints in `packages/store` — and the player deliberately cannot
 * touch it. What it guarantees is the half it owns: no state is thrown away,
 * so a reconnection resumes rather than restarts.
 *
 * ## A rescue ends on a whole trend window of recovery, not on one good reading
 *
 * #441. `assessErgCadence` decides a spiral from a rider grinding on purpose,
 * and this file does not second-guess it. What it adds is how a rescue ENDS.
 * The verdict is a function of the last {@link TREND_WINDOW}, so it flips back
 * to `holding` the first tick cadence reads 50 rpm again with no fresh
 * collapse behind it — and the full target that caused the spiral goes
 * straight back on, cadence falls, the relief goes on again: a flapping target
 * under a rider who is already struggling. So once a verdict has been
 * `spiralling` or `stalled`, the relief stays applied until the verdict has
 * been `holding` for one whole {@link TREND_WINDOW} — the same span the
 * detector looks back over, so "recovered" means the detector itself has seen
 * a whole window with nothing wrong in it. A grinding rider who never
 * spiralled is never eased, because the latch is only set by a verdict.
 *
 * The return is therefore stepped, not a jump: a stalled rider is at the
 * trainer's floor (`intent: release`, which the caller writes as the machine's
 * own lowest target); starting to pedal again reads as `spiralling` below
 * 50 rpm, so the relief target; and the full target only after a steady
 * window.
 *
 * ## A rescue survives a free ride and a pause
 *
 * The latch is cleared by a whole window of `holding` verdicts and by
 * {@link WorkoutPlayer.start}, and by nothing else — not by a free-ride block,
 * where no verdict is taken, and not by a pause, where no tick runs. So a rider
 * who spiralled, then rode a free block or paused, gets the relief target on
 * the next ERG block for up to one {@link TREND_WINDOW} before the full one.
 * That is deliberate, and it was implicit until PR #444's review: the pause and
 * the free block are both likely to follow the struggle, the cost is at most
 * eight seconds at two thirds of a target, and the error runs the safe way. A
 * latch that a free ride cleared would put the full target that caused the
 * spiral straight back on a rider whose legs have not been tested since.
 *
 * ## A plan revision is read at the next block boundary, never sooner (#1244)
 *
 * ADR 0048 D-2: an accepted re-plan becomes a new plan revision that this
 * player reads at the next block boundary. {@link WorkoutPlayer.revise} takes
 * the revised timeline and keeps it WAITING; the tick that reaches the end of
 * the block being ridden starts reading it. Until then every target comes from
 * the plan being ridden, so nothing a revision carries can change the block a
 * rider is in. The re-plan writes nothing: this player is still the one thing
 * that asks for a target.
 *
 * ⚠️ **The player checks the revision itself, and does not take the
 * validator's word for it.** `replan.ts` §`validateProposal` already promises
 * that nothing at or before the block being ridden differs. `revise` compares
 * every segment before the boundary anyway and refuses a timeline in which
 * one differs, because a caller that handed over the wrong timeline would
 * otherwise move the offsets under a rider mid-block.
 *
 * A waiting revision is dropped by {@link WorkoutPlayer.keepPlan} (the rider's
 * *Keep the plan*), a pause, a lost link, a stop and a new start (ADR 0048
 * D-8, item 1). A revision that is dropped is gone: the plan being ridden
 * carries on to its end.
 */

import { seconds, watts, type Seconds, type Watts } from '../quantities';

import {
  createErgRescue,
  LOW_POWER_SHARE,
  type CadenceReading,
  type ErgRescueStep,
  type PowerReading,
} from './erg-safety';
import {
  createHeartRateHold,
  holdEligible,
  holdEnvelope,
  type HeartRateHold,
  type HoldCheckpoint,
  type HeartRateHoldContext,
  type HeartRateSample,
  type HoldReason,
  type TrainerPowerRange,
} from './heart-rate-hold';
import { segmentAt, targetAt, type WorkoutSegment, type WorkoutTimeline } from './timeline';
import type { HeartRateRange } from './workout';

export type PlayerStatus = 'idle' | 'running' | 'paused' | 'finished';

/** What the player wants the caller to do with the trainer. */
export type PlayerIntent =
  /** Nothing to do this tick. */
  | { readonly kind: 'hold' }
  /**
   * Write this target and report back.
   *
   * `share` is what the workout asked for; `watts` is that share against the
   * athlete's threshold, after any ERG relief. A caller writes the watts and
   * a screen may show either — but the two are reported separately so a screen
   * showing "88%" beside a reduced wattage is not lying about one of them.
   */
  | {
      readonly kind: 'write-target';
      readonly watts: Watts;
      readonly share: number;
      readonly eased: boolean;
      /**
       * Why a heart-rate hold's target is this one (#1239). Present on a
       * write inside a hold block, and only there; the screens word it.
       */
      readonly hold?: HoldReason | undefined;
    }
  /**
   * Stop writing targets and let the rider ride.
   *
   * A free-ride block, or a rider who has stopped pedalling. **Not a target of
   * zero** — see `FreeRideBlock`.
   */
  | { readonly kind: 'release'; readonly reason: string }
  /** The workout is over. */
  | { readonly kind: 'finished' };

export interface PlayerState {
  readonly status: PlayerStatus;
  /** How far into the workout the rider is, excluding paused time. */
  readonly elapsed: Seconds;
  /** The segment being ridden, or `undefined` when idle, paused or finished. */
  readonly segment: WorkoutSegment | undefined;
  /** A target written and not yet answered, if any. */
  readonly pending: Watts | undefined;
  /**
   * What the trainer last said it holds, which is not what it was asked for.
   *
   * `setTargetPower` quantises, and a machine may clamp to its own supported
   * range. Reported separately from {@link pending} so a screen can show the
   * real number without the player pretending it asked for it.
   */
  readonly held: Watts | undefined;
  /** The last thing the player asked for. */
  readonly intent: PlayerIntent;
  /**
   * The stall rescue holding the workout's target down, and why — #585.
   * `undefined` whenever the workout's own target stands.
   *
   * ⚠️ **Its own field, not read off {@link intent}.** A relief is a
   * `write-target` once and then `hold` for every tick it stays on the
   * machine, and `hold` carries no reason — so a screen reading the intent
   * would show the reason for one tick and lose it for the rest of the rescue,
   * which is the whole of #585: a rider left at the trainer's lowest target
   * with nothing saying why. This is set on EVERY running ERG tick from the
   * rescue's own step, whether or not anything is written.
   *
   * Cleared by a free-ride block (the block's own reason is on the intent, and
   * no verdict is taken there), a pause, a lost link, the end and a new start.
   * The latch itself survives the first two — see the module note — and the
   * next ERG tick puts the field back if it still holds.
   */
  readonly rescue: WorkoutRescue | undefined;
  /**
   * The heart-rate hold running in this block, and why its target is what it
   * is (#1239). `undefined` outside a hold block, and when not running.
   *
   * Its own field for #585's reason: a hold's target is a `write-target` once
   * and then `hold` for as long as it stands, and a screen has to say why on
   * every one of those ticks.
   */
  readonly hold: HoldStatus | undefined;
}

/** A heart-rate hold, as a screen shows it. */
export interface HoldStatus {
  readonly reason: HoldReason;
  readonly range: HeartRateRange;
  /**
   * The hold's own target.
   *
   * ⚠️ During a stall rescue this IS the eased number, not the target from
   * before the relief: by H9 the player hands the eased target to the hold
   * (`hold.rescued(target)`) and this reads `hold.current()` after it. Until
   * #1307's review this comment said "before any stall-rescue relief", which
   * the code has never done; a screen that wants "what the hold asked before
   * it was eased" cannot have it from here.
   */
  readonly target: Watts;
}

/** A stall rescue in force: the floor or a relief share, with its fixed sentence. */
export type WorkoutRescue = Exclude<ErgRescueStep, { readonly kind: 'full' }>;

export interface PlayerOptions {
  readonly timeline: WorkoutTimeline;
  /**
   * The athlete's threshold, which turns a share into watts.
   *
   * ⚠️ Required, and there is no default. `apps/web/src/analysis/thresholds.ts`
   * is the one place in this program that substitutes a threshold default, and
   * doing it again here would put a made-up number on a trainer.
   */
  readonly thresholdPower: Watts;
  /**
   * What a heart-rate hold needs to know about the rider (#1239). Absent, no
   * hold runs: every hold block rides steady at its start share, which is H1's
   * rule that nothing assumed may enable one.
   */
  readonly heartRateHold?: HeartRateHoldContext | undefined;
  /**
   * The machine's own Supported Power Range, which H3 puts under a hold's
   * floor and over its ceiling. Absent, the hold is bounded by its own shares,
   * and the ERG writer bounds the write by the range as it always does.
   */
  readonly trainerRange?: TrainerPowerRange | undefined;
}

/** What a tick is told about the rider. */
export interface RiderSample {
  readonly cadence?: readonly CadenceReading[] | undefined;
  /**
   * Measured power, stamped on the same clock as `now` and as `cadence` —
   * #3620, the spiral rule's fallback over a window with no cadence in it.
   * `undefined` means no power has been heard this ride, and judges nothing.
   * Once it has been, a history that is empty or stale is a trainer gone
   * quiet, which eases the target to the floor.
   */
  readonly power?: PowerSample | undefined;
  /**
   * Heart rate, oldest first, stamped on the same clock as `now` (#1239).
   * `undefined` means there is no strap — a hold block then rides steady. A
   * strap that has gone quiet is an EMPTY or stale history, never a zero.
   */
  readonly heartRate?: readonly HeartRateSample[] | undefined;
}

/** @see RiderSample.power */
export interface PowerSample {
  readonly readings: readonly PowerReading[];
  /** How long with no reading before the trainer counts as silent: the ride's stale limit. */
  readonly silentAfter: Seconds;
}

export interface WorkoutPlayer {
  state(): PlayerState;
  /**
   * Begin, at this instant — and, since #3616, `at` seconds into the plan:
   * the rider chose where the workout starts (a step, or a time into it). The
   * elapsed clock begins there, so the first target asked for is the one at
   * `at`, and nothing before it is ridden.
   *
   * @throws {RangeError} for an `at` that is not a finite number of seconds
   * from nought up to, and not including, the plan's end. A workout started
   * at its end would have nothing to ride, and a negative or `NaN` start
   * would put the player before its own plan.
   */
  start(now: Seconds, at?: Seconds): PlayerState;
  /**
   * Advance to `now` and decide what to do.
   *
   * @param rider what is known about the rider, for the ERG rule. Omitted, the
   * spiral check does not run — which is correct for a trainer with no cadence
   * rather than a reason to refuse to ride.
   */
  tick(now: Seconds, rider?: RiderSample): PlayerState;
  pause(now: Seconds): PlayerState;
  resume(now: Seconds): PlayerState;
  /**
   * Nothing ran between `from` and `now` — #3842: the app was suspended, so
   * nothing ticked and nothing was written, and the trainer held the last
   * target. The clock stops at `from` and runs on from `now`, so the next
   * tick asks for the target it would have asked for at `from`, not one
   * several blocks on.
   *
   * ⚠️ Not a {@link pause}: it writes nothing and forgets nothing. A pause
   * eases the trainer and forgets the last target so that a resume writes it
   * again; here the trainer never stopped holding it, so an unchanged target
   * is not written again. Only the part of the gap the player was running
   * for is taken off — a resume inside it began a stretch the clock has
   * not yet run, so a `from` before that resume never winds the clock back.
   * Does nothing unless running.
   */
  suspended(from: Seconds, now: Seconds): PlayerState;
  /** The trainer answered. `written` is what it actually holds. */
  acknowledge(written: Watts): PlayerState;
  /** The write failed. The player will ask again on the next tick. */
  writeFailed(): PlayerState;
  /**
   * The target last asked for was never handed to the trainer — it waited, and
   * was withdrawn. As {@link writeFailed}, so the next tick asks for whatever
   * the workout wants then; but a target that is asked for again is not a new
   * one, and the power fallback goes on counting from where it was
   * (`powerFrom`). A caller that withdraws every second would otherwise keep a
   * rider with no cadence sensor from ever being found stalled.
   */
  notSent(): PlayerState;
  /** The link dropped: pause, and keep everything. */
  linkLost(now: Seconds): PlayerState;
  /** End the workout deliberately. */
  stop(): PlayerState;
  /**
   * Read `next` from the end of the block being ridden (#1244, ADR 0048 D-2).
   *
   * Refused, and nothing kept, unless the player is running inside a block
   * and every segment of `next` before that block's end is the segment being
   * ridden now: same offsets, same targets, same hold. A revision already
   * waiting is replaced.
   *
   * @returns whether the revision is now waiting for the boundary.
   */
  revise(next: WorkoutTimeline): boolean;
  /**
   * Drop a waiting revision: the plan being ridden stays in force.
   *
   * @returns whether there was one to drop.
   */
  keepPlan(): boolean;
  /** The plan being ridden, and the revision waiting for the next boundary, if any. */
  plan(): PlayerPlan;
}

/** @see WorkoutPlayer.plan */
export interface PlayerPlan {
  readonly riding: WorkoutTimeline;
  readonly waiting: WorkoutTimeline | undefined;
}

/**
 * Whether two segments, each the next in its own plan from the same start,
 * ask the same thing of a rider over the same stretch.
 *
 * The start is not compared: segments are contiguous from zero, so two that
 * follow equal segments start together. Nor are a hold's length and start
 * share, which are the segment's own `endsAt` and `from`.
 */
function sameSegment(a: WorkoutSegment, b: WorkoutSegment): boolean {
  const hold = a.hold;
  const other = b.hold;
  return (
    a.endsAt === b.endsAt &&
    a.from === b.from &&
    a.to === b.to &&
    a.block === b.block &&
    (hold === undefined
      ? other === undefined
      : other !== undefined &&
        hold.ceilingShare === other.ceilingShare &&
        hold.range.low === other.range.low &&
        hold.range.high === other.range.high)
  );
}

/**
 * The watts a share of threshold asks the trainer for: rounded to a whole
 * watt, as every target this player writes is — #3681.
 *
 * One function, so a sentence that states a target in watts
 * (`library/test.ts` §`rampInWatts`) and the target the trainer is sent
 * cannot round differently.
 */
export function targetWattsOf(thresholdPower: number, share: number): Watts {
  return watts(Math.round(thresholdPower * share));
}

export function createWorkoutPlayer(options: PlayerOptions): WorkoutPlayer {
  const { thresholdPower } = options;
  /** The plan being ridden. Replaced only by a waiting revision, at its boundary. */
  let timeline = options.timeline;
  /**
   * A revision waiting for the end of the block it was accepted in (#1244):
   * the timeline to read from `at`, an offset in the plan being ridden.
   */
  let waiting: { readonly timeline: WorkoutTimeline; readonly at: number } | undefined;
  /** The hold running in the current block, and which block that is (H11). */
  let activeHold: { readonly block: number; readonly hold: HeartRateHold } | undefined;
  let holdStatus: HoldStatus | undefined;
  /**
   * The hold's target when the current rescue began, so a relief is taken off
   * THAT and not compounded tick after tick on the eased number.
   */
  let rescueBase: Watts | undefined;
  /**
   * The hold as it was before the decision behind the write now outstanding.
   * A write that never landed (refused, timed out, or forgotten on a pause) is
   * a decision the heart never answered to, so it is put back rather than
   * left to wind the loop up.
   */
  let holdCheckpoint: { readonly hold: HeartRateHold; readonly state: HoldCheckpoint } | undefined;

  let status: PlayerStatus = 'idle';
  let elapsed = 0;
  /** Wall-clock instant the current running stretch began. */
  let runningSince: number | undefined;
  /** Elapsed at the moment the current stretch began. */
  let elapsedAtResume = 0;
  let pending: Watts | undefined;
  let held: Watts | undefined;
  /**
   * The last target this player ASKED for and has not since given up on, in
   * whole watts. `undefined` means the next target is written whatever it is.
   * See the module note on why an unchanged one is not written again.
   */
  let lastAsked: Watts | undefined;
  /** What was asked for before {@link WorkoutPlayer.notSent}, for the next tick alone. */
  let unsentAsk: Watts | undefined;
  let intent: PlayerIntent = { kind: 'hold' };
  /**
   * The earliest power reading the spiral rule's power fallback may judge
   * against the workout's target — #3620. Moved on to `now` wherever the
   * trainer may take a moment to reach what it is judged against: the first
   * tick after a start, a pause or a free ride, a target that more than
   * doubles the last one judged against, and a write that more than doubles
   * the last one asked for (or follows a failed one, or the floor). Never
   * moved by a target that lowers: readings under a higher target are not
   * low against a lower one.
   */
  let powerFrom: Seconds | undefined;
  /**
   * The target the last tick judged power against, or `undefined` when the
   * next tick's readings were not pedalled against one (a start, a pause, a
   * free ride). @see powerFrom
   */
  let judgedAgainst: Watts | undefined;
  /** @see PlayerState.rescue */
  let inForce: WorkoutRescue | undefined;
  /**
   * Whether a spiral or a stall has been seen and not yet recovered from. See
   * the module note: a rescue ends on a whole window of `holding`, not on one.
   * ⚠️ Shared with the Ride screen's manual ERG since #567 —
   * `erg-safety.ts` §`createErgRescue` is the one copy of the rule.
   */
  const rescue = createErgRescue();

  const snapshot = (): PlayerState => ({
    status,
    elapsed: seconds(elapsed),
    segment: status === 'running' ? segmentAt(timeline, seconds(elapsed)) : undefined,
    pending,
    held,
    intent,
    rescue: inForce,
    hold: status === 'running' ? holdStatus : undefined,
  });

  /** The hold for this segment, made afresh on entering a block or after a pause. */
  const holdFor = (segment: WorkoutSegment, now: Seconds): HeartRateHold | undefined => {
    const block = segment.hold;
    if (block === undefined) {
      activeHold = undefined;
      holdStatus = undefined;
      return undefined;
    }
    if (activeHold?.block !== segment.block) {
      rescueBase = undefined;
      activeHold = {
        block: segment.block,
        hold: createHeartRateHold(
          holdEnvelope(
            block,
            thresholdPower,
            options.heartRateHold?.goalCeiling,
            options.trainerRange,
          ),
          holdEligible(block, options.heartRateHold),
          now,
        ),
      };
    }
    return activeHold.hold;
  };

  /** A write that will not be acknowledged: forget it and the hold decision behind it. */
  const abandonWrite = (): void => {
    if (pending !== undefined && holdCheckpoint !== undefined) {
      holdCheckpoint.hold.restore(holdCheckpoint.state);
    }
    holdCheckpoint = undefined;
    pending = undefined;
  };

  const advance = (now: Seconds): void => {
    if (status !== 'running' || runningSince === undefined) {
      return;
    }
    elapsed = elapsedAtResume + (now - runningSince);
  };

  return {
    state: snapshot,

    start(now: Seconds, at: Seconds = seconds(0)): PlayerState {
      // #3616: refused before anything changes, so a bad start leaves an idle
      // player idle rather than half-started.
      if (!Number.isFinite(at) || at < 0 || at >= timeline.totalSeconds) {
        throw new RangeError(
          `A workout starts from 0 s up to before its end at ${String(timeline.totalSeconds)} s.`,
        );
      }
      status = 'running';
      elapsed = at;
      elapsedAtResume = at;
      runningSince = now;
      pending = undefined;
      held = undefined;
      lastAsked = undefined;
      powerFrom = undefined;
      judgedAgainst = undefined;
      intent = { kind: 'hold' };
      inForce = undefined;
      activeHold = undefined;
      holdStatus = undefined;
      rescueBase = undefined;
      waiting = undefined;
      rescue.reset();
      return snapshot();
    },

    tick(now: Seconds, rider?: RiderSample): PlayerState {
      if (status !== 'running') {
        return snapshot();
      }
      advance(now);
      const unsent = unsentAsk;
      unsentAsk = undefined;

      // #1244: the boundary a revision was waiting for. Before anything reads
      // the timeline, so the first target of the next block is the revised one.
      if (waiting !== undefined && elapsed >= waiting.at) {
        timeline = waiting.timeline;
        waiting = undefined;
      }

      if (elapsed >= timeline.totalSeconds) {
        status = 'finished';
        pending = undefined;
        intent = { kind: 'finished' };
        inForce = undefined;
        return snapshot();
      }

      const share = targetAt(timeline, seconds(elapsed));
      if (share === undefined) {
        // A free ride: the intent is `release`, not a small target of this
        // player's choosing. ⚠️ What the caller then SENDS changed in #441: on
        // the trainer #372 was measured on, a Stop left the previous interval's
        // target applied, so `apps/web/src/workout/session.ts` §`ease` writes
        // the machine's own lowest target instead. That is a trade and it is
        // stated rather than hidden: ERG at the floor is still ERG, so pushing
        // harder spins the rider out rather than loading them — which is a
        // great deal better than being held at the last interval with no
        // spiral check running at all.
        // ⚠️ The reason said "Ride however you like" until PR #444's review.
        // With the machine held at its floor in ERG that is not true — pushing
        // harder spins the rider out rather than loading them — so it says
        // only what this player knows: the block has no target of its own.
        pending = undefined;
        lastAsked = undefined;
        // #3620: what the rider pedals here is not judged against a target.
        judgedAgainst = undefined;
        inForce = undefined;
        activeHold = undefined;
        holdStatus = undefined;
        intent = { kind: 'release', reason: 'This block sets no target of its own — ride easy.' };
        return snapshot();
      }

      // ⚠️ Judged at `now`, NOT at `elapsed`, and the difference is the whole
      // of whether the spiral rule works for a caller whose clock does not
      // start at zero.
      //
      // `assessErgCadence` filters its window against the instant it is given,
      // and the readings are stamped by the CALLER — so they are on the
      // caller's clock. `elapsed` is an offset from the workout's start, which
      // is the same number only when the workout began at zero. A ride screen
      // that stamps readings with a wall clock and a player judging at
      // `elapsed` compare an epoch against a small offset: every reading fails
      // `reading.at <= now`, the window is always empty, and the rule silently
      // never fires. Found by wiring this into `apps/web/src/ride`, where the
      // clock is the ride's; every test here started at zero and could not see
      // it.
      //
      // #3620: power is stamped on that same clock and judged at the same
      // `now`, against the workout's own target — the one in force before any
      // relief. ⚠️ Not the eased one: a rider held at 100 W under a 167 W
      // relief of a 250 W block is still losing, and judged against the
      // relief they would be "recovered" and handed the 250 W straight back.
      const segment = segmentAt(timeline, seconds(elapsed));
      const hold = segment === undefined ? undefined : holdFor(segment, now);
      const against =
        hold === undefined ? targetWattsOf(thresholdPower, share) : (rescueBase ?? hold.current());
      if (judgedAgainst === undefined || against * LOW_POWER_SHARE > judgedAgainst) {
        powerFrom = now;
      }
      judgedAgainst = against;
      const power = rider?.power;
      const step = rescue.judge(
        rider?.cadence,
        now,
        power === undefined
          ? undefined
          : {
              readings: power.readings,
              silentAfter: power.silentAfter,
              target: against,
              since: powerFrom,
            },
      );
      // #585: before any early return below, so a `hold` tick still says why.
      inForce = step.kind === 'full' ? undefined : step;

      if (step.kind === 'full') {
        rescueBase = undefined;
      } else if (hold !== undefined) {
        rescueBase ??= hold.current();
      }

      if (step.kind === 'floor') {
        // H9: the rescue first. The hold is frozen, and resumes from the
        // floor the rescue eased the trainer to — never from before it.
        hold?.rescued(options.trainerRange?.minimum ?? hold.envelope.floor);
        pending = undefined;
        lastAsked = undefined;
        intent = { kind: 'release', reason: step.reason };
        return snapshot();
      }

      const eased = step.kind === 'relief';
      let target: Watts;
      let reportedShare = share;
      let holdReason: HoldReason | undefined;
      if (hold === undefined) {
        const effective = step.kind === 'relief' ? share * step.share : share;
        target = targetWattsOf(thresholdPower, effective);
      } else if (step.kind === 'relief') {
        // H9 again: the relief applies to what the hold holds now, and the
        // hold takes the eased number as its own. No heart-rate decision is
        // made while the rescue writes.
        // Never below the hold's own floor: `rescued` clamps there, and a
        // write below it would be followed by an unbounded step back up.
        const base = rescueBase ?? hold.current();
        target = watts(Math.max(hold.envelope.floor, Math.round(base * step.share)));
        hold.rescued(target);
        holdReason = holdStatus?.reason ?? 'settling';
        // The share BEFORE the relief, as for a block with no hold.
        reportedShare = base / thresholdPower;
      } else if (pending !== undefined) {
        // No heart-rate decision while a write is outstanding: it would raise
        // the target and its rise ledger against a load that has not arrived.
        target = hold.current();
        holdReason = holdStatus?.reason ?? 'settling';
        reportedShare = target / thresholdPower;
      } else {
        const before = hold.checkpoint();
        const decided = hold.decide(now, rider?.heartRate);
        holdCheckpoint = { hold, state: before };
        target = decided.watts;
        holdReason = decided.reason;
        reportedShare = target / thresholdPower;
      }
      if (hold !== undefined && holdReason !== undefined) {
        holdStatus = {
          reason: holdReason,
          range: hold.envelope.range,
          target: hold.current(),
        };
      }

      // ⚠️ While a write is outstanding the player asks for nothing more. That
      // is #14's "acknowledged before the interval is treated as begun", and it
      // is also the other end of the writer's bounded queue: the player cannot
      // outrun a control point that answers slowly.
      if (pending !== undefined) {
        intent = { kind: 'hold' };
        return snapshot();
      }

      // ⚠️ #542: compared in the WHOLE WATTS that would be written, and never
      // refreshed on a timer. A trainer that has acknowledged 200 W is holding
      // 200 W, and asking again is a write on the one channel that applies
      // resistance to a person, with nothing to gain. A slow ramp is the same
      // case in disguise: its share moves every tick while the watts it
      // rounds to move every few seconds, and only the watts reach the wire.
      if (lastAsked === target) {
        holdCheckpoint = undefined;
        intent = { kind: 'hold' };
        return snapshot();
      }

      // #3620: a target the trainer may take a moment to reach. A rise to
      // under twice the last ask is not one: readings at the last ask are
      // not under half of this one.
      const before = lastAsked ?? unsent;
      if (before === undefined || target * LOW_POWER_SHARE > before) {
        powerFrom = now;
      }
      pending = target;
      lastAsked = target;
      intent = {
        kind: 'write-target',
        watts: target,
        share: reportedShare,
        eased,
        ...(holdReason === undefined ? {} : { hold: holdReason }),
      };
      return snapshot();
    },

    pause(now: Seconds): PlayerState {
      if (status !== 'running') {
        return snapshot();
      }
      advance(now);
      status = 'paused';
      runningSince = undefined;
      // The outstanding write is forgotten rather than awaited: whatever it was
      // for, the rider has stopped, and the next tick after a resume decides
      // afresh. Keeping it would leave the player refusing to write on resume
      // until an acknowledgement that may never come.
      abandonWrite();
      inForce = undefined;
      // ADR 0048 D-8, item 1: a pause discards a waiting re-plan.
      waiting = undefined;
      intent = { kind: 'release', reason: 'Paused.' };
      return snapshot();
    },

    resume(now: Seconds): PlayerState {
      if (status !== 'paused') {
        return snapshot();
      }
      status = 'running';
      runningSince = now;
      // ⚠️ The ONE place the offset is rebased, and neither `pause` nor
      // `linkLost` does it too. Resume is the only way out of `paused`, and
      // `advance` reads nothing while paused because `runningSince` is
      // cleared — so an assignment on the way in would be a second copy of
      // this decision that no test could tell had gone stale. Mutation-tested:
      // deleting the same line from either of those two left the suite green.
      elapsedAtResume = elapsed;
      // Forget what was last asked for, so the first tick after a resume
      // writes even when the target is the one from before the pause: the
      // session eased the trainer to its floor on the way in, so the machine
      // is not holding it any more. A rider pressing resume should feel the
      // trainer pick up.
      lastAsked = undefined;
      // #3620: and the power pedalled while paused is not judged against it.
      judgedAgainst = undefined;
      // H11 reads "no state past its BLOCK", not past a pause. The hold settles
      // again, never starts higher than it was, and keeps an overshoot latch
      // (D-9: no failure raises a target).
      activeHold?.hold.resumed(now);
      holdStatus = undefined;
      return snapshot();
    },

    suspended(from: Seconds, now: Seconds): PlayerState {
      if (status !== 'running' || runningSince === undefined) {
        return snapshot();
      }
      const since = Math.max(from, runningSince);
      if (now > since) {
        // `elapsed` is `elapsedAtResume + (now - runningSince)`, so moving the
        // stretch's start on by the gap stops the clock for it without a
        // second place that rebases the offset (@see resume).
        runningSince += now - since;
      }
      return snapshot();
    },

    acknowledge(written: Watts): PlayerState {
      pending = undefined;
      holdCheckpoint = undefined;
      // ⚠️ `lastAsked` deliberately keeps what was ASKED FOR, not `written`.
      // `setTargetPower` quantises, so a readback of 151 W against an ask of
      // 150 W is an ordinary acknowledgement rather than a change — and a
      // comparison against the readback would therefore differ on every tick
      // and rewrite the same target forever. What the machine holds is worth
      // showing a rider, so it is kept and reported; it is not what the next
      // tick's decision is made against.
      held = written;
      return snapshot();
    },

    writeFailed(): PlayerState {
      abandonWrite();
      // Forget what was asked for too, so the next tick counts as a change and
      // tries again rather than deciding nothing has moved. This — a refused,
      // timed-out or superseded write — is the one way an unchanged target is
      // written twice (#542).
      lastAsked = undefined;
      return snapshot();
    },

    notSent(): PlayerState {
      unsentAsk = lastAsked;
      abandonWrite();
      lastAsked = undefined;
      return snapshot();
    },

    linkLost(now: Seconds): PlayerState {
      if (status === 'running') {
        advance(now);
      }
      status = status === 'finished' ? 'finished' : 'paused';
      runningSince = undefined;
      abandonWrite();
      inForce = undefined;
      // ADR 0048 D-8, item 1: so does a lost link.
      waiting = undefined;
      intent = {
        kind: 'release',
        reason: 'The trainer disconnected, so the workout is paused. Nothing has been lost.',
      };
      return snapshot();
    },

    stop(): PlayerState {
      status = 'finished';
      runningSince = undefined;
      pending = undefined;
      inForce = undefined;
      waiting = undefined;
      intent = { kind: 'finished' };
      return snapshot();
    },

    revise(next: WorkoutTimeline): boolean {
      if (status !== 'running') {
        return false;
      }
      const riding = segmentAt(timeline, seconds(elapsed));
      if (riding === undefined) {
        return false;
      }
      // The end of the BLOCK, not of the segment: an intervals block is many
      // segments, and a revision read between two of them would change a
      // block the rider is still in.
      let boundary: number = riding.endsAt;
      for (const segment of timeline.segments) {
        if (segment.block === riding.block && segment.endsAt > boundary) {
          boundary = segment.endsAt;
        }
      }
      const before = timeline.segments.filter((segment) => segment.startsAt < boundary);
      const revised = next.segments;
      // A revision with fewer segments here has no `other` to match; one with
      // more would have to differ in an earlier `endsAt`.
      if (
        !before.every((segment, index) => {
          const other = revised[index];
          return other !== undefined && sameSegment(segment, other);
        })
      ) {
        return false;
      }
      // A revision that lengthens the block being ridden (more repeats) keeps
      // every ridden segment equal and adds the rest after them, so it must
      // also have left the block by the segment after `before`.
      if (revised[before.length]?.block === riding.block) {
        return false;
      }
      waiting = { timeline: next, at: boundary };
      return true;
    },

    keepPlan(): boolean {
      const had = waiting !== undefined;
      waiting = undefined;
      return had;
    },

    plan: () => ({ riding: timeline, waiting: waiting?.timeline }),
  };
}
