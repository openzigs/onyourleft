// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The library's row model: what a stored summary looks like as a table row, and
 * in what order rows arrive.
 *
 * Pure, and separate from the view, so the ordering and formatting decisions
 * below are testable without rendering anything — and so the view has no
 * arithmetic in it to disagree with `format.ts`.
 */

import type { ActivityOrder, ActivitySummary, SortDirection, UnitSystem } from '@onyourleft/store';

import {
  elapsedBeside,
  formatDuration,
  formatPowerValue,
  formatStartedAt,
  shownAveragePower,
} from '../format';
import { formatDistance, shownDistance } from '../units/format';
import { rideTitle, titleSaysKind } from './ride-title';

/**
 * How many summaries one read asks for.
 *
 * This is the number #62's read budget is stated in: rendering a page issues
 * **one** `listActivitySummaries` call, never one per row, however many rides
 * are stored. `activities.test.tsx` seeds a thousand and asserts exactly that,
 * because "bounded" that nothing counts is a claim rather than a budget.
 *
 * Fifty rather than everything, because `ActivitySummary` is a row per ride and
 * an athlete with ten years of history has thousands. Fifty rather than ten,
 * because each page costs a round trip to IndexedDB and a rider scanning for
 * last Tuesday should not pay for six of them.
 */
export const PAGE_SIZE = 50;

/** One row of the library table, already formatted. */
export interface LibraryRow {
  readonly id: string;
  /**
   * The ride's title as every screen shows it — #4009: `Indoor ride · 8 Dec`
   * for the name a ride is saved with, any other name as it is
   * (`ride-title.ts`). The card's link, the pane's heading and the delete
   * dialog all say this.
   */
  readonly name: string;
  /** In the ride's own time zone. @see formatStartedAt */
  readonly startedAt: string;
  /**
   * Moving time, which the card leads with — #1437: Home's "Last ride" leads
   * with it, and elapsed time on a recording left running (10:31:26 for a
   * ride that moved 0:10) is not the ride.
   */
  readonly movingTime: string;
  /**
   * What the card says after the moving time — "of 10:31:26 elapsed" — or
   * `undefined` for nothing. `format.ts` §`elapsedBeside`'s rule.
   */
  readonly elapsedBeside: string | undefined;
  /**
   * The ride's distance, one decimal, **no unit** — the unit is the column
   * heading, which `ActivitiesView` takes from `units/format.ts` so the
   * heading and these digits cannot be in different systems.
   *
   * `undefined` when the ride stored a distance of nought: a ride recorded
   * with no speed channel stores `metres(0)` (`recording/totals.ts`
   * §`rideDistance`), which is "no distance known", not a ride of 0.0 km — the
   * same reason {@link averagePower} is `undefined` rather than 0 W (#1041's
   * review).
   */
  readonly distance: string | undefined;
  /**
   * Whole watts, or `undefined` when the ride carried no power at all — or
   * stored an average that shows as 0 W, which says nothing was measured
   * (`format.ts` §`shownAveragePower`, #1054).
   *
   * `undefined` is no reading on a card and an em dash in the selected ride's
   * summary, never a zero: 0 is a plausible-looking number for a ride whose
   * power nobody measured, and until #1054 an all-zero channel drew exactly
   * that.
   */
  readonly averagePower: string | undefined;
  /**
   * Whether the ride has any position samples.
   *
   * Carried so the row can say "indoor" in words. #62 requires an indoor ride
   * to render a complete row with no broken map thumbnail and no empty
   * location field — which this view achieves by having no map column at all,
   * so the flag is here to *state* the fact rather than to hide a gap. The map
   * arrives with #63, and this is the bit it will switch on.
   */
  readonly hasPosition: boolean;
  /**
   * #4009: whether {@link name} already says indoor or outdoor
   * (`ride-title.ts` §`titleSaysKind`), so the card does not say it twice.
   */
  readonly titleSaysKind: boolean;
  /**
   * Whether the ride was drafted — #2451, ADR 0066 D-5.3: kept with the ride
   * on this device (`RideFacts.drafted`), and said in words on its card.
   */
  readonly drafted: boolean;
}

export function rowFor(summary: ActivitySummary, units: UnitSystem): LibraryRow {
  const averagePower = shownAveragePower(summary.averagePower);
  const distance = shownDistance(summary.distance);
  return {
    id: summary.id,
    name: rideTitle(summary),
    startedAt: formatStartedAt(summary.startedAt, summary.startedAtTimeZone),
    movingTime: formatDuration(summary.movingTime),
    elapsedBeside: elapsedBeside(summary.movingTime, summary.elapsedTime),
    distance: distance === undefined ? undefined : formatDistance(distance, units).value,
    averagePower: averagePower === undefined ? undefined : formatPowerValue(averagePower),
    hasPosition: summary.hasPosition,
    titleSaysKind: titleSaysKind(summary),
    drafted: summary.rideFacts?.drafted === true,
  };
}

/**
 * The page the store returned, with ties broken so the order is deterministic.
 *
 * The store orders by an index — `startedAt` or `distance` — and two rides with
 * the same value are returned in whatever order the index yields, which is not
 * a documented property of Dexie and not one worth depending on. #62 asks for a
 * sort that is "stable and deterministic under ties", so the tie is broken here
 * on `id`, which is unique by construction.
 *
 * ⚠️ **Within the page, not across pages.** Two tied rides that straddle a page
 * boundary are ordered by the store's index and this cannot see them. That is a
 * real limit rather than a hidden one: it is invisible at any realistic page
 * size, and fixing it properly means a keyset cursor over `[value, id]`, which
 * is a change to `packages/store` that #62 does not need and should not smuggle
 * in.
 */
export function orderedRows(
  summaries: readonly ActivitySummary[],
  orderBy: ActivityOrder,
  direction: SortDirection,
  units: UnitSystem,
): readonly LibraryRow[] {
  const keyOf = (summary: ActivitySummary): number =>
    orderBy === 'distance' ? summary.distance : summary.startedAt;
  const sign = direction === 'descending' ? -1 : 1;

  return [...summaries]
    .sort((left, right) => {
      const byKey = keyOf(left) - keyOf(right);
      if (byKey !== 0) {
        return sign * byKey;
      }
      // Ties ascend by id in **both** directions, deliberately. Mirroring the
      // sort would make the tie order flip when a rider toggles the arrow,
      // which reads as the rows shuffling for no reason; what the criterion
      // asks for is that the order be the same every time, not that it be
      // symmetrical.
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    })
    .map((summary) => rowFor(summary, units));
}
