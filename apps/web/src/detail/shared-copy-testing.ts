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

import { activateWithKeyboard, queryAll, settledWhen } from '../testing/mount';
import { SHARED_RETRY_LABEL, SHARED_WORKING_TEXT } from '../views/ActivityDetailView';

/** The button that opens the shared view, or a throw that says it is missing. */
export function sharedCopyButton(): HTMLButtonElement {
  const reveal = queryAll<HTMLButtonElement>(document, 'button').find((button) =>
    button.textContent.includes('Show what a shared copy would contain'),
  );
  if (reveal === undefined) throw new Error('no shared-view button');
  return reveal;
}

/** The button a failed shared copy offers (#4574), when the page offers one. */
export function sharedCopyRetryOffered(): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(document, 'button').find(
    (button) => button.textContent === SHARED_RETRY_LABEL,
  );
}

/** {@link sharedCopyRetryOffered}, or a throw that says it is missing. */
export function sharedCopyRetryButton(): HTMLButtonElement {
  const retry = sharedCopyRetryOffered();
  if (retry === undefined) throw new Error('no button to try the shared copy again');
  return retry;
}

/** Whether the shared view is open and still says it is working its copy out. */
export function sharedCopyPending(): boolean {
  return document.body.textContent.includes(SHARED_WORKING_TEXT);
}

/**
 * Wait until the open shared view has stopped saying it is working, and throw
 * if it never does.
 */
export async function sharedCopyReady(): Promise<void> {
  await settledWhen(() => !sharedCopyPending(), 'the shared copy arriving');
}

/** Press the shared view's button as a rider does, and wait for its copy or its failure. */
export async function showSharedCopy(): Promise<void> {
  await activateWithKeyboard(sharedCopyButton());
  await sharedCopyReady();
}
