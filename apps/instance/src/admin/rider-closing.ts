// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **How a page about one rider closes by itself** (#5119, ADR 0132 D-7): when
 * it says so, and what the note before it says. The rider's own page and the
 * page to suspend the account share it. The script does the closing
 * (`passkey-script.ts`), and a `refresh` header where it does not run.
 */

import { escapeHtml } from '../html.ts';

/** When a page closes by itself, in seconds from now, and where to. */
export interface Closing {
  readonly closes: number;
  /** When it says so, and when an address on it is hidden. */
  readonly warns: number;
  readonly hides: number;
  readonly closed: string;
  /** The page again, for one press; `null` when the sign-in ends too soon for that to help. */
  readonly stay: string | null;
}

export const RIDER_LOGGED_TEXT = 'Opening this page is logged, with this account’s id.';
const CLOSES_SOON_TEXT = 'This page closes in less than 2 minutes';
const SEND_OR_COPY_TEXT = 'Send it now, or copy what you have typed.';

/** One rider's page. */
export const riderPath = (id: string): string => `/admin/riders/${encodeURIComponent(id)}`;

/** When the page closes, said before it is read. */
export function closesText({ closes, stay }: Closing): string {
  const minutes = Math.floor(closes / 60);
  const after =
    minutes < 1
      ? 'in less than a minute'
      : minutes === 1
        ? 'after 1 minute'
        : `after ${String(minutes)} minutes`;
  return `This page closes by itself ${after}${stay === null ? ', because your sign-in ends' : ''}.`;
}

/**
 * What the script shows when the page is about to close, wherever the reader is on it, and says
 * to a screen reader. With the script blocked the sentence above it is what says so. `typed`: the
 * page has a form whose text goes with it, and opening it again does not bring that back.
 */
export function closingNote({ closes, warns, closed, stay }: Closing, typed = false): string {
  const ends = `${CLOSES_SOON_TEXT}, because your sign-in ends.`;
  const again = (label: string): string => `<a href="${escapeHtml(stay ?? '')}">${label}</a>`;
  const said =
    stay === null
      ? typed
        ? `${ends} ${SEND_OR_COPY_TEXT}`
        : `${ends} To go on, sign out and sign in again.`
      : typed
        ? `${CLOSES_SOON_TEXT}. ${SEND_OR_COPY_TEXT} ${again('Start again')} What you have typed is lost then.`
        : `${CLOSES_SOON_TEXT}. ${again('Stay on this page')} You may be asked for your passkey.`;
  return `<div class="closing" role="status" data-closes="${String(closes)}" data-warns="${String(warns)}" data-closed="${escapeHtml(closed)}"><p class="warning" hidden>${said}</p></div>
`;
}
