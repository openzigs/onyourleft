// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Watts } from '@onyourleft/domain';

import type { AnalysisPort } from './store-port';

/**
 * Set the rider's threshold power to an offered number, and only that —
 * moved here from `ride/ThresholdOffer.tsx` (#2307) by #3683, whose "From
 * your rides" card offers a number the same way, so the two offers share one
 * writer instead of each having its own.
 *
 * It writes through the analysis port's `setAthleteThresholds`, the write the
 * Analysis screen's threshold form makes and the only one there is
 * (`store-port.ts`). That write replaces BOTH thresholds, so the threshold
 * heart rate is read first and written back as it was: only the power
 * changes, and heart rate is never inferred from a power number.
 *
 * Called only from a rider's press. Rejects when the store does; the caller
 * says so.
 */
export async function setThresholdPower(analysis: AnalysisPort, power: Watts): Promise<void> {
  const athlete = await analysis.store.getAthlete(analysis.athleteId);
  await analysis.store.setAthleteThresholds(analysis.athleteId, {
    thresholdPower: power,
    thresholdHeartRate: athlete?.thresholdHeartRate,
  });
}
