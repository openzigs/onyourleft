// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A username** (#3509, ADR 0105 D-2.2): a sign-in name, unique on the
 * instance, and never a public one. Other riders see the display name, as
 * before; the username is in no room, board or public page, and it is kept in
 * a table of its own (migration 0055) so that no read of an athlete carries it.
 *
 * The rules, ADR 0105 D-2.2's *author's choice* refined here:
 *
 * - 3 to 30 characters of `a-z`, `0-9`, `-` and `_`;
 * - **compared case-folded**: `Anna` and `anna` are one name, and it is the
 *   folded form that is stored and looked up;
 * - it starts with a letter or a digit, so no name is all punctuation;
 * - not one of {@link RESERVED_USERNAMES}, the project's and staff words a
 *   name could pass itself off as.
 *
 * On a self-hosted instance usernames are off unless the operator turns them
 * on (`OYL_INSTANCE_USERNAMES`, `config.ts` §`readUsernameMode`).
 */

/** The shortest username, in characters. */
export const USERNAME_MIN_LENGTH = 3;
/** The longest username, in characters. */
export const USERNAME_MAX_LENGTH = 30;

const SHAPE = /^[a-z0-9][a-z0-9_-]{2,29}$/;

/**
 * Names nobody may take: the project's own, and staff and system words a
 * rider could be misled by in a mail or a support conversation. Compared
 * after folding, and also with every `-` and `_` removed, so `on-your-left`
 * and `admin_` are refused with them.
 */
export const RESERVED_USERNAMES: readonly string[] = [
  'abuse',
  'account',
  'admin',
  'administrator',
  'api',
  'billing',
  'help',
  'hostmaster',
  'info',
  'instance',
  'legal',
  'mod',
  'moderator',
  'moderators',
  'noreply',
  'onyourleft',
  'operator',
  'openzigs',
  'owner',
  'postmaster',
  'privacy',
  'root',
  'security',
  'staff',
  'support',
  'system',
  'webmaster',
];

const RESERVED = new Set(RESERVED_USERNAMES);

/** Why a username was refused. */
export type UsernameProblem = 'length' | 'characters' | 'reserved';

/** The sentence a refusal's field problem carries. */
export const USERNAME_PROBLEMS: Readonly<Record<UsernameProblem, string>> = {
  length: `must be ${String(USERNAME_MIN_LENGTH)} to ${String(USERNAME_MAX_LENGTH)} characters`,
  characters: 'must be lower-case letters, digits, - and _ only, starting with a letter or a digit',
  reserved: 'is reserved',
};

export type CheckedUsername =
  | { readonly ok: true; readonly username: string }
  | { readonly ok: false; readonly problem: UsernameProblem };

/** A username as typed, checked and case-folded, or why not. */
export function checkUsername(typed: string): CheckedUsername {
  const folded = typed.trim().toLowerCase();
  if (folded.length < USERNAME_MIN_LENGTH || folded.length > USERNAME_MAX_LENGTH) {
    return { ok: false, problem: 'length' };
  }
  if (!SHAPE.test(folded)) return { ok: false, problem: 'characters' };
  if (RESERVED.has(folded) || RESERVED.has(folded.replaceAll(/[-_]/g, ''))) {
    return { ok: false, problem: 'reserved' };
  }
  return { ok: true, username: folded };
}
