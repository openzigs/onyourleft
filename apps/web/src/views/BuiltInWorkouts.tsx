// SPDX-License-Identifier: AGPL-3.0-or-later

import { memo, useId, useMemo, type JSX } from 'react';

import type { Workout } from '@onyourleft/domain';

import type { OwnThresholds } from '../analysis/own-thresholds';
import { ZoneKey, zonesPainted } from '../design/ZoneKey';
import { SELECTED_HEADING_ID } from '../shell/ListDetail';
import { FIND_THRESHOLD_ROUTE, hrefFor } from '../shell/routes';
import {
  BUILT_IN_CARDS,
  builtInById,
  BUILT_IN_CATEGORIES,
  CATEGORY_NAMES,
  filterBuiltIns,
  hrefForWorkouts,
  isFiltered,
  LENGTH_CHOICES,
  lengthChoiceText,
  type BuiltInCard,
  type BuiltInFilter,
  type LengthChoice,
} from '../workouts/built-in';
import { FIND_IT_BEFORE, FIND_IT_LINK, RETEST_LINK } from '../workouts/find-threshold/text';
import { hardestFact } from '../workouts/library';
import { WorkoutCard } from '../workouts/WorkoutCard';
import { TailorBuiltIn } from './TailorBuiltIn';

/**
 * The built-in workouts on the Workouts screen — #2304, under the library epic
 * #2295: every one the app ships, filtered by category, length and whether it
 * holds a heart-rate target.
 *
 * ## Nothing here reads or writes a store
 *
 * The cards are `workouts/built-in.ts` §`BUILT_IN_CARDS`, a constant in the
 * bundle, so this list is the same with no instance, no network and no saved
 * workout (CLAUDE.md §1 invariant a). It is drawn beside the rider's own
 * workouts under its own heading, so nobody wonders whether deleting one of
 * theirs could remove a built-in, and choosing a card saves nothing.
 *
 * ⚠️ **The other half of a two-way choice**, not a list under the rider's own
 * (`workouts/built-in.ts` §`WorkoutsList`): on a phone's one pane the builder
 * follows the list, and a list this long above it put *Save workout* 7,000 px
 * under the fold.
 *
 * ## The filter is the address
 *
 * Every filter is in the hash's query (`#/workouts?category=tempo&length=45`),
 * read by `shell/routes.ts` §`matchHash` into the `filter` this is handed. A
 * change of filter is a navigation, so Back undoes it, a reload keeps it and a
 * shared link shows the same list. A card's link keeps the filter, so choosing
 * one at two panes leaves the list beside it as it was.
 *
 * ## What a card says
 *
 * The length as a reading, the category and the hardest target as a
 * percentage of threshold (`workouts/library.ts` says why no watts), with the
 * drawing as decoration and the zones it paints named once after the list
 * (#2039: a zone by number and name, never by colour alone). Since #3665 the
 * shape in words is on the workout's detail (`TailorBuiltIn.tsx`'s preview),
 * not on the card, which `workouts/WorkoutCard.tsx` draws for both lists.
 *
 * ## The filters are one row
 *
 * Since #3665 each filter's label is above its control and the three sit on
 * one row that wraps where the pane is narrow (`theme.css` §`.oyl-filters`):
 * three rows of them took a third of the tablet's first screen before the
 * first workout. Their words are the issue's: "All", "Any" and "Heart-rate
 * target", the label above each select saying what it is all or any of.
 *
 * ⚠️ **Since #3784 the row holds with any one filter chosen**, on the CI
 * runner's DejaVu Sans as well as the tablet's face. A select is as wide as
 * the choice it shows, and "Race simulation" or "90 min or more" beside the
 * old "Heart-rate target" box (161 px in DejaVu Sans) wrapped the box onto a
 * second row in the tablet's 360 px pane; *Clear filters* took a line of its
 * own under the caption, and the first card fell to y 576 of 800. So the
 * heart-rate filter is labelled above its box like the other two ("Heart
 * rate", a group, over a box saying "Target": 85 px), and *Clear filters* is
 * on the list's heading line ({@link ClearBuiltInFilters}), where nothing
 * else is.
 */
export interface BuiltInWorkoutsProps {
  /** The filter in the address. A new object only when the address changes. */
  readonly filter: BuiltInFilter;
  /** The selected workout's id, kept on every link this list draws. */
  readonly selected: string | undefined;
  /**
   * #3683: whether the rider's own threshold power is unset (or not read
   * yet). Then the list's caption has "No threshold? Find it" beside it, and
   * a rider with one has "Retest your threshold" there while the list is
   * filtered to tests — the owner's rulings of 2026-12-05 on #3721, on the
   * caption's line so the first built-in stays above y = 480 of 800.
   */
  readonly noThreshold?: boolean | undefined;
}

/**
 * What the built-ins are, said once, after the list since #3665: over it, it
 * and the filters' three rows put the tablet's first workout at y = 700 of
 * 800. Said with no list too, under "No built-in workout matches".
 */
const INTRODUCTION =
  'Sessions that come with the app, so they work with no connection. Choosing one saves nothing.';

/** A filter's change, as the address it navigates to. */
function navigate(filter: BuiltInFilter, selected: string | undefined): void {
  globalThis.location.hash = hrefForWorkouts(filter, selected);
}

/** A card's muted line: its category, its hardest target and any heart-rate target. */
function factsOf(card: BuiltInCard): string {
  return [
    card.categoryName,
    hardestFact(card.hardestPercent, 'hardest'),
    ...(card.heartRate ? ['heart-rate target'] : []),
  ].join(' · ');
}

/**
 * `memo`, because the builder beside it re-renders the Workouts view on every
 * keystroke, and nothing a keystroke changes reaches this list.
 */
export const BuiltInWorkouts = memo(function BuiltInWorkouts({
  filter,
  selected,
  noThreshold = false,
}: BuiltInWorkoutsProps): JSX.Element {
  const captionId = useId();
  const categoryId = useId();
  const lengthId = useId();
  const heartRateId = useId();
  const shown = useMemo(() => filterBuiltIns(BUILT_IN_CARDS, filter), [filter]);
  const zones = useMemo(
    () =>
      [...new Set(shown.flatMap(({ chart }) => zonesPainted(chart.bands)))].sort((a, b) => a - b),
    [shown],
  );

  return (
    // Under the list pane's own heading, "Built-in workouts" (`WorkoutsView.tsx`).
    <div data-oyl-built-ins="">
      <form
        aria-label="Filter the built-in workouts"
        className="oyl-filters"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <p>
          <label htmlFor={categoryId}>Category</label>
          <select
            id={categoryId}
            name="category"
            value={filter.category ?? ''}
            onChange={(event) => {
              const chosen = BUILT_IN_CATEGORIES.find(
                (category) => category === event.target.value,
              );
              navigate({ ...filter, category: chosen }, selected);
            }}
          >
            <option value="">All</option>
            {BUILT_IN_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {CATEGORY_NAMES[category]}
              </option>
            ))}
          </select>
        </p>
        <p>
          <label htmlFor={lengthId}>Length</label>
          <select
            id={lengthId}
            name="length"
            value={filter.length === undefined ? '' : String(filter.length)}
            onChange={(event) => {
              const chosen = LENGTH_CHOICES.find(
                (length: LengthChoice) => String(length) === event.target.value,
              );
              navigate({ ...filter, length: chosen }, selected);
            }}
          >
            <option value="">Any</option>
            {LENGTH_CHOICES.map((length) => (
              <option key={length} value={String(length)}>
                {lengthChoiceText(length)}
              </option>
            ))}
          </select>
        </p>
        {/* #3784: labelled above its box like the selects, so the row
            fits a long choice beside it. */}
        <p role="group" aria-labelledby={heartRateId}>
          <span id={heartRateId}>Heart rate</span>
          <label>
            <input
              type="checkbox"
              name="heart-rate"
              checked={filter.heartRate === true}
              onChange={(event) => {
                navigate({ ...filter, heartRate: event.target.checked }, selected);
              }}
            />
            Target
          </label>
        </p>
      </form>
      {/* The caption names the list (`aria-labelledby`), so the #3683 link
          beside it is its own span: it is on the caption's line, not in the
          list's name. */}
      <p className="oyl-muted">
        <span id={captionId}>
          {shown.length === BUILT_IN_CARDS.length
            ? `All ${String(BUILT_IN_CARDS.length)} built-in workouts.`
            : `${String(shown.length)} of ${String(BUILT_IN_CARDS.length)} built-in workouts.`}
        </span>
        {noThreshold ? (
          <>
            {' '}
            <span className="oyl-find-threshold-aside" data-oyl-find-threshold-aside="">
              {FIND_IT_BEFORE} <a href={hrefFor(FIND_THRESHOLD_ROUTE)}>{FIND_IT_LINK}</a>
            </span>
          </>
        ) : filter.category === 'test' ? (
          <>
            {' '}
            <span className="oyl-find-threshold-aside" data-oyl-find-threshold-aside="">
              <a href={hrefFor(FIND_THRESHOLD_ROUTE)}>{RETEST_LINK}</a>
            </span>
          </>
        ) : null}
      </p>
      {shown.length === 0 ? (
        <p>No built-in workout matches these filters.</p>
      ) : (
        <>
          <ul className="oyl-pane-list" aria-labelledby={captionId}>
            {shown.map((card) => (
              <WorkoutCard
                key={card.id}
                id={card.id}
                name={card.name}
                href={hrefForWorkouts(filter, card.id)}
                current={card.id === selected}
                totalSeconds={card.totalSeconds}
                facts={factsOf(card)}
                chart={card.chart}
                builtIn={card.template.id}
              />
            ))}
          </ul>
          {/* The cards' zones, each by number and name, once for the list —
              after its last card since #3665, so the first is not pushed down. */}
          <ZoneKey zones={zones} />
        </>
      )}
      {/* #3665: after the list rather than over it, for the zone key's reason. */}
      <p>{INTRODUCTION}</p>
    </div>
  );
});

/**
 * *Clear filters*, for the list pane's heading line — #3784
 * (`shell/ListDetail.tsx` §`listAction`). Nothing while the list is not
 * filtered. On the heading's line rather than a line of its own under the
 * caption, which put the tablet's first card under y = 480 of 800. It keeps
 * the selection, as every link the list draws does.
 */
export function ClearBuiltInFilters({
  filter,
  selected,
}: {
  readonly filter: BuiltInFilter;
  readonly selected: string | undefined;
}): JSX.Element | null {
  return isFiltered(filter) ? (
    <a href={hrefForWorkouts({}, selected)} data-oyl-clear-filters="">
      Clear filters
    </a>
  ) : null;
}

/**
 * A chosen built-in in the detail pane — #2304, tailored since #2305
 * (`TailorBuiltIn.tsx`). Nothing here reads the store: a built-in is not in
 * it, and an id that names no built-in is "not found", as a saved workout's
 * would be.
 */
export function BuiltInDetail({
  id,
  thresholds,
  onSaveCopy,
}: {
  readonly id: string;
  readonly thresholds: OwnThresholds;
  readonly onSaveCopy: (name: string, workout: Workout) => Promise<string>;
}): JSX.Element {
  const card = builtInById(id);
  if (card === undefined) {
    return (
      <div className="oyl-selected">
        <h2 id={SELECTED_HEADING_ID} tabIndex={-1}>
          Workout not found
        </h2>
        <p>No built-in workout has that address. It may have been renamed in a newer version.</p>
      </div>
    );
  }
  // Keyed, so choosing another built-in starts from its own defaults.
  return (
    <TailorBuiltIn key={card.id} card={card} thresholds={thresholds} onSaveCopy={onSaveCopy} />
  );
}
