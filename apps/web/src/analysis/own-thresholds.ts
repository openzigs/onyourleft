// SPDX-License-Identifier: AGPL-3.0-or-later

import { usableThresholdPower, type BeatsPerMinute, type Watts } from '@onyourleft/domain';
import { useEffect, useState } from 'react';

import type { AnalysisPort } from './store-port';

/**
 * The rider's own thresholds, each `undefined` when they have not set it,
 * read through the analysis port — the one port that may read the athlete
 * record (`store-port.ts`). Moved here from `views/RideView.tsx` by #2305,
 * whose tailor pane on Workouts shows a built-in in watts from the same two
 * numbers.
 */
export interface OwnThresholds {
  readonly power: Watts | undefined;
  readonly heartRate: BeatsPerMinute | undefined;
  /**
   * Whether the record has been read (or could not be, or there is no store
   * to read): until it is, `undefined` above may be "not read yet". #3714:
   * a link's starting point is checked against the rider's own threshold, so
   * the Ride screen offers none until this is `true` (the owner's ruling of
   * 2026-12-04). Every other reader may go on treating the two as one.
   */
  readonly read: boolean;
  /**
   * #3746: the record could not be read. `read` is `true` and the two above
   * are `undefined`, but the threshold is unknown, not absent. A link's
   * starting point is refused while this is `true` (fail closed): the 200 W
   * ceiling is for a rider with no threshold, and this rider may have a lower
   * one. Every other reader may go on treating it as "not set".
   */
  readonly failed: boolean;
}

const NO_THRESHOLDS: OwnThresholds = {
  power: undefined,
  heartRate: undefined,
  read: false,
  failed: false,
};

/** What was read, and the port and version it was read for. */
interface ReadFor {
  readonly analysis: AnalysisPort | undefined;
  readonly version: number;
  readonly thresholds: OwnThresholds;
}

/**
 * Read the athlete's thresholds once, for the ride screen's workout panel —
 * threshold heart rate too since #1240, which a heart-rate hold needs — and
 * since #2305 for the Workouts screen's tailor pane.
 *
 * `undefined` while it is being read and `undefined` when it is not set, and
 * the two are deliberately the same value: the panel's answer to both is the
 * same sentence, and a screen that distinguished "loading" from "not set" would
 * be offering a rider a state they cannot act on.
 */
export function useOwnThresholds(
  analysis: AnalysisPort | undefined,
  /**
   * Read again whenever this changes — #2307: the Ride screen bumps it once
   * the rider accepts a test's estimate, so the next workout started there is
   * ridden at the threshold they just set, not the one read on arrival.
   */
  version = 0,
): OwnThresholds {
  const [threshold, setThreshold] = useState<ReadFor>({
    analysis,
    version,
    thresholds: NO_THRESHOLDS,
  });
  useEffect(() => {
    if (analysis === undefined) {
      return;
    }
    let live = true;
    void analysis.store
      .getAthlete(analysis.athleteId)
      .then((athlete) => {
        if (live) {
          // The rider's own, and nothing substituted: `analysis/thresholds.ts`
          // is the one place a default is, and it is not for this screen.
          // One above the maximum is not used, so a workout is never ridden
          // against it: it reads as not set (`usableThresholdPower`).
          setThreshold({
            analysis,
            version,
            thresholds: {
              power: usableThresholdPower(athlete?.thresholdPower),
              heartRate: athlete?.thresholdHeartRate,
              read: true,
              failed: false,
            },
          });
        }
      })
      .catch(() => {
        // A store that cannot be read leaves the threshold absent, which the
        // panel already explains. #3746: and says that the read failed, so a
        // link's starting point is refused rather than held to the 200 W
        // ceiling for a rider with none.
        if (live) {
          setThreshold({
            analysis,
            version,
            thresholds: { ...NO_THRESHOLDS, read: true, failed: true },
          });
        }
      });
    return () => {
      live = false;
    };
  }, [analysis, version]);
  // No store: nothing will ever be read, and nothing is set.
  if (analysis === undefined) {
    return { ...threshold.thresholds, read: true, failed: false };
  }
  // #3746: what was read for another port or an earlier version is not read
  // for this one. The numbers are kept, so a screen does not show "not set"
  // for the length of one store read, but `read` is `false` until the new
  // read lands: a link's starting point is checked against the threshold as
  // it is now, never against the one it replaced.
  const current = threshold.analysis === analysis && threshold.version === version;
  return current ? threshold.thresholds : { ...threshold.thresholds, read: false, failed: false };
}
