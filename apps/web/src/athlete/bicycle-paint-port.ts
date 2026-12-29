// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The settings screen's write of the paint of the rider's bicycle (#5046).
 *
 * A port of its own, with no read, and watched by `check:wiring`, for the
 * three reasons `kit-colour-port.ts` gives.
 */

import type { AthleteId, AthleteRecord, BicyclePaint } from '@onyourleft/store';

export interface AthleteBicyclePaintStore {
  /**
   * @returns the written row, or `undefined` when there is no such athlete.
   *
   * ⚠️ **`undefined` means nothing was written, and it does not throw.** Every
   * caller must branch on it, for the reason `UnitsStore.setAthleteUnits`
   * gives.
   */
  setAthleteBicyclePaint(
    id: AthleteId,
    bicyclePaint: BicyclePaint,
  ): Promise<AthleteRecord | undefined>;
}

export interface AthleteBicyclePaintPort {
  readonly store: AthleteBicyclePaintStore;
  /** Whose bicycle this is. Every write is scoped by it. */
  readonly athleteId: AthleteId;
}
