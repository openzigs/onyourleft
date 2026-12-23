// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A ride drawn in the simple world can still have a map read running under
 * it, so the privacy policy may not say that world makes no request** — #4408,
 * ADR 0116 D-3, and the review of PR #4636.
 *
 * What stops the read is the world chosen in Settings
 * (`world-data/corridor-port.ts` §`realisticOn`, held by its own test), not the
 * world a ride is drawn in: a rider who chose the realistic one and pressed
 * *Start in the simple world* takes the running read along
 * (`game/realistic-corridor-wait.test.tsx`, "is taken up once…").
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/** The policy's paragraph on the world's map reads, its line breaks undone. */
const [, disclosure = ''] = readFileSync(
  new URL('../../../../docs/privacy-policy.md', import.meta.url),
  'utf8',
)
  .replace(/\s+/gu, ' ')
  .split(/\*\*(?:The realistic world's towns|A route you draw or redraw)\.\*\*/u);

describe('what the privacy policy says stops the world’s map requests — #4408', () => {
  it('names the choice in Settings, and not the world a ride is drawn in', () => {
    expect(disclosure).toContain(
      'No request is made when you have chosen the standard world in Settings, and none with map tiles off.',
    );
    expect(disclosure).not.toMatch(/with the stylised world, and none/iu);
  });
});
