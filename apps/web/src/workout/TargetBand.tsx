// SPDX-License-Identifier: AGPL-3.0-or-later

import { memo, type JSX } from 'react';

import { RenderBoundary } from '../design/ChartSlot';
import { StatusMessage } from '../design/StatusMessage';
import type { ColourToken } from '../design/tokens';

import {
  ERG_CUE,
  LOW_CADENCE_LABEL,
  sameBand,
  smoothedPower,
  targetBand,
  targetBandLabels,
  targetBandWords,
  type TargetBand as Band,
  type TargetBandInput,
} from './target-band';
import { paceGuideWords, type PaceGuide } from './test-guidance';

/**
 * The class each mark of the band is painted by, and the token it paints
 * with — #1434. `theme.css` §"THE BLOCK'S TARGET BAND" is the same table as
 * rules. Every token is one `tokens.ts` already pairs with `surface`, the
 * well the gauge paints for itself, or with `surfaceRaised` where a mark
 * crosses the band.
 *
 * Not colour alone (SC 1.4.1): the band is a shaded box with edges, the 3 s
 * power a tall bar with a cap, the block's average a ring — and the line
 * under the gauge says in words where the power is against the band.
 */
export const TARGET_BAND_PAINTS: readonly {
  readonly className: string;
  readonly token: ColourToken;
  readonly property: 'background-color' | 'border-color';
}[] = [
  { className: 'oyl-target-band__gauge', token: 'border', property: 'border-color' },
  { className: 'oyl-target-band__band', token: 'surfaceRaised', property: 'background-color' },
  { className: 'oyl-target-band__band', token: 'ink', property: 'border-color' },
  { className: 'oyl-target-band__power', token: 'accentText', property: 'background-color' },
  { className: 'oyl-target-band__average', token: 'ink', property: 'border-color' },
  // #3659: the shape beside the standing's word — a chevron the way to go,
  // or a diamond in the band — drawn in borders only.
  { className: 'oyl-target-band__way', token: 'ink', property: 'border-color' },
];

export interface TargetBandProps {
  readonly workout: TargetBandInput;
  /**
   * `'pace-guide'` — #3685: a threshold test's self-paced effort, drawn with
   * the same gauge around {@link pace}. It never says "Target" and never says
   * "ERG": the trainer is sent no target in it, and a band to pace by is not
   * one. Absent, the block's target band (#1434).
   */
  readonly mode?: 'target' | 'pace-guide' | undefined;
  /** The pace guide to draw, in `'pace-guide'` mode. @see workout/test-guidance.ts */
  readonly pace?: PaceGuide | undefined;
}

/**
 * The block being ridden against its target, on the Ride screen — #1434.
 * `target-band.ts` is the numbers and the words, and says when there is no
 * band at all; then this renders nothing.
 *
 * ⚠️ **An image with a name**: the gauge is `role="img"` named with every
 * number it is drawn from, and the same numbers are written beside it.
 *
 * ⚠️ **A band that throws draws nothing and takes nothing with it**
 * (`RenderBoundary`): it sits on the screen that holds *End workout*.
 */
export function TargetBand(props: TargetBandProps): JSX.Element {
  return (
    <RenderBoundary fallback={null}>
      <Drawn {...props} />
    </RenderBoundary>
  );
}

const percent = (value: number): string => `${value.toFixed(2)}%`;

/** The pace guide's gauge reaches this share of its middle each way, or 50 W. */
const PACE_SCALE_SHARE = 0.5;
const PACE_SCALE_MINIMUM_WATTS = 50;

/**
 * A threshold test's pace guide on the band's gauge — #3685. The band is the
 * guide, the bar the 3 s power, the ring the average so far; the line above
 * says each in words, and the line under it once what the guide is.
 */
function PaceDrawn({ workout, pace }: TargetBandProps & { readonly pace: PaceGuide }): JSX.Element {
  const smoothed = smoothedPower(workout);
  const words = paceGuideWords(pace, smoothed);
  const middle = (pace.low + pace.high) / 2;
  const reach = Math.max(PACE_SCALE_MINIMUM_WATTS, middle * PACE_SCALE_SHARE);
  const bottom = Math.max(0, middle - reach);
  const top = middle + reach;
  const place = (value: number): number =>
    Math.min(100, Math.max(0, ((value - bottom) / (top - bottom)) * 100));
  return (
    <div className="oyl-target-band" data-oyl-pace-guide={pace.basis}>
      <p className="oyl-target-band__heading">
        <span className="oyl-target-band__reading">{words.line}</span>
      </p>
      {/* #3659: the figure carries the gauge's margins, as the block's band does. */}
      <div className="oyl-target-band__figure">
        <div className="oyl-target-band__gauge" role="img" aria-label={`${words.line}.`}>
          <span
            className="oyl-target-band__band"
            style={{
              left: percent(place(pace.low)),
              width: percent(place(pace.high) - place(pace.low)),
            }}
          />
          {pace.averageSoFar === undefined ? null : (
            <span
              className="oyl-target-band__average"
              data-oyl-mark="average"
              style={{ left: percent(place(pace.averageSoFar)) }}
            />
          )}
          {smoothed === undefined ? null : (
            <span
              className="oyl-target-band__power"
              data-oyl-mark="power"
              style={{ left: percent(place(smoothed)) }}
            />
          )}
        </div>
      </div>
      <p className="oyl-target-band__cue">{words.under}</p>
    </div>
  );
}

function Drawn({ workout, mode, pace }: TargetBandProps): JSX.Element | null {
  if (mode === 'pace-guide') {
    return pace === undefined ? null : <PaceDrawn workout={workout} pace={pace} />;
  }
  const band = targetBand(workout);
  if (band === undefined) {
    return null;
  }
  return <BandDrawn band={band} />;
}

/** Which way the standing's shape points — #3659: up for more power, down for less. */
const WAY = { under: 'up', over: 'down', in: 'hold' } as const;

/**
 * The block's band, drawn — #3659: memoised on the band's numbers
 * (`target-band.ts` §`sameBand`), so the snapshot's several notifications a
 * second re-render it only when the 3 s power, the average, the target or
 * the time left has moved: about once a second.
 */
const BandDrawn = memo(
  function BandDrawn({ band }: { readonly band: Band }): JSX.Element {
    const words = targetBandWords(band);
    return (
      <div className="oyl-target-band" data-oyl-target-band={band.standing ?? 'none'}>
        {/*
          #3658: the range only. The target is the Now card's large reading
          above, and the time left its other one, so neither is said again here.
        */}
        <p className="oyl-target-band__heading">
          <span className="oyl-target-band__reading">{words.band}</span>
        </p>
        {/*
          #3659: the bar and its scale are ONE image, named with every number,
          so the scale's numbers (HTML, never SVG text) are hidden with it.
        */}
        <div className="oyl-target-band__figure" role="img" aria-label={words.name}>
          <div className="oyl-target-band__gauge">
            <span
              className="oyl-target-band__band"
              style={{ left: percent(band.at.low), width: percent(band.at.high - band.at.low) }}
            />
            {band.at.average === undefined ? null : (
              <span
                className="oyl-target-band__average"
                data-oyl-mark="average"
                style={{ left: percent(band.at.average) }}
              />
            )}
            {band.at.smoothed === undefined ? null : (
              <span
                className="oyl-target-band__power"
                data-oyl-mark="power"
                data-oyl-beyond={band.beyond}
                style={{ left: percent(band.at.smoothed) }}
              />
            )}
          </div>
          <div className="oyl-target-band__scale" aria-hidden="true">
            {targetBandLabels(band).map((label, index) => (
              <span
                key={index}
                className="oyl-target-band__label"
                data-oyl-label={label.kind}
                style={label.kind === 'end' ? undefined : { left: percent(label.at) }}
              >
                {label.watts}
              </span>
            ))}
          </div>
        </div>
        <p className="oyl-target-band__standing">
          <span className="oyl-target-band__reading oyl-target-band__word">
            {band.standing === undefined ? null : (
              <span
                className="oyl-target-band__way"
                data-oyl-way={WAY[band.standing]}
                aria-hidden="true"
              />
            )}
            {words.standing}
          </span>
          {words.readings === '' ? null : <span>{words.readings}</span>}
        </p>
        <p className="oyl-target-band__cue">{ERG_CUE}</p>
        {words.cadence === undefined ? null : (
          <StatusMessage tone="warning" label={LOW_CADENCE_LABEL}>
            {words.cadence}
          </StatusMessage>
        )}
      </div>
    );
  },
  (before, after) => sameBand(before.band, after.band),
);
