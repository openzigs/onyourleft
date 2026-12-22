// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The workout's next block, said BEFORE it starts — #398.
 *
 * ⚠️ **A safety question, read as one.** A sighted rider watches the next
 * interval approach on the screen; a rider who cannot see it meets the new
 * target in their legs, at the moment the trainer applies it. #394 announces
 * the block when it CHANGES; this announces it a rider-chosen number of
 * seconds before, which is a different claim and needs a different test.
 *
 * ## No new engine, no second clock
 *
 * `packages/domain`'s `segmentAt(timeline, elapsed + lead)` IS the lookahead:
 * the timeline is looked up, never replayed (`player.ts`), and `elapsed` is
 * the player's own offset — the ride's clock, rebased in exactly one place
 * (`player.ts` §`resume`). So a paused ride does not count down: its elapsed
 * does not move. This file reads no clock at all.
 *
 * ## What it says
 *
 * What changes, not only that something does: **harder**, **easier**, or
 * **the same effort**, and the block in words — `5 minutes at 95 percent of
 * your threshold`. ⚠️ **Never a watt figure.** The next target has not been
 * written, let alone acknowledged (`player.ts`: *"an interval has not begun
 * until its target is acknowledged"*), and a number the trainer may refuse is
 * a promise this client cannot keep. A share of threshold is the plan, and the
 * plan is what is known. At the last block it says the workout ends, rather
 * than naming a block that does not exist.
 *
 * Where the trainer holds no target through a free ride (#3619's flat road),
 * a change between a target and none says what the trainer will do instead of
 * which way the effort goes — #3686: "the trainer will stop holding a
 * target", "the trainer will hold a target again".
 */

import { seconds, segmentAt, type WorkoutSegment, type WorkoutTimeline } from '@onyourleft/domain';

import { plannedElapsed } from '../workout/now-next';
import type { WorkoutTestStage } from '../workout/workout-graph';
import { percentOf } from '../workouts/library';

export interface Upcoming {
  /** When the change happens, as the player's elapsed seconds. Keys "once per boundary". */
  readonly boundary: number;
  readonly sentence: string;
}

/** A length of time as it is heard: `30 seconds`, `5 minutes`, `1 hour 10 minutes`. */
function spokenLength(totalSeconds: number): string {
  const whole = Math.max(0, Math.round(totalSeconds));
  if (whole < 60) return `${String(whole)} ${whole === 1 ? 'second' : 'seconds'}`;
  const minutes = Math.round(whole / 60);
  if (minutes < 60) return `${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const head = `${String(hours)} ${hours === 1 ? 'hour' : 'hours'}`;
  return rest === 0 ? head : `${head} ${String(rest)} minutes`;
}

/**
 * A segment in words. A ramp says both ends; a free ride says what the trainer
 * is doing through it.
 *
 * ⚠️ A free ride said "with no target" until PR #444's review, and a reviewer
 * who remembers that is reading the old file. Since #441 the session eases a
 * free-ride block by writing the machine's own lowest ERG target
 * (`workout/session.ts` §`ease`) — on every trainer, including one a Stop used
 * to free — so there IS a target, the least the machine will hold.
 */
function spokenSegment(segment: WorkoutSegment, of: string, flatRoad: boolean): string {
  const length = spokenLength(segment.endsAt - segment.startsAt);
  if (segment.from === undefined || segment.to === undefined) {
    // #3686: where the trainer takes a flat road (#3619) it holds no target
    // through a free ride, which may be the hardest part of a test.
    return flatRoad
      ? `${length} of free riding, at your own effort`
      : `${length} of free riding, with the trainer at its lightest`;
  }
  if (segment.from === segment.to) {
    return `${length} at ${String(percentOf(segment.from))} percent of ${of}`;
  }
  return `${length} rising from ${String(percentOf(segment.from))} to ${String(
    percentOf(segment.to),
  )} percent of ${of}`;
}

/** Which way the effort moves across the boundary, in a word a rider can prepare for. */
function direction(current: WorkoutSegment, next: WorkoutSegment): string {
  const before = current.to;
  const after = next.from;
  if (after === undefined) return 'easing off';
  if (before === undefined) return 'harder';
  if (after > before + 1e-9) return 'harder';
  if (after < before - 1e-9) return 'easier';
  return 'the same effort';
}

/**
 * What the trainer does through a free ride — #3686. `flatRoad`: it takes
 * simulation parameters (#3619), so a free ride is ridden as a flat road
 * holding no target. Otherwise a free ride is eased to the trainer's lowest
 * target (#441). `ergOff`: the rider switched ERG off (#3619), so no block
 * holds a target and no change of mode is said.
 */
export interface FreeRideTrainer {
  readonly flatRoad: boolean;
  readonly ergOff?: boolean | undefined;
}

/**
 * The next change, when it is within `lead` seconds of `elapsed`, or nothing.
 *
 * @param elapsed the player's own offset — the ride's clock, never a wall one.
 * @param against what the shares are of — #3682: a starting point is said as
 * "your starting point", never as a threshold the rider does not have.
 * @param test the threshold test's stage — #3832: once its effort has ended,
 * the cool-down is looked up where it is written, so no ramp step the rider
 * will never ride is said ahead (`workout/now-next.ts` §`plannedElapsed`).
 * The boundary returned is then on the written timeline, which is all a key
 * needs: one boundary, said once.
 * @param trainer what the trainer does through a free ride — #3686: where it
 * holds no target there, the sentence says so at each change of mode, in
 * place of which way the effort goes, which a free ride does not say.
 */
export function upcomingBlock(
  timeline: WorkoutTimeline,
  ridden: number,
  lead: number,
  against: 'own' | 'starting-point' = 'own',
  test?: WorkoutTestStage,
  trainer: FreeRideTrainer = { flatRoad: false },
): Upcoming | undefined {
  const elapsed = plannedElapsed(ridden, test);
  const current = segmentAt(timeline, seconds(Math.max(0, elapsed)));
  if (current === undefined) {
    return undefined;
  }
  // ⚠️ The lookahead, literally: where the plan will be `lead` seconds from
  // now. The same segment means no change inside the window.
  const ahead = segmentAt(timeline, seconds(Math.max(0, elapsed + lead)));
  if (ahead !== undefined && ahead.startsAt === current.startsAt) {
    return undefined;
  }
  const boundary = current.endsAt as number;
  const inSeconds = Math.max(1, Math.round(boundary - elapsed));
  const when = `In ${spokenLength(inSeconds)}`;
  // Past the end: the last block. Say the workout ends; do not invent a next.
  const next = segmentAt(timeline, seconds(boundary));
  if (next === undefined) {
    return { boundary, sentence: `${when}, the workout ends.` };
  }
  // #3682: a test ridden from a starting point never calls it a threshold.
  const block = spokenSegment(
    next,
    against === 'starting-point' ? 'your starting point' : 'your threshold',
    trainer.flatRoad,
  );
  // #3686: a change between a target and none, said as what the trainer will do.
  const modes = trainer.flatRoad && trainer.ergOff !== true;
  const freeNow = current.from === undefined;
  const freeNext = next.from === undefined;
  const change =
    modes && freeNext && !freeNow
      ? 'the trainer will stop holding a target'
      : modes && freeNow && !freeNext
        ? 'the trainer will hold a target again'
        : direction(current, next);
  return { boundary, sentence: `${when}: ${change} — ${block}.` };
}
