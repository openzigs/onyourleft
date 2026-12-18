// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a view gets the trim key a shared copy's zone edges are drawn under
 * (#4449, ADR 0004 B). It is its own module, not `privacy.ts`, because it
 * reads the store: `privacy.ts` takes only types from `@onyourleft/store`, so
 * the game and the demo can trim without reaching the store at all
 * (`game/delivery/targets.test.ts`, `demo/no-recorded-data.test.ts`).
 */

import {
  ensureTrimKey,
  type AthleteId,
  type PrivacyZoneRecord,
  type TrimKeyStorage,
} from '@onyourleft/store';

/**
 * This device's trim key for `owner` when `zones` holds a zone, and
 * `undefined` when it holds none (#4449): read, or made and kept on first
 * use, so a rider with no zone makes no key and needs no `crypto.subtle`.
 */
export async function trimKeyFor(
  storage: TrimKeyStorage,
  owner: AthleteId,
  zones: readonly PrivacyZoneRecord[],
): Promise<CryptoKey | undefined> {
  return zones.length === 0 ? undefined : ensureTrimKey(storage, owner);
}
