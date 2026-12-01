// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a group ride's page says happened** — #3310, epic #3296, ADR 0101
 * D-5.8: counts and durations only, read from the ride's saved
 * `rideFacts.groupRide` (#3303) and its own totals, and nothing else. No
 * model writes any of it, so a rider with no instance sees all of it.
 *
 * ## Read on the group's own clock
 *
 * A log entry lasts from its `at` until the next entry's, and the last until
 * {@link GroupRideFact.ridden}: every duration here is the group's own
 * seconds, never the recording's. The two clocks part after a HUD pause or a
 * long stall (PR #3364's delta review), and a ride ridden on alone past the
 * group's finish would otherwise give its last role all of that time. A fact
 * kept before #3310 has no `ridden`, and its last entry is read to the
 * recording's end instead: the best there is for it, and said here so a
 * reader does not mistake it for the rule. A log that was cut short
 * (`logCut`) kept only its first entries, and its last kept entry is counted
 * as nothing: what came after it is not known.
 *
 * ## What each line counts
 *
 * - **Pulls taken**: each time the rider's role became `on-front`.
 * - **Time on the front**: the seconds in that role; the average pull is that
 *   over the pulls.
 * - **Time in the draft**: the seconds on a wheel in the line — second wheel,
 *   in the line, last wheel, or sitting in. Not a rider gapped, latching or
 *   drifting back, who may have some draft and may not.
 * - **Time with the group**: the seconds in any of the line's own roles
 *   (`@onyourleft/domain` §`isLineRole`), the front included.
 * - **Gaps opened and closed**: each time the rider went from the line to
 *   gapped or off the back, and each time they came back to it, from a gap
 *   or from being dropped.
 * - **Times dropped** (#3420): on a drop ride or a soft drop (#3421), each
 *   time the rider's role became `dropped`. A fact with no kind was ridden `no-drop`, so a ride
 *   kept before #3420 reads as it did and has no such line.
 * - **The target average beside the average ridden** (ADR 0101 D-2.6, Q1):
 *   the average the rider chose, and the metres ridden with the group over
 *   the group's own seconds, from where its clock read nought to where it
 *   ended — the finish, the end of the ride, or a frame fault (#3404) — both
 *   read from the saved fact (#3449). A rider who rides on alone past the
 *   finish does not move it. Time the group spent waiting is not made up,
 *   so the two may differ, and both are shown. A fact kept before #3449 has
 *   no metres of its own: its average is the whole ride's distance over its
 *   moving time, as a lap's is (`recording/laps.ts`), and
 *   {@link GroupRideDebrief.riddenOver} says so, for the section to say it.
 * - **Each target the rider set during the ride** (#3424): every *Slower* or
 *   *Faster* press the group took, with the target it set and when on the
 *   group's clock; presses at the same instant are one change, the last.
 *   The section shows the average ridden beside the last of them.
 *
 * - **Corrections** (#3383, ADR 0101 D-5.6): each the cue selector returned,
 *   said or kept as a quiet mark on the role strip, and how many of them
 *   were quiet marks. A fact kept before #3383 has no list, and gets no
 *   count: a nought it does not know is not made up. A list cut short
 *   (`logCut`) counts what it kept.
 */

import {
  GROUP_RIDE_DEFAULT_KIND,
  isLineRole,
  metresPerSecond,
  type GroupRideKind,
  type MetresPerSecond,
  type RiderRole,
} from '@onyourleft/domain';
import type { ActivityRecord, GroupRideFact } from '@onyourleft/store';

/** What the debrief shows, as numbers: the section words them. */
export interface GroupRideDebrief {
  /** Times the rider's role became `on-front`. */
  readonly pulls: number;
  /** Seconds on the front, in all. */
  readonly frontSeconds: number;
  /** {@link frontSeconds} over {@link pulls}, or `undefined` with no pull. */
  readonly averagePullSeconds: number | undefined;
  /** Seconds on a wheel in the line. */
  readonly draftSeconds: number;
  /** Seconds in any of the line's own roles. */
  readonly withGroupSeconds: number;
  /** Times the rider went from the line to gapped or off the back. */
  readonly gapsOpened: number;
  /** Times the rider came back to the line from a gap. */
  readonly gapsClosed: number;
  /** The kind of ride (#3420): `no-drop` for a fact that names none. */
  readonly kind: GroupRideKind;
  /** Times the rider's role became `dropped` (#3420); 0 on a no-drop ride. */
  readonly drops: number;
  /** The average the rider chose for the ride. */
  readonly targetSpeed: MetresPerSecond;
  /**
   * Each target set during the ride after it (#3424), oldest first: when, in
   * seconds of the group's clock, and the average from then on.
   */
  readonly targets: readonly GroupRideTargetSet[];
  /**
   * The average ridden, or `undefined` with no distance or no time: the
   * group's, or for a fact kept before #3449 the whole ride's. @see riddenOver
   */
  readonly riddenSpeed: MetresPerSecond | undefined;
  /**
   * What {@link riddenSpeed} is over: `'group'`, the metres ridden with the
   * group over its own seconds; `'ride'`, the whole ride's distance over its
   * moving time, for a fact kept before #3449, solo riding included.
   */
  readonly riddenOver: 'group' | 'ride';
  /** Whether the ride changed more often than the log keeps (`GroupRideFact.logCut`). */
  readonly logCut: boolean;
  /**
   * The corrections said and the quiet marks kept, all of them, and how many
   * were quiet marks; `undefined` for a fact kept before #3383, which has none
   * to count.
   */
  readonly corrections: { readonly count: number; readonly quiet: number } | undefined;
}

/** A target the rider set during the ride (#3424). */
export interface GroupRideTargetSet {
  /** Seconds of the group's clock when it was set. */
  readonly at: number;
  /** The average for the rest of the ride from then. */
  readonly targetSpeed: MetresPerSecond;
}

/** Each target set by a press, the last of any set at one instant. */
function targetsSet(fact: GroupRideFact): GroupRideTargetSet[] {
  const set: GroupRideTargetSet[] = [];
  for (const press of fact.presses ?? []) {
    if (press.targetSpeed === undefined) continue;
    if (set.at(-1)?.at === press.at) set.pop();
    set.push({ at: press.at, targetSpeed: metresPerSecond(press.targetSpeed) });
  }
  return set;
}

/** The roles on a wheel in the line: "in the draft" here. */
function onAWheel(role: RiderRole): boolean {
  return (
    role === 'second-wheel' || role === 'in-line' || role === 'last-wheel' || role === 'sitting-in'
  );
}

/** A role that is a gap behind the line, or dropped from it (#3420). */
function aGap(role: RiderRole): boolean {
  return role === 'gapped' || role === 'off-the-back' || role === 'dropped';
}

/**
 * The debrief of one group ride, from its saved fact and its ride's totals.
 * Pure: the same fact and totals always give the same lines.
 */
export function groupRideDebrief(
  fact: GroupRideFact,
  ride: Pick<ActivityRecord, 'distance' | 'movingTime' | 'elapsedTime'>,
): GroupRideDebrief {
  const lastAt = fact.log.at(-1)?.at ?? 0;
  // The group's clock where the log ends; a fact from before #3310 has none.
  // A log that was cut kept its first entries only, so its last kept one
  // ends where the next, which was not kept, began: unknown, and counted as
  // nothing rather than as the rest of the ride.
  // A recording that ends before the last entry began gives it nothing.
  const end = fact.logCut === true ? lastAt : (fact.ridden ?? ride.elapsedTime - fact.startedAt);
  let pulls = 0;
  let frontSeconds = 0;
  let draftSeconds = 0;
  let withGroupSeconds = 0;
  let gapsOpened = 0;
  let gapsClosed = 0;
  let drops = 0;
  fact.log.forEach((entry, index) => {
    const before = fact.log[index - 1];
    const span = Math.max(0, (fact.log[index + 1]?.at ?? end) - entry.at);
    if (entry.role === 'on-front' && before?.role !== 'on-front') pulls += 1;
    if (entry.role === 'on-front') frontSeconds += span;
    if (onAWheel(entry.role)) draftSeconds += span;
    if (isLineRole(entry.role)) withGroupSeconds += span;
    if (entry.role === 'dropped' && before?.role !== 'dropped') drops += 1;
    if (before !== undefined) {
      if (aGap(entry.role) && isLineRole(before.role)) gapsOpened += 1;
      if (isLineRole(entry.role) && aGap(before.role)) gapsClosed += 1;
    }
  });
  // #3449: the group's own metres over its own seconds, where the fact has them.
  const { ridden, riddenDistance } = fact;
  const riddenOver = ridden !== undefined && riddenDistance !== undefined ? 'group' : 'ride';
  const [distance, time] =
    ridden !== undefined && riddenDistance !== undefined
      ? [riddenDistance, ridden]
      : [ride.distance, ride.movingTime];
  return {
    pulls,
    frontSeconds,
    averagePullSeconds: pulls === 0 ? undefined : frontSeconds / pulls,
    draftSeconds,
    withGroupSeconds,
    gapsOpened,
    gapsClosed,
    kind: fact.kind ?? GROUP_RIDE_DEFAULT_KIND,
    drops,
    targetSpeed: metresPerSecond(fact.targetSpeed),
    targets: targetsSet(fact),
    riddenSpeed: time > 0 && distance > 0 ? metresPerSecond(distance / time) : undefined,
    riddenOver,
    logCut: fact.logCut === true,
    corrections:
      fact.corrections === undefined
        ? undefined
        : {
            count: fact.corrections.length,
            quiet: fact.corrections.filter((each) => each.quiet).length,
          },
  };
}
