// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The first-ride walkthrough: a script over the rotation** — #3425, epic
 * #3296, [ADR 0101](../../../../../docs/adr/0101-the-ai-group-ride.md).
 *
 * One slow rotation, with each step explained **before** it happens, in the
 * order clubs teach it: hold a wheel; take a short pull at the same speed;
 * pull off, drift back and get back on. The cue selector
 * (`@onyourleft/domain` §`stepCues`) says an event when it happens; this
 * says the next step before it, then lets it happen.
 *
 * ## A script, not a rule
 *
 * {@link stepWalkthrough} reads what the line did and **writes nothing back**:
 * no step waits for the words, and no rule of the rotation waits for a step.
 * The script is a ratchet over {@link WALKTHROUGH_STEPS}: each step reads the
 * rider's role and the line's facts, and moves the walkthrough on to the
 * furthest step they show, never back. So a rider who does something else
 * moves the walkthrough to the step they are on, and a rider who never
 * presses pull off is brought round by the fade rule and the steps follow.
 * A rider who neither presses nor fades is brought round by the hand-over
 * (#3499: the next rider comes through, and they drop to second wheel): that
 * is a turn of the line too, so the walkthrough ends there, *done*, and the
 * stale *Pull off now* goes with it (#3542). No drift back happened, so
 * *ease* and *the last wheel is coming* are not said.
 *
 * | Step | Shown from | Names |
 * |---|---|---|
 * | `hold-wheel` | the start | the end of `forming` |
 * | `turn-coming` | the line formed, the rider one change from `second-wheel` | `second-wheel` |
 * | `on-front` | `second-wheel` | `on-front` |
 * | `pull-off` | the rotation asks for the pull-off (`pull-off-due`) | `drifting-back` |
 * | `ease` | the rider's press ({@link walkthroughPressed}), or `drifting-back` | `latching`: the line has passed |
 * | `last-wheel` | `latching`: the line has passed and the rider closes onto its last wheel | back on the last wheel |
 * | `done` | back on a wheel after the pull, or brought round from `pull-off` | nothing: the walkthrough is complete |
 *
 * The drift back is short: on the line's odometer the rider who pulls off is
 * level with the last wheel within a few seconds, so *ease* and *the last
 * wheel is coming* are each on the line for a second or two. The rotation
 * is not slowed to lengthen them (the issue's requirement 4).
 *
 * ## The one way out
 *
 * A rider who sits in ends it ({@link walkthroughSatIn}): one sentence, and
 * the ride carries on with the ordinary cues. Each sentence is the HUD's
 * (`hud/group-ride-hud.ts` §`GROUP_RIDE_WALKTHROUGH_TEXT`).
 *
 * Pure: no clock, no draw. Nothing here reaches a trainer.
 */

import type { LinePhase, RiderRole } from '@onyourleft/domain';

/** The walkthrough's steps, in the order a rotation meets them. */
export const WALKTHROUGH_STEPS = [
  'hold-wheel',
  'turn-coming',
  'on-front',
  'pull-off',
  'ease',
  'last-wheel',
  'done',
] as const;

/** One of {@link WALKTHROUGH_STEPS}. */
export type WalkthroughStep = (typeof WALKTHROUGH_STEPS)[number];

/** How a walkthrough ended: one whole rotation, or the rider sat in. */
export type WalkthroughEnd = 'completed' | 'sat-in';

/** A walkthrough between steps: plain data. */
export interface Walkthrough {
  /** The step the rider is on. */
  readonly step: WalkthroughStep;
  /** How it ended, or `undefined` while it runs. */
  readonly ended: WalkthroughEnd | undefined;
}

/** A walkthrough at the start of its ride. */
export const WALKTHROUGH_START: Walkthrough = { step: 'hold-wheel', ended: undefined };

/** What {@link stepWalkthrough} reads of one tick of the line. */
export interface WalkthroughView {
  readonly phase: LinePhase;
  /** The rider's role. */
  readonly role: RiderRole;
  /** The rider's place in the line's order, 0 the front; `-1` while they are aside. */
  readonly place: number;
  /** Whether the rotation asked the rider to pull off in this tick. */
  readonly askedToPullOff: boolean;
}

const at = (step: WalkthroughStep): number => WALKTHROUGH_STEPS.indexOf(step);

/** `walk` moved on to `step`, never back. */
function onTo(walk: Walkthrough, step: WalkthroughStep): Walkthrough {
  return at(step) > at(walk.step) ? { ...walk, step } : walk;
}

/** Whether `role` is a seat on a wheel in the line: where a rider who has drifted back is back in it. */
function onAWheel(role: RiderRole): boolean {
  return role === 'second-wheel' || role === 'in-line' || role === 'last-wheel';
}

/** The walkthrough after one tick of the line. An ended one is unchanged. @see the module note */
export function stepWalkthrough(walk: Walkthrough, view: WalkthroughView): Walkthrough {
  if (walk.ended !== undefined) return walk;
  let next = walk;
  if (view.phase !== 'forming' && view.place >= 0 && view.place <= 2) {
    next = onTo(next, 'turn-coming');
  }
  if (view.role === 'second-wheel' || view.role === 'on-front') next = onTo(next, 'on-front');
  if (view.role === 'on-front' && view.askedToPullOff) next = onTo(next, 'pull-off');
  if (view.role === 'drifting-back') next = onTo(next, 'ease');
  if (view.role === 'latching') next = onTo(next, 'last-wheel');
  // From *pull off* on, a rider back on a wheel has been round: by their press
  // and the drift back, or brought round with no press (#3542: the next rider
  // came through, #3499, and they are on second wheel).
  if (at(next.step) >= at('pull-off') && onAWheel(view.role)) {
    return { step: 'done', ended: 'completed' };
  }
  return next;
}

/** The walkthrough once a pull-off press was taken: on to `ease`, before the line puts the rider aside. */
export function walkthroughPressed(walk: Walkthrough): Walkthrough {
  return walk.ended === undefined ? onTo(walk, 'ease') : walk;
}

/** The walkthrough once the rider chose to sit in: ended, on the step they were on. */
export function walkthroughSatIn(walk: Walkthrough): Walkthrough {
  return walk.ended === undefined ? { ...walk, ended: 'sat-in' } : walk;
}
