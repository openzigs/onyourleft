// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The hosted hold, as every screen outside the sync panel says it** (#3983).
 *
 * On an instance whose sign-up requires usernames — the hosted one — every
 * route marked `whileUnconfirmed: 'held'` (`apps/instance` §`route-kit.ts`)
 * answers `account_unconfirmed` (403) until the account's email address is
 * confirmed (#3910, ADR 0105 D-7). The rider has one thing to do, and it is
 * not to try again, so a screen that called such a route says that thing
 * ({@link ACCOUNT_UNCONFIRMED_TEXT}) in place of its general failure.
 *
 * The sync panel keeps its own sentence (`SyncPanel.tsx` §`SYNC_UNCONFIRMED_TEXT`,
 * approved 2026-12-08): it is said on the Instance screen itself, and says
 * what the next sync does.
 *
 * ⚠️ {@link ACCOUNT_UNCONFIRMED_TEXT} is draft wording for the owner's approval (#3983).
 */

/** The instance's code for a write the hosted sign-up holds (`apps/instance` §`errors.ts`). */
export const ACCOUNT_UNCONFIRMED_CODE = 'account_unconfirmed';

/**
 * What a screen says when its request was held. It names where the rider
 * confirms the address, as the sync panel's sentence does, from any screen.
 */
export const ACCOUNT_UNCONFIRMED_TEXT =
  'Your instance does this only once you confirm your email address. Open the mail it sent ' +
  'when you signed up and follow its link, or type its code under Recovery addresses on the ' +
  'Instance screen. If the code has expired, add the address there again for a new one.';

/** Whether an instance's answer is the hosted hold: a 403 naming {@link ACCOUNT_UNCONFIRMED_CODE}. */
export function isAccountUnconfirmed(
  answer: { readonly status: number; readonly body?: unknown } | undefined,
): boolean {
  if (answer?.status !== 403) return false;
  const code = (answer.body as { error?: { code?: unknown } } | null)?.error?.code;
  return code === ACCOUNT_UNCONFIRMED_CODE;
}
