// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The whole of `every-route.test.ts` again, with
 * `OYL_INSTANCE_ADMIN_RIDER_PAGES` on (#5122, ADR 0130 D-2.10): importing that
 * file runs it here, and it reads the word set before it.
 */

import { expect, it, vi } from 'vitest';

vi.hoisted(() => {
  (globalThis as { riderPagesOn?: true }).riderPagesOn = true;
});

import { RIDER_PAGES_ON } from './every-route.test.ts';

// Without this, a run that quietly had it off would pass, and hold nothing.
it('runs with the pages about riders switched on', () => {
  expect(RIDER_PAGES_ON).toBe(true);
});
