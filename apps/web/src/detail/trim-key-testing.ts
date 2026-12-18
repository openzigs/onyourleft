// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Trim keys for tests (#4449): made as `ensureTrimKey` makes one —
 * HMAC-SHA-256, `extractable: false` — and a store half that keeps one per
 * athlete in memory, for a fake port that the real store would satisfy.
 */

import type { Metres } from '@onyourleft/domain';
import {
  StoreValidationError,
  type AthleteId,
  type TrimKeyRecord,
  type TrimKeyStorage,
} from '@onyourleft/store';

import { trimRadius } from './privacy';

/**
 * A trim key of the kind `ensureTrimKey` makes — HMAC-SHA-256,
 * `extractable: false` — but from fixed bytes, `seed` repeated, so a test's
 * radii are the same on every run. A different seed is a different key.
 */
export async function testTrimKey(seed = 1): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new Uint8Array(32).fill(seed),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

/** `getTrimKey` and `putTrimKey` over a map, write-once as the store's are. */
export function memoryTrimKeys(): TrimKeyStorage & {
  readonly kept: Map<AthleteId, TrimKeyRecord>;
} {
  const kept = new Map<AthleteId, TrimKeyRecord>();
  return {
    kept,
    getTrimKey: (owner) => Promise.resolve(kept.get(owner)),
    putTrimKey: (record) => {
      if (kept.has(record.athleteId))
        return Promise.reject(new StoreValidationError('a trim key is write-once'));
      kept.set(record.athleteId, record);
      return Promise.resolve();
    },
  };
}

/**
 * Two test keys under which `(id, zoneId)` draws a radius at least `margin`
 * (a fraction) below `radius` and one at least `margin` above it: for a test
 * that a check uses the key it is HANDED, by placing a line at `radius` and
 * seeing it pass under one key and caught under the other.
 */
export async function keysEitherSide(
  radius: Metres,
  id: string,
  zoneId: string,
  margin = 0.02,
): Promise<{ readonly below: CryptoKey; readonly above: CryptoKey }> {
  let below: CryptoKey | undefined;
  let above: CryptoKey | undefined;
  for (let seed = 1; seed < 256 && (below === undefined || above === undefined); seed += 1) {
    const key = await testTrimKey(seed);
    const drawn = await trimRadius(radius, id, zoneId, key);
    if (drawn < radius * (1 - margin)) below ??= key;
    if (drawn > radius * (1 + margin)) above ??= key;
  }
  if (below === undefined || above === undefined) throw new Error('no key on one side');
  return { below, above };
}
