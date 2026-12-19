// SPDX-License-Identifier: AGPL-3.0-or-later

import { memo, useMemo, type JSX } from 'react';

import type { ColourToken } from '../design/tokens';
import { ZoneKey, zonesPainted } from '../design/ZoneKey';
import { CHART_HEIGHT, CHART_WIDTH, type BlockChartSegment } from './block-chart';
import { BlockChartDrawing } from './BlockChart';
import { profileChart, type ProfileTick } from './profile-chart';

/**
 * The class each part of the profile's frame is painted by, and the token it
 * paints with — #3666, `BLOCK_CHART_PAINTS`' pattern: `theme.css`
 * §"THE WORKOUT PROFILE" is the same table as rules, and `ProfileChart.test.tsx`
 * holds the two together both ways. The blocks themselves, the well and the
 * dashed 100 % rule are the block chart's (`BLOCK_CHART_PAINTS`).
 */
export const PROFILE_CHART_PAINTS: readonly {
  readonly className: string;
  readonly token: ColourToken;
  readonly property: 'stroke' | 'color';
}[] = [
  { className: 'oyl-profile-chart__rule', token: 'border', property: 'stroke' },
  { className: 'oyl-profile-chart__label', token: 'inkMuted', property: 'color' },
];

/**
 * A minute label's classes: the first set from its left edge, the last at the
 * right-hand edge set back inside the box, the rest centred on their minute;
 * and a thinned one marked, for the narrow axis to drop.
 */
function tickClass(index: number, last: number, tick: ProfileTick): string {
  const classes = ['oyl-profile-chart__label', 'oyl-profile-chart__tick'];
  if (index === 0) classes.push('oyl-profile-chart__tick--first');
  else if (index === last && tick.at > 0.95) classes.push('oyl-profile-chart__tick--last');
  if (tick.thin) classes.push('oyl-profile-chart__tick--thin');
  return classes.join(' ');
}

/** `0.4` → `"40%"`, for a label's place. */
function percent(fraction: number): string {
  return `${String(Math.round(fraction * 10_000) / 100)}%`;
}

/**
 * A workout's profile — #3666: the block chart, large, with its scale (50 %,
 * 100 % and 150 % of threshold, labelled in a gutter) and the minutes under
 * it, then the key to the zones it paints. One component for the three places
 * a workout is drawn before it is ridden: a saved workout's detail, a
 * built-in's preview and the builder, so the picture a rider builds is the
 * picture they will see. `profile-chart.ts` is the geometry.
 *
 * ⚠️ **`aria-hidden`, labels and all.** The workout is in words beside it — the
 * blocks table on a saved workout, the list in the builder and the preview —
 * and the drawing repeats them. Its numbers are HTML rather than SVG `<text>`,
 * which the stretched drawing would stretch with it.
 *
 * `memo`, and the model is computed in `useMemo` on the segments: the
 * builder re-renders on every keystroke in its name box, and the profile is
 * redrawn only when a block changes.
 */
export const ProfileChart = memo(function ProfileChart({
  segments,
}: {
  readonly segments: readonly BlockChartSegment[];
}): JSX.Element {
  const chart = useMemo(() => profileChart(segments), [segments]);
  const lastTick = chart.ticks.length - 1;
  return (
    <>
      <div className="oyl-profile-chart" aria-hidden="true" data-oyl-profile-chart="">
        <div className="oyl-profile-chart__scale">
          {chart.scale.map((rule) => (
            <span
              key={rule.share}
              className="oyl-profile-chart__label"
              style={{ bottom: percent(rule.at) }}
            >
              {rule.label}
            </span>
          ))}
        </div>
        <div className="oyl-profile-chart__plot">
          <BlockChartDrawing paths={chart.paths} className="oyl-block-chart--profile" />
          {chart.rules === '' ? null : (
            <svg
              className="oyl-profile-chart__rules"
              focusable="false"
              preserveAspectRatio="none"
              viewBox={`0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`}
            >
              <path className="oyl-profile-chart__rule" d={chart.rules} />
            </svg>
          )}
        </div>
        {/* The minutes' unit, once, under the scale's gutter. */}
        <div className="oyl-profile-chart__unit">
          <span className="oyl-profile-chart__label">min</span>
        </div>
        <div className="oyl-profile-chart__axis">
          {chart.ticks.map((tick, index) => (
            <span
              key={tick.minutes}
              className={tickClass(index, lastTick, tick)}
              style={{ left: percent(tick.at) }}
            >
              {tick.label}
            </span>
          ))}
        </div>
      </div>
      <ZoneKey zones={zonesPainted(chart.paths.bands)} />
    </>
  );
});
