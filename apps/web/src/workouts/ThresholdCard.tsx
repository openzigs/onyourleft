// SPDX-License-Identifier: AGPL-3.0-or-later

import type { JSX } from 'react';

import { useOwnThresholds } from '../analysis/own-thresholds';
import type { AnalysisPort } from '../analysis/store-port';
import { FIND_THRESHOLD_ROUTE, hrefFor } from '../shell/routes';
import {
  CARD_FIND_LINK,
  CARD_NONE_SET,
  CARD_TEST_LINK,
  cardThresholdText,
} from './find-threshold/text';

/**
 * The Workouts screen's threshold card, in the screen's header — #3838, Owner
 * decision D4 of 2026-12-06: the way to Find your threshold, on Workouts with
 * no filter chosen, and the rider's threshold beside it.
 *
 * ## In the header, not the list
 *
 * `shell/AppShell.tsx` draws it in the title block, on the title's row, so it
 * is on Workouts whichever list is shown and costs the tablet's first screen
 * no line: the first built-in stays above y = 480 of 800
 * (`list-detail.browser.spec.ts` §"#3665"), with nine pixels to spare before
 * it. It replaced #3683's "No threshold? Find it" and #3721's "Retest your
 * threshold" beside the built-in list's caption; the second was there only
 * under the tests filter, so a rider with a threshold had no way in from an
 * unfiltered list (#3824).
 *
 * ## The threshold is read, never carried
 *
 * Through `analysis/own-thresholds.ts` §`useOwnThresholds`, the athlete
 * record's own read, which the Analysis screen's form saves to. The card is
 * mounted with the Workouts route and unmounted when the rider leaves it, so
 * a threshold set on Analysis, by Find your threshold or after a test is read
 * again on the way back (`threshold-card.store.test.tsx`).
 *
 * Nothing while the record is being read, so a rider with a threshold never
 * sees "No threshold set" for the length of one read. A record that could not
 * be read (#3746) says no number at all, rather than "No threshold set" for a
 * rider who may have one, and keeps the way in.
 *
 * ## One target
 *
 * The whole card is the link's target (the link's `::after` covers it, as a
 * workout card's does, `theme.css` §`.oyl-threshold-card`), and the link's
 * name is its own words alone. Both riders go to the same address as the
 * links it replaced: the Find your threshold screen, which states a set
 * threshold and leads to *Before you start* for the test it suggests. No test
 * is chosen for the rider here (`find-threshold/answers.ts`: a guessed answer
 * is a recommendation the rider did not ask for).
 */
export function ThresholdCard({
  analysis,
}: {
  readonly analysis: AnalysisPort | undefined;
}): JSX.Element | null {
  const thresholds = useOwnThresholds(analysis);
  if (!thresholds.read) {
    return null;
  }
  const power = thresholds.power;
  const fact =
    power !== undefined ? cardThresholdText(power) : thresholds.failed ? undefined : CARD_NONE_SET;
  return (
    <div className="oyl-threshold-card" data-oyl-threshold-card="">
      {/* The space is for the words read as text; the flex row draws none. */}
      {fact === undefined ? null : (
        <>
          <span data-oyl-threshold-fact="">{fact}</span>{' '}
        </>
      )}
      <a href={hrefFor(FIND_THRESHOLD_ROUTE)}>
        {power === undefined ? CARD_FIND_LINK : CARD_TEST_LINK}
      </a>
    </div>
  );
}
