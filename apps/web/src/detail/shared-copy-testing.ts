// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Opening the detail screen's shared view in a test, and waiting for it (#4572).
 *
 * The shared copy is asynchronous for as long as its trim key takes: the key is
 * made on first use (#4449) by `crypto.subtle`, off the event loop, so no count
 * of `settle()` calls says it has arrived. A loaded runner answered after two,
 * and the cases that counted read the rider's own track as the shared copy.
 * This waits for what the rider sees instead: the "working out" line going.
 */

import { act } from 'react';

import { activateWithKeyboard, queryAll } from '../testing/mount';
import { SHARED_WORKING_TEXT } from '../views/ActivityDetailView';

/** The button that opens the shared view, or a throw that says it is missing. */
export function sharedCopyButton(): HTMLButtonElement {
  const reveal = queryAll<HTMLButtonElement>(document, 'button').find((button) =>
    button.textContent.includes('Show what a shared copy would contain'),
  );
  if (reveal === undefined) throw new Error('no shared-view button');
  return reveal;
}

/** Whether the shared view is open and still says it is working its copy out. */
export function sharedCopyPending(): boolean {
  return document.body.textContent.includes(SHARED_WORKING_TEXT);
}

/**
 * Wait until the open shared view has stopped saying it is working, a bounded
 * number of turns on the real clock, and throw if it never does.
 */
export async function sharedCopyReady(): Promise<void> {
  for (let turn = 0; turn < 400 && sharedCopyPending(); turn += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
    });
  }
  if (sharedCopyPending()) throw new Error('the shared copy never arrived');
}

/** Press the shared view's button as a rider does, and wait for its copy. */
export async function showSharedCopy(): Promise<void> {
  await activateWithKeyboard(sharedCopyButton());
  await sharedCopyReady();
}
