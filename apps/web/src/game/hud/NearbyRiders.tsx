// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The riders near you, on the HUD** — #2386: the riders just ahead and
 * behind on a free ride, each with the time gap, the distance and their W/kg,
 * and the rider's own line between them (`nearby-riders.ts` builds it and says
 * who may be on it).
 *
 * Drawn in a race's standings' place and by their rules (`theme.css` §"A
 * RACE'S STANDINGS", §"THE RIDERS NEAR YOU"): a panel at the end edge on a
 * tablet, visually hidden on a phone, where the corners are taken. ⚠️ **Not a
 * live region**, for `RaceStandings.tsx`'s reason: it changes every second,
 * and spoken it would drown the HUD's one region. A screen reader reaches it
 * as a labelled section when it asks.
 */

import type { JSX, ReactNode } from 'react';

import { NEARBY_TEXT, type NearbyRidersView } from './nearby-riders';

export function NearbyRiders(props: {
  readonly nearby: NearbyRidersView;
  /** The control that swaps this panel with a loop's lap splits — #2080, `LapSplits.tsx`. */
  readonly swap?: ReactNode;
}): JSX.Element {
  const { lines, ahead, behind } = props.nearby;
  const summary = (
    <p className="oyl-hud__standings-summary">{NEARBY_TEXT.summary(ahead, behind)}</p>
  );
  return (
    <section
      className="oyl-hud__panel oyl-hud__standings oyl-hud__nearby"
      aria-label={NEARBY_TEXT.name}
    >
      {props.swap === undefined ? (
        summary
      ) : (
        <div className="oyl-hud__standings-head">
          {summary}
          {props.swap}
        </div>
      )}
      {/* `role="list"` because list-style none makes WebKit drop the semantics. */}
      <ul className="oyl-hud__standings-list" role="list">
        {lines.map((line) => (
          <li
            key={line.key}
            className={`oyl-hud__standings-line${line.you ? ' oyl-hud__standings-line--you' : ''}`}
            aria-current={line.you ? 'true' : undefined}
          >
            {/* The spaces are the words' own, for a screen reader; the grid drops them. */}
            <span className="oyl-hud__standings-who">{line.who}</span>{' '}
            <span className="oyl-hud__standings-gap">{line.gap}</span>{' '}
            <span className="oyl-hud__nearby-distance">{line.distance}</span>{' '}
            <span className="oyl-hud__standings-figure">{line.figure}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
