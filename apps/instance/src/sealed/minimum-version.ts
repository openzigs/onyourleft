// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The oldest app a sealed request may come from** (#3510, ADR 0105 D-2.5).
 *
 * After a compromised rotation of an instance's identity key, every app build
 * that carries the old card stays pinned to the compromised key until its
 * rider updates. So the operator sets `OYL_INSTANCE_MINIMUM_APP_VERSION` to the
 * first build that carries the new card, and `POST /v1/sealed` refuses every
 * sealed request from an older build with the SEALED `app_update_required`,
 * which the app turns into a sentence saying to update it.
 *
 * - **The version is the frame header's `appVersion`** (ADR 0109 D-7), inside
 *   the AEAD where an edge cannot change it. A request that states none, or
 *   one that fails the grammar, cannot show it is at least the minimum, so it
 *   is refused: every app older than #3913's build states none.
 * - ⚠️ **It is unauthenticated input, so this is no attestation.** Anyone who
 *   can seal to the instance can state any version. The refusal stops an
 *   honest old build from syncing with the real instance; it does not stop
 *   whoever holds the compromised key and can also answer for the instance's
 *   origin from fooling an old build, which ADR 0105 D-2.5 says plainly.
 * - **Off unless set.** No self-hosted instance refuses anything by this
 *   unless its operator sets it (ADR 0105 D-0).
 */

import { isAppVersion } from '@onyourleft/domain';

/**
 * Whether `stated`, a sealed request's `appVersion` as sent, is older than
 * `minimum` (itself a version that passes the grammar): no version, or one
 * that fails the grammar, is older; otherwise the three numbers are compared
 * in order.
 */
export function belowMinimumAppVersion(stated: unknown, minimum: string): boolean {
  if (!isAppVersion(stated)) return true;
  const have = stated.split('.').map(Number);
  const need = minimum.split('.').map(Number);
  for (let part = 0; part < 3; part += 1) {
    const a = have[part] ?? 0;
    const b = need[part] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
}
