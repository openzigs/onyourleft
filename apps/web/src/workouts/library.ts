// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A saved workout as a row a rider reads — #14.
 *
 * Pure, and separate from the view for `library/`'s reason: what a row *says*
 * is a decision worth testing on its own, and a decision embedded in JSX is one
 * that gets asserted by rendering a component and reading its text.
 *
 * ## What a row does NOT carry
 *
 * ⚠️ **No load, no stress score, no "this workout is worth 84 points".** Every
 * such number is a function of the rider's threshold, and #78's own rule is
 * that a threshold is optional and never substituted (`analysis/thresholds.ts`
 * is the single place in this program that supplies a default, and it says so).
 * A library row that quoted a load would be quoting one threshold's answer for
 * a workout that is deliberately threshold-independent — the whole reason a
 * target is a *share* rather than watts.
 *
 * What a row carries instead is what the workout says about itself: how long it
 * lasts, how it is built, and how hard its hardest block asks the rider to go
 * **relative to their own threshold**. That last one is a ratio, so it is true
 * for every rider.
 */

import {
  expandWorkout,
  workoutBlockText,
  workoutDurationText,
  workoutPercent,
  workoutShapeText,
  type Workout,
  type WorkoutBlock,
  type WorkoutTimeline,
} from '@onyourleft/domain';
import type { WorkoutRecord } from '@onyourleft/store';

import { zoneLabel } from '../design/ZoneKey';
import { bandOf } from './block-chart';

export interface WorkoutRow {
  readonly id: string;
  readonly name: string;
  /** Total riding time, in seconds. */
  readonly totalSeconds: number;
  /** `"1 h 12 min"`. The unit a session is discussed in. */
  readonly duration: string;
  /** How many blocks the rider wrote, NOT how many segments they expand to. */
  readonly blockCount: number;
  /**
   * `"4 × 3 min at 110%, 10 min steady, a ramp"` — the shape, in words.
   *
   * Words rather than a chart, and that is #48's rule rather than a placeholder:
   * a workout's structure has to be readable without seeing it, and a screen
   * that only draws it is one where the structure is unavailable to a screen
   * reader. A chart may sit beside this; it may not replace it — and since
   * #1043 one does (`BlockChart.tsx`), `aria-hidden` beside these words.
   */
  readonly shape: string;
  /**
   * The highest target in the workout, as a percentage of threshold, or
   * `undefined` for a workout that is all free riding.
   */
  readonly hardestPercent: number | undefined;
}

/**
 * A duration, a share as a percentage, and one block, in words. Since #1100
 * they are `packages/domain`'s (`workout/describe.ts`), so the instance
 * agent's `workouts` tool says a workout's shape in this same sentence: the
 * names here are the ones every caller in this client already uses.
 */
export {
  workoutBlockText as blockText,
  workoutDurationText as durationText,
  workoutPercent as percentOf,
};

/** One value and its unit, as a `Reading` draws them. */
export interface DurationReading {
  readonly value: string;
  readonly unit: string;
}

/**
 * A length as value-unit pairs — #3665, for a card's `Reading`: `3720` →
 * `1 h` and `2 min`, two pairs, so each number is drawn large beside its own
 * small unit (#1000). The pairs joined by a space are
 * {@link durationText}'s words exactly, which is what a screen reader reads.
 */
export function durationReadings(totalSeconds: number): readonly DurationReading[] {
  const whole = Math.max(0, Math.round(totalSeconds));
  if (whole < 60) {
    return [{ value: String(whole), unit: 's' }];
  }
  const minutes = Math.round(whole / 60);
  if (minutes < 60) {
    return [{ value: String(minutes), unit: 'min' }];
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const inHours = { value: String(hours), unit: 'h' };
  return rest === 0 ? [inHours] : [inHours, { value: String(rest), unit: 'min' }];
}

/**
 * A card's fact for its hardest target — #3665: `"hardest 89% of threshold"`,
 * opening with `lead` (`"hardest"` mid-line, `"Hardest"` at its start), or
 * `"No target"` for a workout with none.
 */
export function hardestFact(hardestPercent: number | undefined, lead: string): string {
  return hardestPercent === undefined
    ? 'No target'
    : `${lead} ${String(hardestPercent)}% of threshold`;
}

/** The highest target anywhere in the workout, or `undefined` if there is none. */
export function hardestShare(workout: Workout): number | undefined {
  let hardest: number | undefined;
  const consider = (value: number): void => {
    hardest = hardest === undefined || value > hardest ? value : hardest;
  };
  for (const block of workout.blocks) {
    switch (block.kind) {
      case 'steady':
        consider(block.target);
        break;
      case 'ramp':
        // Both ends, because a ramp DOWN from 120% is as hard as one up to it
        // and reading only `to` would call it easy.
        consider(block.from);
        consider(block.to);
        break;
      case 'intervals':
        consider(block.hardTarget);
        // The easy target too: an "easy" leg written at 95% is a workout with
        // no recovery in it, and a row that hid that would be describing a
        // gentler session than the one the rider is about to ride.
        consider(block.easyTarget);
        break;
      case 'free-ride':
        break;
      case 'heart-rate-hold':
        // The most the hold may ask for, which is how hard the block can be.
        consider(block.ceilingShare);
        break;
    }
  }
  return hardest;
}

/**
 * Turn a stored workout into a row.
 *
 * ⚠️ **The total comes from `expandWorkout`, not from summing the blocks
 * here.** An intervals block's length is `repeats × (hard + easy)` and writing
 * that arithmetic again is how a row comes to disagree with the clock the rider
 * watches. The expansion is the one place that knows, and it is cheap.
 *
 * A caller that has already expanded the workout — the Workouts list, which
 * draws the timeline on the card (#941) — hands it in rather than expanding it
 * a second time. It must be `record.workout`'s own expansion.
 */
export function workoutRow(
  record: WorkoutRecord,
  timeline: WorkoutTimeline = expandWorkout(record.workout),
): WorkoutRow {
  const hardest = hardestShare(record.workout);
  return {
    id: record.id,
    name: record.name,
    totalSeconds: timeline.totalSeconds,
    duration: workoutDurationText(timeline.totalSeconds),
    blockCount: record.workout.blocks.length,
    shape: workoutShapeText(record.workout),
    hardestPercent: hardest === undefined ? undefined : workoutPercent(hardest),
  };
}

/** What each kind of block is called — the builder's picker and the blocks table say the same word. */
export const BLOCK_KIND_WORDS: Readonly<Record<WorkoutBlock['kind'], string>> = {
  steady: 'Steady',
  intervals: 'Intervals',
  ramp: 'Ramp',
  'free-ride': 'Free ride',
  // #1241: ADR 0048 D-12's name for it, and none of the names it rules out.
  'heart-rate-hold': 'Heart-rate hold',
};

/**
 * One row of a saved workout's blocks table — #3666: the block as the rider
 * wrote it, one row per block, so an intervals block is ONE row and the table
 * is never longer than the builder's list.
 */
export interface BlockTableRow {
  /** The kind, and the rider's own label after it where there is one. */
  readonly block: string;
  /** How long the whole block lasts — every repeat of an intervals block. */
  readonly length: string;
  /** What it asks for, as shares of threshold; an intervals block in the domain's own words. */
  readonly target: string;
  /** The power zone of each target, by number and name (SC 1.4.1), or "None". */
  readonly zone: string;
}

/** `0.6` → `"2 Endurance"`. */
const zoneOf = (share: number): string => zoneLabel('power', bandOf(share));

/** Two zones, or one where both ends fall in the same zone. */
function zonesOf(first: number, second: number, joiner: string): string {
  const a = zoneOf(first);
  const b = zoneOf(second);
  return a === b ? a : `${a}${joiner}${b}`;
}

/**
 * A block as a table row — #3666. No watts: every target is a percentage of
 * the rider's own threshold, this module's rule.
 */
export function blockTableRow(block: WorkoutBlock): BlockTableRow {
  const kind = BLOCK_KIND_WORDS[block.kind];
  const named = block.label === undefined || block.label === '' ? kind : `${kind}: ${block.label}`;
  const pct = (share: number): string => `${String(workoutPercent(share))}%`;
  switch (block.kind) {
    case 'steady':
      return {
        block: named,
        length: workoutDurationText(block.seconds),
        target: `${pct(block.target)} of threshold`,
        zone: zoneOf(block.target),
      };
    case 'ramp':
      return {
        block: named,
        length: workoutDurationText(block.seconds),
        target: `${pct(block.from)} to ${pct(block.to)} of threshold`,
        zone: zonesOf(block.from, block.to, ' to '),
      };
    case 'intervals':
      return {
        block: named,
        length: workoutDurationText(block.repeats * (block.hardSeconds + block.easySeconds)),
        // The domain's own sentence for the block: "5 × 2 min at 105%, 2 min at 55%".
        target: workoutBlockText(block),
        zone: zonesOf(block.hardTarget, block.easyTarget, ', then '),
      };
    case 'free-ride':
      return {
        block: named,
        length: workoutDurationText(block.seconds),
        target: 'None: the trainer is released',
        zone: 'None',
      };
    case 'heart-rate-hold':
      return {
        block: named,
        length: workoutDurationText(block.seconds),
        target:
          `${String(block.range.low)}–${String(block.range.high)} bpm, from ` +
          `${pct(block.startShare)}, at most ${pct(block.ceilingShare)} of threshold`,
        zone: `${zoneOf(block.startShare)} at the start`,
      };
    default: {
      const unhandled: never = block;
      throw new Error(`unreachable: ${JSON.stringify(unhandled)}`);
    }
  }
}
