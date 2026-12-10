// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What deleting a ride says — #1431, #1450 — in the History list's dialog and,
 * since #4009, in the one on the ride's own page, so the two cannot word it
 * differently.
 */

import type { InstanceKnown } from '../views/where-rides-are';

/**
 * What a delete does — #1431: said inside the confirmation. Until #1431 it
 * said "Deleting a ride cannot be undone", which is no longer true.
 */
export const DELETE_EXPLAINED_TEXT =
  'It moves to Recently deleted, at the foot of your list of rides, where you can bring it back for 30 days. After that it is removed from this device for good.';

/**
 * Said after {@link DELETE_EXPLAINED_TEXT} when this device has an instance —
 * #1450. A synced ride deleted here is deleted on the instance at the next sync
 * (`instance/sync.ts` rule 2), and restoring it from Recently deleted brings it
 * back on this device only.
 */
export const DELETE_ON_INSTANCE_TEXT =
  'A ride you synced is deleted from your instance at the next sync, and bringing it back restores it on this device only.';

/**
 * What the delete confirmation says — #1431, #1450.
 *
 * Until #1450 it said "There is no server and no backup" everywhere, which an
 * instance (ADR 0036) made false. The instance sentence is said only when one
 * is known to be connected: without one, or before the port has answered, the
 * dialog says nothing about a server either way — a rider who synced and then
 * disconnected still has a copy there, so it never says "no server", "no
 * backup" or "nowhere else". The platform changes nothing here since #1451
 * turned Android's own backup off, so it is not a parameter.
 */
export function deleteRideText(instance: InstanceKnown): string {
  return instance === 'connected'
    ? `${DELETE_EXPLAINED_TEXT} ${DELETE_ON_INSTANCE_TEXT}`
    : DELETE_EXPLAINED_TEXT;
}

/** Said inside the confirmation when the store refused the delete — #959. */
export const DELETE_FAILED_TEXT =
  'The ride could not be deleted, and it is still on this device. Try again, or keep the ride.';
