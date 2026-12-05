// SPDX-License-Identifier: AGPL-3.0-or-later

import { Fragment, type JSX } from 'react';

// The part's own module, not the kit's index: a list reaches only what it draws (#941).
import { Reading } from '../design/Reading';
import type { BlockChartPaths } from './block-chart';
import { durationReadings } from './library';
import { WorkoutCardArt } from './WorkoutCardArt';

/**
 * One workout on a Workouts list — #3665: the rider's own (`WorkoutsView.tsx`)
 * and the built-ins (`BuiltInWorkouts.tsx`) draw the same card.
 *
 * ```
 *  Easy spin                                      the name, the link, the whole width
 *  Recovery · hardest 50% of threshold            one muted line of facts
 *  100%┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈   30 min    the profile, 4rem, on one scale; the length
 * ```
 *
 * The length is what a rider picks a workout by, so it is a {@link Reading},
 * one value-unit pair per unit ("1 h 5 min" is two: #1000), whose text is the
 * length in words. It is beside the profile rather than beside the name, as
 * #3665's sketch drew it: on the CI runner's wider font a name and its facts
 * wrapped beside the reading on most cards, and 56 built-ins came to 8.4
 * phone screens where the issue's bound is 8. Beside the profile, nothing
 * shares the name's row and the card is about 108 px. The shape sentence is on the workout's detail, not here:
 * the drawing says it at a glance and the detail says it in words.
 *
 * ⚠️ **The card is the link's target, and the link is still the name.** The
 * name's `::after` covers the card (`theme.css` §`.oyl-workout-card`), so a
 * thumb anywhere on the card opens it, and the card can be as short as its
 * words: a 44 px row for the name alone would make 56 built-ins more than
 * eight screens on a phone. The drawing takes no press (`pointer-events: none`).
 *
 * Its zones are named once, after the list, by the list (#2039).
 */
export function WorkoutCard({
  id,
  name,
  href,
  current,
  totalSeconds,
  facts,
  chart,
  builtIn,
}: {
  /** The selection id, on the link as `data-oyl-select`. */
  readonly id: string;
  readonly name: string;
  readonly href: string;
  /** Whether this workout is the one shown in the detail pane. */
  readonly current: boolean;
  readonly totalSeconds: number;
  /** The muted line under the name: the category, the hardest target. */
  readonly facts: string;
  readonly chart: BlockChartPaths;
  /** A built-in's template id, as `data-oyl-built-in` on the card. */
  readonly builtIn?: string | undefined;
}): JSX.Element {
  return (
    <li className="oyl-pane-list__item oyl-shape-card oyl-workout-card" data-oyl-built-in={builtIn}>
      <a href={href} data-oyl-select={id} aria-current={current ? 'true' : undefined}>
        {name}
      </a>
      <p className="oyl-workout-card__length">
        {durationReadings(totalSeconds).map(({ value, unit }, index) => (
          // A pair's place is its identity: an hour's, then the minutes'.
          <Fragment key={index}>
            {index === 0 ? null : ' '}
            <Reading value={value} unit={unit} />
          </Fragment>
        ))}
      </p>
      <p className="oyl-muted oyl-workout-card__facts">{facts}</p>
      <WorkoutCardArt chart={chart} />
    </li>
  );
}
