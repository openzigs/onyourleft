// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The controls a rider presses DURING a ride, by name — #669.
 *
 * The owner's ruling of 2026-09-27: ride-time controls — *Start*, *Pause*,
 * *End* and *Set target* — get a **48 px** touch target, and everything else
 * stays at `.oyl-button`'s 44 (#316, WCAG 2.2 SC 2.5.5, AAA — not SC 2.5.8,
 * which is the AA criterion and is 24). 48 × 48 is Android's own
 * accessibility guidance, and in a WebView one CSS px is one dp.
 *
 * ⚠️ **This list is the ruling, written down where a test can walk it.** Each
 * entry is a control a rider can put on the screen, named the way a rider
 * reads it (its accessible name), on the surface that renders it.
 * `browser/ride-targets.browser.spec.ts` renders every surface, finds every
 * entry, and fails when one is not found — so a control added here that no
 * scene renders is a red build rather than a silent pass — and measures each
 * the three ways #316 measures a button. `ride-time-controls.test.tsx` checks
 * the same list against the components in jsdom, which is the fast half.
 *
 * What is deliberately NOT on it:
 *
 * - **A workout's own pause.** There is none: the ride's *Pause* pauses the
 *   workout with it (`WorkoutPanel.tsx` §`STATUS_TEXT` member `paused`), and
 *   that *Pause* is on this list.
 * - ***End ERG***, beside *Set target*. It is measured as the ORDINARY button
 *   the ruling leaves at 44, in the same form, which is what shows the size
 *   did not leak through a container.
 * - ***Start a new ride*** after a stopped ride, the recovery offer's three
 *   controls, and the HUD's *Trainer notice* and *Stop side camera*. None is
 *   pressed at the bars mid-ride, and the ruling names four actions, not a
 *   screen.
 * - ***Done*** and *Open this ride* on the result card after a saved ride
 *   (#1042). The card exists only once a ride is over, so neither is pressed
 *   to move a ride on; both are the ordinary 44 px.
 *
 * Test-facing: nothing in production reads this module. Every control on it
 * is sized at its own call site — `Button`'s `size="ride"`, or
 * `design/Button.tsx` §`RIDE_SIZE_CLASS` on the HUD's own buttons — and the
 * list is what holds those call sites to the ruling.
 */

/** Where a ride-time control is rendered. */
export type RideTimeSurface =
  'ride-screen' | 'trainer-panel' | 'workout-panel' | 'game-hud' | 'stage-chooser';

export interface RideTimeControl {
  readonly surface: RideTimeSurface;
  /**
   * The accessible name, whitespace collapsed. For the workout's start this is
   * a PREFIX, because the control is named after the workout.
   */
  readonly name: string;
  readonly match: 'exact' | 'prefix';
}

/** The smallest a ride-time control may be, in CSS px, in both axes. */
export const RIDE_TIME_TARGET_PIXELS = 48;

/** How far apart two ride-time controls must be, box to box — Android's 8 dp. */
export const RIDE_TIME_SPACING_PIXELS = 8;

export const RIDE_TIME_CONTROLS: readonly RideTimeControl[] = [
  // `views/RideView.tsx` §`RideControls`.
  { surface: 'ride-screen', name: 'Start recording', match: 'exact' },
  { surface: 'ride-screen', name: 'Pause', match: 'exact' },
  { surface: 'ride-screen', name: 'Resume', match: 'exact' },
  // #1318: a lap taken by hand, pressed at the bars on a ride with no course.
  { surface: 'ride-screen', name: 'Lap', match: 'exact' },
  { surface: 'ride-screen', name: 'Stop', match: 'exact' },
  // #2349: the end-of-ride question's three answers (`ride/EndRideQuestion.tsx`),
  // which took the place of *Yes, stop the ride*. Pressed at the bars.
  { surface: 'ride-screen', name: 'Save ride', match: 'exact' },
  { surface: 'ride-screen', name: 'Discard ride', match: 'exact' },
  { surface: 'ride-screen', name: 'Keep riding', match: 'exact' },
  // #1433: the zoom between the top two readings, larger, and every one chosen.
  { surface: 'ride-screen', name: 'Zoom', match: 'exact' },
  // #1432: the touch lock, pressed at the bars before the rain.
  { surface: 'ride-screen', name: 'Lock', match: 'exact' },
  // `ride/TrainerPanel.tsx`: the take-control step is pressed at the bars.
  { surface: 'trainer-panel', name: 'Ask the trainer for control', match: 'exact' },
  { surface: 'trainer-panel', name: 'Set target', match: 'exact' },
  // `ride/WorkoutPanel.tsx`.
  { surface: 'workout-panel', name: 'Ride ', match: 'prefix' },
  // Owner decision D1 (#3833): the workout's one end action, which saves the
  // ride; in a threshold test's cool-down *Finish and save ride*, with *Discard
  // ride* beside it (named as the question's, whose entry above it is).
  // *Keep riding without the workout*, under More, ends the workout mid-ride
  // as *End workout* did.
  { surface: 'workout-panel', name: 'End workout and save', match: 'exact' },
  { surface: 'workout-panel', name: 'Finish and save ride', match: 'exact' },
  { surface: 'workout-panel', name: 'Keep riding without the workout', match: 'exact' },
  // #1244, ADR 0048 D-7: the one control over a re-plan, shown while an
  // accepted move waits for the next block. Pressed at the bars, mid-block.
  { surface: 'workout-panel', name: 'Keep the plan', match: 'exact' },
  // #1244's review, ADR 0048 D-7: the mid-workout switch-off, beside the
  // workout's end action while a workout runs with re-plans on.
  { surface: 'workout-panel', name: 'Switch re-plans off', match: 'exact' },
  // #3619: the rider's ERG switch, beside the end action on a trainer that can
  // ride a flat road — *Switch ERG off* and *Switch ERG back on*. Mid-interval.
  { surface: 'workout-panel', name: 'Switch ERG ', match: 'prefix' },
  // `game/hud/HudPanel.tsx` and `game/SoundControls.tsx`.
  { surface: 'game-hud', name: 'Pause', match: 'exact' },
  // The same HUD control while the ride is paused (#710's review).
  { surface: 'game-hud', name: 'Resume', match: 'exact' },
  { surface: 'game-hud', name: 'End ride', match: 'exact' },
  // #2349: the same question in the HUD, opened by *End ride*.
  { surface: 'game-hud', name: 'Save ride', match: 'exact' },
  { surface: 'game-hud', name: 'Discard ride', match: 'exact' },
  { surface: 'game-hud', name: 'Keep riding', match: 'exact' },
  // #1482: the touch lock on the HUD, pressed at the bars before the rain.
  { surface: 'game-hud', name: 'Lock', match: 'exact' },
  // #785: a private race waiting on its line — the rider who made it starts it.
  { surface: 'game-hud', name: 'Start the race', match: 'exact' },
  // #3621: a group ride standing under the rider's own pause of the recording —
  // the control that resumes it, pressed at the bars to set off.
  { surface: 'game-hud', name: 'Resume ride', match: 'exact' },
  { surface: 'game-hud', name: 'Mute sounds', match: 'exact' },
  // #788: *Report* on the HUD in a room — #789's control, pressed at the bars
  // to report the rider followed. A PREFIX: it is named for them ("Report Bea").
  // Its three reasons are not on the list: on a phone on its side they share
  // one row at the row's own height (`theme.css` §"#789").
  { surface: 'game-hud', name: 'Report ', match: 'prefix' },
  // #1244: *Keep the plan* in the game too, while an accepted re-plan waits,
  // so a rider does not leave the game to refuse a change.
  { surface: 'game-hud', name: 'Keep the plan', match: 'exact' },
  // #940: the trainer game's pre-ride chooser, `game/StageChooser.tsx`. Its
  // *Ride* starts the ride, so it is *Start* in the ruling's four. A PREFIX,
  // because it is named after the route ("Ride Quarry climb").
  { surface: 'stage-chooser', name: 'Ride ', match: 'prefix' },
  // #1992, PR #2113's ruling: *Preview without a trainer* starts a ride too
  // (a simulated one), so it is *Start* as well. A PREFIX, named after the route.
  { surface: 'stage-chooser', name: 'Preview ', match: 'prefix' },
];

/** Whether a control's accessible name is the one an entry names. */
export function namesControl(entry: RideTimeControl, name: string): boolean {
  return entry.match === 'exact' ? name === entry.name : name.startsWith(entry.name);
}
