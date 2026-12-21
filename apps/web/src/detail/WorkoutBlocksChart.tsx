// SPDX-License-Identifier: AGPL-3.0-or-later

import { useMemo, type JSX } from 'react';

import type { Watts } from '@onyourleft/domain';
import type { WorkoutBlockFact } from '@onyourleft/store';

import { BAND_TOKENS, type ColourToken } from '../design/tokens';
import { ZoneKey, zonesPainted } from '../design/ZoneKey';
import { CHART_HEIGHT, CHART_WIDTH } from '../workouts/block-chart';
import { workoutBlocksChart } from './workout-blocks-chart';

/**
 * The class each part of the chart is painted by, and the token it paints
 * with — #3670, `BLOCK_CHART_PAINTS`' pattern. The bars are the block chart's
 * own zone fills (`oyl-block-chart__band-*`); everything else is here, and
 * `theme.css` §"A RIDE'S WORKOUT BLOCKS" is the same table as rules, held to
 * it both ways by `WorkoutBlocksChart.test.tsx`.
 *
 * ⚠️ **The casing.** `ink` on a zone fill is as low as 1.15:1 (the threshold
 * zone, dark palette), so every outline and chevron is drawn over a wider
 * stroke of `surface` first, as the Ride screen's now-marker is: the outline
 * keeps its contrast against the well wherever it crosses a bar (SC 1.4.11).
 */
export const WORKOUT_BLOCKS_CHART_PAINTS: readonly {
  readonly className: string;
  readonly token: ColourToken;
  readonly property: 'stroke' | 'color';
}[] = [
  { className: 'oyl-blocks-chart__casing', token: 'surface', property: 'stroke' },
  { className: 'oyl-blocks-chart__plan', token: 'ink', property: 'stroke' },
  { className: 'oyl-blocks-chart__skipped', token: 'ink', property: 'stroke' },
  { className: 'oyl-blocks-chart__hold', token: 'ink', property: 'stroke' },
  { className: 'oyl-blocks-chart__chevron', token: 'ink', property: 'stroke' },
  { className: 'oyl-blocks-chart__hatch', token: 'inkMuted', property: 'stroke' },
  { className: 'oyl-blocks-chart__rule', token: 'border', property: 'stroke' },
  { className: 'oyl-blocks-chart__threshold', token: 'ink', property: 'stroke' },
  { className: 'oyl-blocks-chart__label', token: 'inkMuted', property: 'color' },
];

/** `bandVo2` → `oyl-block-chart__band-vo2`: the block chart's fill for that zone. */
function bandClass(token: string): string {
  return `oyl-block-chart__${token.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

/** `0.4` → `"40%"`, for a label's place. */
function percent(fraction: number): string {
  return `${String(Math.round(fraction * 10_000) / 100)}%`;
}

/**
 * A block number's classes: every other one, then all but every fifth, are
 * dropped on a narrow chart (`theme.css`), and never the first.
 */
function numberClass(number: number): string {
  const classes = ['oyl-blocks-chart__label', 'oyl-blocks-chart__number'];
  if (number !== 1 && number % 2 === 0) classes.push('oyl-blocks-chart__number--even');
  if (number !== 1 && number % 5 !== 0) classes.push('oyl-blocks-chart__number--not-fifth');
  return classes.join(' ');
}

/** The legend: only what this chart draws, each in one short sentence. */
function legendOf(drawn: {
  readonly cutShort: boolean;
  readonly skipped: boolean;
  readonly eased: boolean;
  readonly hold: boolean;
}): string {
  return [
    drawn.cutShort ? 'Hatched: cut short.' : '',
    drawn.skipped ? 'Dashed outline: skipped.' : '',
    drawn.eased ? 'Chevron: the trainer was eased when your cadence fell.' : '',
    drawn.hold ? 'Dotted top: a heart-rate hold, drawn at its starting target.' : '',
  ]
    .filter((sentence) => sentence !== '')
    .join(' ');
}

export interface WorkoutBlocksChartProps {
  /** The ride's workout blocks (`RideFacts.workoutBlocks`). */
  readonly blocks: readonly WorkoutBlockFact[];
  /** The threshold the ride recorded (`RideFacts.workoutThreshold`), and no other. */
  readonly threshold: Watts;
}

/**
 * A ride's workout drawn as planned against what was ridden — #3670. Above
 * the blocks table on the ride's page, lazy-loaded inside a render boundary
 * (`views/ActivityDetailView.tsx`), so a chart that throws leaves the table.
 *
 * ⚠️ **`aria-hidden`, the lines around it included.** The table under it
 * states every figure the chart draws, and is the section's content for a
 * screen reader straight after its heading. The words here say what the
 * shapes mean, and the shapes are only for the eye.
 */
export default function WorkoutBlocksChart({
  blocks,
  threshold,
}: WorkoutBlocksChartProps): JSX.Element | null {
  const chart = useMemo(() => workoutBlocksChart(blocks, threshold), [blocks, threshold]);
  if (chart === undefined) return null;
  const outlines = chart.plan + chart.skipped + chart.hold + chart.chevrons;
  const legend = legendOf(chart.drawn);
  return (
    <div className="oyl-blocks-chart" aria-hidden="true" data-oyl-workout-blocks-chart="">
      <p className="oyl-muted">Planned (outline) and your average power (bar), by block.</p>
      <div className="oyl-blocks-chart__frame">
        <div className="oyl-blocks-chart__scale">
          {chart.scale.map((mark) => (
            <span
              key={mark.label}
              className="oyl-blocks-chart__label"
              style={{ bottom: percent(mark.at) }}
            >
              {mark.label}
            </span>
          ))}
        </div>
        <svg
          className="oyl-blocks-chart__drawing"
          focusable="false"
          preserveAspectRatio="none"
          viewBox={`0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`}
        >
          {chart.bars.map((d, band) =>
            d === '' ? null : (
              // A band's index is its identity: there are exactly seven.
              <path key={band} className={bandClass(BAND_TOKENS[band] ?? 'bandRecovery')} d={d} />
            ),
          )}
          {chart.hatch === '' ? null : <path className="oyl-blocks-chart__hatch" d={chart.hatch} />}
          {chart.rules === '' ? null : <path className="oyl-blocks-chart__rule" d={chart.rules} />}
          <path className="oyl-blocks-chart__threshold" d={chart.threshold} />
          {outlines === '' ? null : <path className="oyl-blocks-chart__casing" d={outlines} />}
          {chart.plan === '' ? null : <path className="oyl-blocks-chart__plan" d={chart.plan} />}
          {chart.skipped === '' ? null : (
            <path className="oyl-blocks-chart__skipped" d={chart.skipped} />
          )}
          {chart.hold === '' ? null : <path className="oyl-blocks-chart__hold" d={chart.hold} />}
          {chart.chevrons === '' ? null : (
            <path className="oyl-blocks-chart__chevron" d={chart.chevrons} />
          )}
        </svg>
        <div className="oyl-blocks-chart__numbers">
          {chart.numbers.map((each) => (
            <span
              key={each.number}
              className={numberClass(each.number)}
              style={{ left: percent(each.at) }}
            >
              {String(each.number)}
            </span>
          ))}
        </div>
      </div>
      <ZoneKey zones={zonesPainted(chart.bars)} />
      {legend === '' ? null : <p className="oyl-muted">{legend}</p>}
    </div>
  );
}
