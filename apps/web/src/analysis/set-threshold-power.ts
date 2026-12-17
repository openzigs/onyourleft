// SPDX-License-Identifier: AGPL-3.0-or-later

import { unixSeconds, type UnixSeconds, type Watts } from '@onyourleft/domain';
import type { ThresholdPowerSource } from '@onyourleft/store';

import type { AnalysisPort } from './store-port';

/**
 * Now, on the analysis port's clock — #3689: the one place a threshold's
 * "set on" and its age read the time, so a test that injects the clock is
 * what every writer and the Analysis screen see.
 */
export function nowOf(analysis: AnalysisPort): UnixSeconds {
  return analysis.now?.() ?? unixSeconds(Math.floor(Date.now() / 1000));
}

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
 * `how` is where the number came from — #3689: the test's kind for a test's
 * estimate, `'from-rides'` for #3683's. It is stored with the power and the
 * instant on the port's clock, so Analysis can say when it was set.
 *
 * Called only from a rider's press. Rejects when the store does; the caller
 * says so.
 */
export async function setThresholdPower(
  analysis: AnalysisPort,
  power: Watts,
  how: ThresholdPowerSource,
): Promise<void> {
  const athlete = await analysis.store.getAthlete(analysis.athleteId);
  await analysis.store.setAthleteThresholds(analysis.athleteId, {
    thresholdPower: power,
    thresholdHeartRate: athlete?.thresholdHeartRate,
    setBy: { how, at: nowOf(analysis) },
  });
}
