// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A threshold starting point from the rider's last six weeks of rides —
 * #3680, under the epic #3675. The rule is the domain's
 * (`@onyourleft/domain` §`historyThreshold`); this module reads the rides and
 * says the result.
 *
 * ## Offered, never set
 *
 * Nothing here writes. The port it is given has a threshold write
 * (`setAthleteThresholds`), and this module never calls it: the "From your
 * rides" card (#3683) shows the number and the rider decides. A test holds
 * that.
 *
 * ## How the rides are read
 *
 * By the reading path `load.ts` §`loadLibraryBests` uses, and through the
 * port's athlete-scoped reads only: `listActivitySummaries(owner, …)`, then
 * per ride `getStreamSetSummary(owner, …)` for whether it has power and
 * `getStreamChannel(owner, …, 'power')` for the samples. Each read takes the
 * athlete, so another athlete's ride on this device is never listed. The best
 * 20 minutes is `bestMeanPower(power, 1200)`, whose gap rule (a window not
 * wholly covered yields no effort) is the domain's.
 *
 * Newest first, rides started in the window only, and at most
 * {@link HISTORY_RIDE_LIMIT} of them: six weeks of a rider who rides twice a
 * day is still a bounded read.
 *
 * It works with no instance and no network: everything it reads is the
 * device's own store (CLAUDE.md §1 a).
 *
 * ## The sentences (DRAFT, #3683 shows them)
 *
 * Each says a number and where it came from, and the condition it rests on.
 * None says validated or accurate, or uses the three-letter name, and none
 * carries anything about where a ride was ridden: a ride's day, in the zone it
 * was ridden in, is the only fact about the ride in them.
 */

import {
  bestMeanPower,
  HISTORY_WINDOW_DAYS,
  HISTORY_WINDOW_SECONDS,
  historyThreshold,
  unixSeconds,
  type HistoryThreshold,
  type RideBest,
  type UnixSeconds,
} from '@onyourleft/domain';

import { formatRideDay } from '../format';

import type { AnalysisPort } from './store-port';

/** The most rides read, newest first. */
export const HISTORY_RIDE_LIMIT = 60;

const SECONDS_PER_DAY = 86_400;

/**
 * The domain's result, and for a starting point the zone its ride was ridden
 * in, so its day is said as the rider lived it.
 */
export type LoadedHistoryThreshold =
  | (Extract<HistoryThreshold, { kind: 'starting-point' }> & {
      readonly startedAtTimeZone: string;
    })
  | Extract<HistoryThreshold, { kind: 'refused' }>;

/**
 * The starting point from the athlete's rides in the six weeks up to `now`.
 * Reads only; never throws on a ride with no power channel, which is skipped.
 */
export async function loadHistoryThreshold(
  port: AnalysisPort,
  now: UnixSeconds,
): Promise<LoadedHistoryThreshold> {
  const from = now - HISTORY_WINDOW_DAYS * SECONDS_PER_DAY;
  // Strictly after one second before the window: the window's first instant is in it.
  const listed = await port.store.listActivitySummaries(port.athleteId, {
    orderBy: 'startedAt',
    direction: 'descending',
    startedAfter: unixSeconds(from - 1),
  });

  const rides: RideBest[] = [];
  const zones = new Map<string, string>();
  for (const summary of listed) {
    if (rides.length >= HISTORY_RIDE_LIMIT) {
      break;
    }
    if (summary.startedAt > now || summary.startedAt < from) {
      continue;
    }
    const streams = await port.store.getStreamSetSummary(port.athleteId, summary.id);
    if (streams === undefined || !streams.channels.includes('power')) {
      continue;
    }
    const power = await port.store.getStreamChannel(port.athleteId, summary.id, 'power');
    if (power === undefined) {
      continue;
    }
    rides.push({
      activityId: summary.id,
      startedAt: summary.startedAt,
      bestTwentyMinutes: bestMeanPower(power, HISTORY_WINDOW_SECONDS),
    });
    zones.set(summary.id, summary.startedAtTimeZone);
  }

  const result = historyThreshold(rides, now);
  if (result.kind === 'refused') {
    return result;
  }
  return { ...result, startedAtTimeZone: zones.get(result.activityId) ?? 'UTC' };
}

/** What the card says about the result. DRAFT until #3683's review. */
export function historyThresholdText(result: LoadedHistoryThreshold): string {
  if (result.kind === 'refused') {
    return result.why === 'no-rides'
      ? 'There are no rides with power in the last six weeks to work from.'
      : 'None of your rides in the last six weeks has 20 minutes of power without a gap, ' +
          'so there is nothing to work from.';
  }
  return (
    `Your best 20 minutes in the last six weeks was ${String(Math.round(result.basis))} W, ` +
    `on ${formatRideDay(result.startedAt, result.startedAtTimeZone)}. If that was close to all ` +
    `you had, your threshold is around ${String(result.thresholdPower)} W. If it was not, it ` +
    'is higher.'
  );
}
