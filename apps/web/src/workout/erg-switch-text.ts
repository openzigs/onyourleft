// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every word about the rider's ERG switch and the flat road of a free stretch
 * — #3619. One module, so the panel, its tests and a later screen (the game's
 * HUD) cannot word the same state two ways.
 *
 * ⚠️ **Draft wording for the owner.**
 */

/** The switch, while ERG is on: pressing it takes the trainer out of ERG. */
export const ERG_OFF_BUTTON = 'Switch ERG off';

/** The switch, while ERG is off: pressing it writes the block's target again. */
export const ERG_ON_BUTTON = 'Switch ERG back on';

/**
 * Said while the rider has ERG off — the answer to their own press, so a
 * screen says it `live` (#445's rule). What changed, what did not, and the way
 * back is the button above it.
 */
export const ERG_IS_OFF =
  'ERG is off. The trainer rides like a flat road, so pedal harder to go harder. The timer and the targets carry on as a guide.';

/**
 * What the trainer holds while it is on the flat road of a free stretch — a
 * free-ride block, a short sprint, or ERG off: no target at all, which is
 * why the panel's "Holding … W." line cannot be used.
 */
export const ON_A_FLAT_ROAD = 'The trainer is riding a flat road, with no target.';
