// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → You's picture of the rider (#5170), settled — for a spec that
 * reads that screen twice and compares the two.
 *
 * ⚠️ **The picture loads when it comes into view, and focus moving down the
 * page is enough to bring it there.** Its code is then asked for between two
 * key presses: the build's preload links go into the head, which renumbers
 * every element after them, and its *Loading the picture…* goes when the rider
 * is drawn. Left to itself that is one frame after the scroll, so a fast
 * machine is always done first and a slow one is not.
 */

import { expect, type Page } from '@playwright/test';

/** Brings the picture into view, and waits until the page says what it came to. */
export async function riderPictureSettled(page: Page): Promise<void> {
  await page.locator('.oyl-rider-look').scrollIntoViewIfNeeded();
  const stage = page.locator('.oyl-rider-look__stage');
  // Where a device cannot draw, the picture is gone, which is settled too.
  if ((await stage.count()) > 0) await stage.scrollIntoViewIfNeeded();
  await expect(page.locator('.oyl-rider-look')).toHaveAttribute(
    'data-oyl-rider-look',
    /^(realistic|stylised|none)$/u,
  );
}
