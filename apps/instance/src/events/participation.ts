// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **May this rider take part in a planned ride** (#5129, ADR 0128 D-16.1): one
 * question, asked in one place, with three answers.
 *
 * - `member` — yes.
 * - `guest` — yes, as somebody a member brought or on a trial. Nothing here
 *   answers it yet.
 * - `no` — not now. The rider still sees the list and an event's page
 *   (ADR 0129): only taking part is withheld.
 *
 * On every instance the answer is `member` for everybody, until an operator's
 * own setting says otherwise. No such setting exists, and adding one is a
 * change to {@link everybodyIsAMember}'s one caller, not to a route.
 *
 * ⚠️ It is asked only of a rider the handler already let in: signed in,
 * confirmed and not suspended (D-2.1). It decides no other thing, the 18 or
 * over statement of D-2.3 included.
 */

import type { Caller } from '../auth/identity.ts';

export type Participation = 'member' | 'guest' | 'no';

export type MayTakePart = (caller: Caller) => Promise<Participation>;

/** The answer until an operator's setting says otherwise. */
export const everybodyIsAMember: MayTakePart = () => Promise.resolve('member');
