// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The PNG writer the realistic pipeline's drawn maps go through (#405, #623,
 * #624).
 *
 * ⚠️ **Until #968 this file pinned the kit's two-chevron mark.** The jersey
 * wears the owner's shield since then, and what holds that picture is
 * `tools/brand/jersey-mark.test.ts`; the drawing is gone. What this file still
 * owns is that the encoder writes what its decoder reads back.
 */

import { describe, expect, it } from 'vitest';

import { decodePng, encodePng } from './generate-icons';

describe('the drawn maps’ PNG writer', () => {
  it('round-trips through this module’s own encoder and decoder', () => {
    const size = 64;
    const pixels = Uint8Array.from({ length: size * size * 3 }, (_, at) => (at * 37) % 256);
    const decoded = decodePng(encodePng(size, pixels));
    expect(decoded.size).toBe(size);
    expect([...decoded.pixels]).toEqual([...pixels]);
  });
});
