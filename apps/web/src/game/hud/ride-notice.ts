// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Light ride notices** — #2388: a short line in the HUD's notice cell that
 * the rider would like to know without stopping, shown for
 * {@link RIDE_NOTICE_SECONDS} of ride and then gone on its own.
 *
 * ## What one may be, and what it may never be
 *
 * - **Never the only place something safety-related is said.** A ride notice
 *   is nice-to-know: a riding streak. Everything about the trainer, a workout,
 *   the recording or a room stays in the notices it has always had
 *   (`HudPanelProps.notices`), which a ride notice gives way to.
 * - **Never over the ride controls, and never taking focus.** It is drawn in
 *   the notice cell, and only when that cell is otherwise empty (no notice,
 *   no open standing notice, no lap): `HudCore.tsx` decides from what IS
 *   rendered, as it does for a lap (`HudPanelProps.lapNotice`). It is text,
 *   with nothing to press.
 * - **Said once, politely.** With announcements on, the HUD's one region says
 *   it (`announce.ts` rank 5j, the lowest event), owed until said and taken
 *   back once the notice has gone. With them off, the notice is itself a
 *   polite status message (`StatusMessage` `live`), as a lap's is, so a
 *   screen-reader rider still meets it once and never twice.
 * - **Held back in a race and while *Lock* is on** ({@link rideNoticeHeld}):
 *   a race is the rider's whole attention, and a rider who locked the screen
 *   asked for it to be left alone. A notice held back is shown later in the
 *   ride if the hold lifts; one that was showing when *Lock* went on goes.
 *
 * ## Where one comes from
 *
 * **Only this device**, so a rider with no instance loses nothing (CLAUDE.md
 * §1): the streak is worked out from the rides saved here
 * (`game/ride-streak.ts`, `progress/progress.ts` §`deriveProgress`). An
 * upcoming event from the rider's instance would be a second source and is
 * not here: it needs the instance to say what its events are, which it does
 * not today.
 *
 * ⚠️ Draft wording awaiting the owner's approval.
 */

/** How long a ride notice stays, in seconds of ride. Chosen: a line read at a glance. */
export const RIDE_NOTICE_SECONDS = 8;

/**
 * How far into the ride the first notice may come, in seconds of ride: after
 * the start's own notices (the road, the recording, the screen) have had the
 * cell. Chosen.
 */
export const RIDE_NOTICE_AFTER_SECONDS = 30;

/** The shortest streak worth a notice: one week is not yet a run. */
export const RIDE_NOTICE_LEAST_STREAK_WEEKS = 2;

/** One notice, as the HUD shows it. */
export interface RideNotice {
  /** The notice's label, which `StatusMessage` sets before its text. */
  readonly label: string;
  readonly text: string;
}

/** What a ride notice says. ⚠️ Draft wording for the owner. */
export const RIDE_NOTICE_TEXT = {
  streakLabel: 'Streak',
  streak: (weeks: number): string => `${String(weeks)} weeks in a row with a ride. Keep it going.`,
} as const;

/**
 * The streak's notice, from the weeks in a row this device has rides in, or
 * none: under {@link RIDE_NOTICE_LEAST_STREAK_WEEKS}, and with nothing read.
 */
export function streakNotice(weeks: number | undefined): RideNotice | undefined {
  if (weeks === undefined || !Number.isFinite(weeks) || weeks < RIDE_NOTICE_LEAST_STREAK_WEEKS) {
    return undefined;
  }
  return { label: RIDE_NOTICE_TEXT.streakLabel, text: RIDE_NOTICE_TEXT.streak(Math.floor(weeks)) };
}

/** Whether a ride notice is held back: in a race, and while *Lock* is on. */
export function rideNoticeHeld(ride: {
  readonly racing: boolean;
  readonly locked: boolean;
}): boolean {
  return ride.racing || ride.locked;
}

/** Whether a notice that began at `from` seconds of ride is still on at `elapsed`. */
export function rideNoticeOn(from: number, elapsed: number): boolean {
  return elapsed >= from && elapsed - from < RIDE_NOTICE_SECONDS;
}
