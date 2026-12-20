// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The recording's half of a room's draft strength — #4591, the owner's ruling
 * of 2026-12-20: *"a saved ride notes the draft strength ridden (the range,
 * if it changed)"*.
 *
 * The game hands over, on each frame of a ride in a room that drafts, the
 * strength the rider is being ridden at (`net/room-session.ts`
 * §`draftStrength`): the room's own in a race, the rider's in a group ride.
 * Nothing here decides a strength; it keeps the lowest and the highest seen
 * while the ride was recording, which is the range the saved ride says.
 */

import type { DraftStrengthFact } from '@onyourleft/store';

/**
 * The range so far with `percent` in it. A reading that is not a whole
 * percent from 0 to 100 changes nothing.
 */
export function noteDraftStrength(
  ridden: DraftStrengthFact | undefined,
  percent: number,
): DraftStrengthFact | undefined {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) return ridden;
  if (ridden === undefined) return { minimumPercent: percent, maximumPercent: percent };
  if (percent >= ridden.minimumPercent && percent <= ridden.maximumPercent) return ridden;
  return {
    minimumPercent: Math.min(ridden.minimumPercent, percent),
    maximumPercent: Math.max(ridden.maximumPercent, percent),
  };
}

/**
 * What a ride's page says of the strength it was ridden at: one figure, or
 * the range when it changed. ⚠️ Draft wording awaiting the owner's approval.
 */
export function draftStrengthText(fact: DraftStrengthFact): string {
  return fact.minimumPercent === fact.maximumPercent
    ? `${String(fact.maximumPercent)} %`
    : `${String(fact.minimumPercent)} to ${String(fact.maximumPercent)} %`;
}

/** The ride page's term for that row. ⚠️ Draft wording awaiting the owner's approval. */
export const DRAFT_STRENGTH_TERM = 'Draft strength';
