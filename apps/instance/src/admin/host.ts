// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The admin listener's own host name** (#5122, ADR 0130 D-2.9): the pages on
 * the server machine are at `http://oyl-abcd1234.localhost:<port>/admin`, the
 * eight characters random and different on every instance.
 *
 * A browser sends a `localhost` cookie to every port of the computer. It
 * sends one of this name to this name alone, whatever the port, so another
 * local server, or a second instance forwarded to the same computer, is not
 * sent the admin session unless it is asked for by this name. So no answer
 * gives the name to somebody who is not signed in (ADR 0131).
 *
 * The name is made once, by whatever needs it first, and kept in the
 * instance's database (`admin_host`), so the pages, `operator admin-code` and
 * the setup page all say the same one. It is not a secret, and never the
 * instance's display name. Only `operator admin-address new` changes it.
 */

import type { SqlStore } from '../store/sql-store.ts';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** The bytes that draw a character evenly: the most of 256 the alphabet divides. */
const EVEN = 256 - (256 % ALPHABET.length);

/** A new name's first label: `oyl-` and eight letters or digits, each as likely as another. */
export function newAdminHostLabel(): string {
  let drawn = '';
  while (drawn.length < 8) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < EVEN && drawn.length < 8) drawn += ALPHABET[byte % ALPHABET.length] as string;
    }
  }
  return `oyl-${drawn}`;
}

/** The host name `label` stands for, with no port: also the RP ID of its passkeys. */
export const adminHostName = (label: string): string => `${label}.localhost`;

/** The address to open: `http://<name>.localhost:<port>/admin`. */
export const adminAddress = (label: string, port: number): string =>
  `http://${adminHostName(label)}:${String(port)}/admin`;

/** This instance's name, made and kept if it has none yet. `at` is Unix seconds. */
export async function adminHostLabel(
  store: Pick<SqlStore, 'adminHost' | 'keepAdminHost'>,
  at: number,
): Promise<string> {
  return (await store.adminHost()) ?? (await store.keepAdminHost(newAdminHostLabel(), at));
}
