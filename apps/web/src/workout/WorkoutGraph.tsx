// SPDX-License-Identifier: AGPL-3.0-or-later

import { Fragment, memo, useMemo, type JSX } from 'react';

import { RenderBoundary } from '../design/ChartSlot';
import { BAND_TOKENS, type ColourToken } from '../design/tokens';
import { ZoneKey, zonesPainted } from '../design/ZoneKey';
import { CHART_WIDTH } from '../workouts/block-chart';

import {
  HEART_RATE_LANE_HEIGHT,
  isFinished,
  PLAN_LANE_HEIGHT,
  RAIL_DRAWING_HEIGHT,
  STRIP_PROFILE_HEIGHT,
  TRACE_LANE_HEIGHT,
  workoutGraphKey,
  workoutGraphLabels,
  workoutGraphMemoKey,
  workoutGraphPaths,
  workoutGraphText,
  workoutStripNext,
  workoutStripPaths,
  workoutStripName,
  workoutStripReadings,
  type LaneLabel,
  type WorkoutGraphInput,
} from './workout-graph';

/**
 * The class each part of the Ride screen's graph is painted by, and the token
 * it paints with — #1307. `theme.css` §"THE RUNNING WORKOUT'S GRAPH" is the
 * same table as rules, and `WorkoutGraph.test.tsx` holds the two together in
 * both directions, so no part of the graph names a colour of its own. The
 * bands and a free ride are `BlockChart.tsx`'s classes, used as they are.
 *
 * Every token is one `tokens.ts` §CONTRAST_REQUIREMENTS pairs with `surface`,
 * which is the well the graph paints for itself, or with `surfaceRaised`
 * where a mark crosses a shaded step.
 */
export const WORKOUT_GRAPH_PAINTS: readonly {
  readonly className: string;
  readonly token: ColourToken;
  readonly property: 'fill' | 'stroke';
}[] = [
  { className: 'oyl-workout-graph__replaced', token: 'inkMuted', property: 'stroke' },
  { className: 'oyl-workout-graph__asked', token: 'inkMuted', property: 'stroke' },
  { className: 'oyl-workout-graph__held', token: 'surfaceRaised', property: 'fill' },
  { className: 'oyl-workout-graph__held-edge', token: 'ink', property: 'stroke' },
  // #3660: the plan's scale — the 100 % rule in ink, the others in border.
  { className: 'oyl-workout-graph__rule', token: 'border', property: 'stroke' },
  { className: 'oyl-workout-graph__threshold', token: 'ink', property: 'stroke' },
  // #3660: now, its cap and the current block's outline, each `ink` over a
  // wider `surface` casing of the same path, so it touches `surface` on both
  // sides whatever zone it crosses (`workout-graph.ts`'s module note).
  { className: 'oyl-workout-graph__current-casing', token: 'surface', property: 'stroke' },
  { className: 'oyl-workout-graph__current', token: 'ink', property: 'stroke' },
  { className: 'oyl-workout-graph__now-casing', token: 'surface', property: 'stroke' },
  { className: 'oyl-workout-graph__now', token: 'ink', property: 'stroke' },
  { className: 'oyl-workout-graph__now-cap-casing', token: 'surface', property: 'stroke' },
  { className: 'oyl-workout-graph__now-cap', token: 'ink', property: 'fill' },
  // #3660: the rail under the plan — filled to now, an outline after — and its ticks.
  { className: 'oyl-workout-graph__rail', token: 'border', property: 'stroke' },
  { className: 'oyl-workout-graph__rail-fill', token: 'ink', property: 'fill' },
  { className: 'oyl-workout-graph__ticks', token: 'border', property: 'stroke' },
  { className: 'oyl-workout-graph__range', token: 'surfaceRaised', property: 'fill' },
  { className: 'oyl-workout-graph__range-edge', token: 'inkMuted', property: 'stroke' },
  { className: 'oyl-workout-graph__heart-rate', token: 'ink', property: 'stroke' },
  // #3661: the band to ride in — shaded, its two edges and its centre line
  // in ink — the power line, and the newest reading as a dot over a casing.
  { className: 'oyl-workout-graph__band', token: 'surfaceRaised', property: 'fill' },
  { className: 'oyl-workout-graph__band-edge', token: 'ink', property: 'stroke' },
  { className: 'oyl-workout-graph__band-centre', token: 'ink', property: 'stroke' },
  { className: 'oyl-workout-graph__power', token: 'accentText', property: 'stroke' },
  { className: 'oyl-workout-graph__newest-casing', token: 'surface', property: 'stroke' },
  { className: 'oyl-workout-graph__newest', token: 'accentText', property: 'stroke' },
];

/** The HUD's zone colours, zone 1 to 7: the profile's blocks, lowest band first (#3662). */
const HUD_ZONE_TOKENS = [
  'hudZone1',
  'hudZone2',
  'hudZone3',
  'hudZone4',
  'hudZone5',
  'hudZone6',
  'hudZone7',
] as const satisfies readonly ColourToken[];

/** Band 0 → `oyl-workout-strip__zone--1`. */
function stripZoneClass(band: number): string {
  return `oyl-workout-strip__zone--${String(band + 1)}`;
}

/**
 * The HUD strip's table, for the same reason. ⚠️ **The HUD's own tokens, on
 * the HUD panel's own surface**: the strip paints no well. The first pass
 * painted the page's light `surface`, which made a near-white box the
 * brightest thing in a dark corner of the ride. Every token here is a pair
 * `tokens.ts` holds against `hudSurface`.
 *
 * Not colour alone (SC 1.4.1): what is ASKED — the band, the range — is
 * dashed, and what the rider is doing is a solid line ending in a dot. The
 * profile's zones are told apart by their HEIGHT as well as their colour,
 * and what is ridden by the tick and the line under it, not by colour or
 * opacity (#3662). ⚠️ `hudInk` on a zone fill is as low as 1.24:1 (zone 4),
 * so the tick and the dot are cased in `hudSurface` and no text is drawn on a
 * block.
 */
export const WORKOUT_STRIP_PAINTS: readonly {
  readonly className: string;
  readonly token: ColourToken;
  readonly property: 'fill' | 'stroke';
}[] = [
  { className: 'oyl-workout-strip__band', token: 'hudInkMuted', property: 'stroke' },
  { className: 'oyl-workout-strip__power', token: 'hudInk', property: 'stroke' },
  { className: 'oyl-workout-strip__newest-casing', token: 'hudSurface', property: 'stroke' },
  { className: 'oyl-workout-strip__newest', token: 'hudInk', property: 'stroke' },
  { className: 'oyl-workout-strip__range', token: 'hudInkMuted', property: 'stroke' },
  { className: 'oyl-workout-strip__heart-rate', token: 'hudInk', property: 'stroke' },
  ...HUD_ZONE_TOKENS.map((token, index) => ({
    className: stripZoneClass(index),
    token,
    property: 'fill' as const,
  })),
  { className: 'oyl-workout-strip__ridden', token: 'hudInk', property: 'stroke' },
  { className: 'oyl-workout-strip__now-casing', token: 'hudSurface', property: 'stroke' },
  { className: 'oyl-workout-strip__now', token: 'hudInk', property: 'stroke' },
];

/** `bandVo2` → `oyl-block-chart__band-vo2`: `BlockChart.tsx`'s rule. */
function bandClass(token: string): string {
  return `oyl-block-chart__${token.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

export interface WorkoutGraphProps {
  readonly workout: WorkoutGraphInput;
}

/**
 * A running workout drawn on the Ride screen — #1307. `workout-graph.ts` is
 * the geometry, the numbers and the sentences, and says why each part is
 * drawn the way it is.
 *
 * ⚠️ **An image with a name, not decoration**: `role="img"` and the sentence
 * that says what it shows, on the frame that holds every lane. The numbers
 * written on the lanes are inside that image and hidden with its marks —
 * the name says each of them. The sentences the panel already carries stay
 * where they are; this repeats their numbers and replaces none.
 *
 * ⚠️ **The numbers are HTML above and beside each drawing, never SVG text**:
 * each lane's drawing is stretched to its box (`preserveAspectRatio="none"`),
 * and text inside it would be stretched with it. A scale's numbers stand in
 * a gutter to the drawing's left, the same width on every lane, so no number
 * covers a mark and the two five-minute lanes share one time axis.
 *
 * ⚠️ **A graph that throws draws nothing and takes nothing with it**
 * (`RenderBoundary`): it sits on the screen that holds *End workout*.
 */
export function WorkoutGraph(props: WorkoutGraphProps): JSX.Element {
  return (
    <RenderBoundary fallback={null}>
      <Drawn {...props} />
    </RenderBoundary>
  );
}

/**
 * The game HUD's compact strip — #1307, redrawn by #3662. @see WORKOUT_STRIP_PAINTS
 *
 * ⚠️ **`memo`, on the snapshot object**: the HUD renders every animation
 * frame, and the workout it hands over is a new object about once a second
 * (`GameView` copies it out each second, #3153). The same object is the same
 * picture, so a frame does not render the strip at all; a new object with the
 * same values is caught one step in, by `useDrawnInput`, and builds nothing.
 */
export const WorkoutStrip = memo(function WorkoutStrip(props: WorkoutGraphProps): JSX.Element {
  return (
    <RenderBoundary fallback={null}>
      <Strip {...props} />
    </RenderBoundary>
  );
});

const optional = (className: string, d: string): JSX.Element | null =>
  d === '' ? null : <path className={className} d={d} />;

function Caption({ label }: { readonly label: LaneLabel }): JSX.Element {
  return (
    <p className="oyl-workout-graph__caption">
      <span>{label.title}</span>
      {label.reading === '' ? null : label.parts === undefined ? (
        <span className="oyl-workout-graph__reading">{label.reading}</span>
      ) : (
        // #3661: the live numbers apart, at the `lead` size and in the metric
        // type (ADR 0063 D-5) — unless the caption says more than the two
        // numbers (`qualified`), which keeps the caption's own size and face.
        // The separator is in the text and not drawn, so the caption reads as
        // it always did.
        <span
          className="oyl-workout-graph__readings"
          data-oyl-qualified={label.qualified === true ? '' : undefined}
        >
          {label.parts.map((part, index) => (
            <Fragment key={part}>
              {index === 0 ? null : <span className="oyl-workout-graph__separator"> · </span>}
              <span
                className={
                  label.qualified === true
                    ? 'oyl-workout-graph__reading'
                    : 'oyl-workout-graph__reading oyl-workout-graph__reading--lead'
                }
              >
                {label.qualified === true ? unitsOf(part) : part}
              </span>
            </Fragment>
          ))}
        </span>
      )}
    </p>
  );
}

/**
 * A qualified reading's units, each kept on one line — #3661: "No target
 * sent" and "(plan asks 75 W)" break apart where the lane is narrow, never
 * inside "75 W)". `theme.css` sets a qualified caption as running text.
 */
function unitsOf(part: string): JSX.Element[] {
  return part.split(/ (?=\()/).map((unit, index) => (
    <Fragment key={unit}>
      {index === 0 ? null : ' '}
      <span className="oyl-workout-graph__unit">{unit}</span>
    </Fragment>
  ));
}

function laneSvg(
  lane: 'plan' | 'heart-rate' | 'trace',
  height: number,
): {
  readonly className: string;
  readonly focusable: 'false';
  readonly preserveAspectRatio: 'none';
  readonly viewBox: string;
} {
  return {
    className: `oyl-workout-graph__svg oyl-workout-graph__svg--${lane}`,
    focusable: 'false',
    preserveAspectRatio: 'none',
    viewBox: `0 0 ${String(CHART_WIDTH)} ${String(height)}`,
  };
}

/**
 * The input to draw from, the SAME object for as long as nothing the graph
 * reads has changed — #1313, `workout-graph.ts` §`workoutGraphMemoKey`. The
 * snapshot is a new object several times a second; this is new about once.
 */
function useDrawnInput(workout: WorkoutGraphInput): WorkoutGraphInput {
  const key = workoutGraphMemoKey(workout);
  const { timeline, trace, replaced } = workout;
  // ⚠️ `workout` is deliberately not a dependency: the four that are cover
  // everything the graph reads from it, so a newer object with the same key
  // and arrays draws exactly what this one does.
  return useMemo(() => workout, [key, timeline, trace, replaced]);
}

function Drawn(props: WorkoutGraphProps): JSX.Element {
  const workout = useDrawnInput(props.workout);
  const paths = useMemo(() => workoutGraphPaths(workout), [workout]);
  const text = useMemo(() => workoutGraphText(workout), [workout]);
  const labels = useMemo(() => workoutGraphLabels(workout), [workout]);
  const key = useMemo(() => workoutGraphKey(workout), [workout]);
  const { plan, heartRate, trace } = paths;
  // #3669: ridden to its end, the whole plan is the picture: no last minutes.
  const finished = isFinished(workout);
  return (
    <div className="oyl-workout-graph" data-oyl-workout-graph="panel">
      <div role="img" aria-label={text} className="oyl-workout-graph__frame">
        <div aria-hidden="true" className="oyl-workout-graph__lanes">
          <div className="oyl-workout-graph__lane" data-oyl-lane="plan">
            <Caption label={labels.plan} />
            <div className="oyl-workout-graph__well">
              <svg {...laneSvg('plan', PLAN_LANE_HEIGHT)}>
                {optional('oyl-workout-graph__replaced', plan.replaced)}
                {plan.blocks.bands.map((d, band) =>
                  d === '' ? null : (
                    <path
                      key={band}
                      className={bandClass(BAND_TOKENS[band] ?? 'bandRecovery')}
                      d={d}
                    />
                  ),
                )}
                {optional('oyl-block-chart__free-ride', plan.blocks.freeRide)}
                {plan.rules.map((rule) => (
                  <path
                    key={rule.share}
                    className={
                      rule.share === 1 ? 'oyl-workout-graph__threshold' : 'oyl-workout-graph__rule'
                    }
                    d={rule.d}
                  />
                ))}
                {optional('oyl-workout-graph__held', plan.heldArea)}
                {optional('oyl-workout-graph__held-edge', plan.heldEdge)}
                {optional('oyl-workout-graph__asked', plan.asked)}
                {/* Each cased mark: the wider `surface` path first, then the `ink` one. */}
                {optional('oyl-workout-graph__current-casing', plan.current)}
                {optional('oyl-workout-graph__current', plan.current)}
                {optional('oyl-workout-graph__now-casing', plan.now)}
                {plan.now === '' ? null : (
                  <path
                    className="oyl-workout-graph__now"
                    d={plan.now}
                    data-fraction={plan.nowFraction.toFixed(4)}
                  />
                )}
                {optional('oyl-workout-graph__now-cap-casing', plan.nowCap)}
                {optional('oyl-workout-graph__now-cap', plan.nowCap)}
              </svg>
              {/* The scale's numbers, each beside its rule; 100 % with the rider's watts. */}
              {plan.rules.map((rule) => (
                <span
                  key={rule.share}
                  className={`oyl-workout-graph__scale oyl-workout-graph__scale--rule${
                    rule.share === 1 ? '' : ' oyl-workout-graph__scale--minor'
                  }`}
                  style={{ top: `${(rule.at * 100).toFixed(2)}%` }}
                >
                  {rule.label}
                  {rule.watts === undefined ? null : (
                    <span className="oyl-workout-graph__watts">
                      <span className="oyl-workout-graph__separator"> · </span>
                      {rule.watts}
                    </span>
                  )}
                </span>
              ))}
            </div>
            {/* Under the drawing: the rail, filled to now, and the time axis. */}
            <div className="oyl-workout-graph__timeline">
              <svg
                className="oyl-workout-graph__rail-drawing"
                focusable="false"
                preserveAspectRatio="none"
                viewBox={`0 0 ${String(CHART_WIDTH)} ${String(RAIL_DRAWING_HEIGHT)}`}
              >
                <path className="oyl-workout-graph__rail" d={plan.railTrack} />
                {optional('oyl-workout-graph__rail-fill', plan.railFill)}
                {optional('oyl-workout-graph__ticks', plan.ticks)}
              </svg>
              <div className="oyl-workout-graph__axis">
                {plan.axis.map((label) => (
                  <span
                    key={label.at}
                    className={[
                      'oyl-workout-graph__tick',
                      ...(label.keep ? ['oyl-workout-graph__tick--keep'] : []),
                      ...(label.crowded ? ['oyl-workout-graph__tick--crowded'] : []),
                      ...(label.align === 'middle'
                        ? []
                        : [`oyl-workout-graph__tick--${label.align}`]),
                    ].join(' ')}
                    style={{ left: `${(label.at * 100).toFixed(2)}%` }}
                  >
                    {label.text}
                  </span>
                ))}
                {plan.elapsed === undefined ? null : (
                  <span
                    className={`oyl-workout-graph__elapsed${
                      plan.elapsed.flipped ? ' oyl-workout-graph__elapsed--flipped' : ''
                    }`}
                    style={{ left: `${(plan.elapsed.at * 100).toFixed(2)}%` }}
                  >
                    {plan.elapsed.text}
                  </span>
                )}
              </div>
            </div>
          </div>
          {finished || heartRate === undefined || labels.heartRate === undefined ? null : (
            <div className="oyl-workout-graph__lane" data-oyl-lane="heart-rate">
              <Caption label={labels.heartRate} />
              <div className="oyl-workout-graph__well">
                <svg {...laneSvg('heart-rate', HEART_RATE_LANE_HEIGHT)}>
                  {optional('oyl-workout-graph__range', heartRate.range)}
                  {optional('oyl-workout-graph__range-edge', heartRate.rangeEdges)}
                  {optional('oyl-workout-graph__heart-rate', heartRate.line)}
                </svg>
                {/* The range's two edges, in beats per minute, each beside its
                    own dashed line. A position, not a paint. */}
                <span
                  className="oyl-workout-graph__scale oyl-workout-graph__scale--edge"
                  style={{ top: `${(heartRate.highAt * 100).toFixed(2)}%` }}
                >
                  {String(heartRate.high)}
                </span>
                <span
                  className="oyl-workout-graph__scale oyl-workout-graph__scale--edge"
                  style={{ top: `${(heartRate.lowAt * 100).toFixed(2)}%` }}
                >
                  {String(heartRate.low)}
                </span>
              </div>
            </div>
          )}
          {finished ? null : (
            <div className="oyl-workout-graph__lane" data-oyl-lane="trace">
              <Caption label={labels.trace} />
              <div className="oyl-workout-graph__well">
                <svg {...laneSvg('trace', TRACE_LANE_HEIGHT)}>
                  {optional('oyl-workout-graph__band', trace.bandArea)}
                  {optional('oyl-workout-graph__band-edge', trace.bandEdges)}
                  {optional('oyl-workout-graph__band-centre', trace.targetEdge)}
                  {optional('oyl-workout-graph__power', trace.power)}
                  {/* The newest reading: the wider `surface` dot first, then the reading's. */}
                  {optional('oyl-workout-graph__newest-casing', trace.newest)}
                  {optional('oyl-workout-graph__newest', trace.newest)}
                </svg>
                {/* #3661: the scale's two ends and the target now, in watts. */}
                <span className="oyl-workout-graph__scale oyl-workout-graph__scale--top">
                  {String(trace.topWatts)}
                </span>
                {trace.target === undefined ? null : (
                  <span
                    className="oyl-workout-graph__scale oyl-workout-graph__scale--target"
                    style={{ top: `${(trace.target.at * 100).toFixed(2)}%` }}
                  >
                    {String(trace.target.watts)}
                  </span>
                )}
                <span className="oyl-workout-graph__scale oyl-workout-graph__scale--bottom">
                  {String(trace.bottomWatts)}
                </span>
              </div>
              {/* #3661: the five-minute lanes' one time axis, under the lowest of them. */}
              <div className="oyl-workout-graph__timeline oyl-workout-graph__timeline--trace">
                <div className="oyl-workout-graph__axis">
                  {trace.axis.map((label, index) => (
                    <span
                      key={label.text}
                      className={[
                        'oyl-workout-graph__tick',
                        ...(label.keep ? ['oyl-workout-graph__tick--keep'] : []),
                        ...(index === 0 ? ['oyl-workout-graph__tick--start'] : []),
                        ...(index === trace.axis.length - 1
                          ? ['oyl-workout-graph__tick--end']
                          : []),
                      ].join(' ')}
                      style={{ left: `${(label.at * 100).toFixed(2)}%` }}
                    >
                      {label.text}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      {/* Beside the frame on a landscape tablet, under it elsewhere (`theme.css`). */}
      <div className="oyl-workout-graph__notes">
        {key === '' ? null : <p className="oyl-muted oyl-workout-graph__key">{key}</p>}
        {/* #2039: every zone the plan paints, by its number and name (SC 1.4.1). */}
        <ZoneKey zones={zonesPainted(plan.blocks.bands)} />
      </div>
    </div>
  );
}

function Strip(props: WorkoutGraphProps): JSX.Element {
  const workout = useDrawnInput(props.workout);
  const paths = useMemo(() => workoutStripPaths(workout), [workout]);
  // ⚠️ Named WITHOUT what a re-plan replaced (#1244's review). The strip draws
  // no outline, and `workoutGraphText` ends "The dotted outline is the plan
  // before it was changed." whenever it is handed one: a name describing a
  // picture that is not there, from the first accepted move to the end.
  const name = useMemo(() => workoutStripName(workout), [workout]);
  const readings = useMemo(() => workoutStripReadings(workout), [workout]);
  const line = useMemo(() => workoutStripNext(workout), [workout]);
  const { lane, profile } = paths;
  // ⚠️ At most 24 elements, whatever the workout (#3662): every one is laid
  // out again when the strip renders, once a second, beside the 3D world.
  return (
    <div
      role="img"
      aria-label={name}
      // `oyl-hud__plan-svg` is the route plan's own sizing rule: the strip
      // takes its place and its size, so the panel is the height it was (#1169).
      className="oyl-workout-strip oyl-hud__plan-svg"
      data-oyl-workout-graph="hud"
      data-oyl-lane={lane.kind}
    >
      {/* #3662: the two numbers a rider wants, in the HUD's own reading and
          label classes — the size the *To go* tile's are (`theme.css`). */}
      <dl aria-hidden="true" className="oyl-workout-strip__readings">
        <dt className="oyl-hud__label">Target</dt>
        <dd className="oyl-hud__value">{readings.target}</dd>
        <dt className="oyl-hud__label">Left</dt>
        <dd className="oyl-hud__value">{readings.left}</dd>
      </dl>
      <svg
        aria-hidden="true"
        className="oyl-workout-strip__lane"
        focusable="false"
        preserveAspectRatio="none"
        viewBox={`0 0 ${String(CHART_WIDTH)} ${String(paths.laneHeight)}`}
      >
        {lane.kind === 'power' ? (
          <>
            {optional('oyl-workout-strip__band', lane.band)}
            {optional('oyl-workout-strip__power', lane.power)}
            {optional('oyl-workout-strip__newest-casing', lane.newest)}
            {optional('oyl-workout-strip__newest', lane.newest)}
          </>
        ) : (
          <>
            {optional('oyl-workout-strip__range', lane.range)}
            {optional('oyl-workout-strip__heart-rate', lane.heartRate)}
          </>
        )}
      </svg>
      <svg
        aria-hidden="true"
        className="oyl-workout-strip__profile"
        focusable="false"
        preserveAspectRatio="none"
        viewBox={`0 0 ${String(CHART_WIDTH)} ${String(STRIP_PROFILE_HEIGHT)}`}
      >
        {profile.zones.map((d, band) =>
          d === '' ? null : <path key={band} className={stripZoneClass(band)} d={d} />,
        )}
        {optional('oyl-workout-strip__ridden', profile.ridden)}
        <path className="oyl-workout-strip__now-casing" d={profile.now} />
        <path
          className="oyl-workout-strip__now"
          d={profile.now}
          data-fraction={profile.nowFraction.toFixed(4)}
        />
      </svg>
      {/* One line, "Next 2 min at 55%". In a part of its own so that #1313's
          phone layout, which sets a part on a line of its own, still applies. */}
      <p aria-hidden="true" className="oyl-workout-strip__text">
        <span className="oyl-workout-strip__part">{line}</span>
      </p>
    </div>
  );
}
