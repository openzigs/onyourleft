// SPDX-License-Identifier: AGPL-3.0-or-later

import { lazy, Suspense, useCallback, useEffect, useState, type JSX } from 'react';

import { LOAD_AT_THRESHOLD_FOR_ONE_HOUR, type RideLoad } from '@onyourleft/domain';
import {
  activityId,
  type ActivityId,
  type ActivitySummary,
  type ThresholdPowerSetBy,
} from '@onyourleft/store';

import {
  loadLibraryBests,
  loadRideChoices,
  loadRideZones,
  type LibraryBests,
  type RideZoneAnalysis,
} from '../analysis/load';
import { durationLabel, formatLoad, LOAD_BASIS_TEXT } from '../analysis/present';
import { ZoneTable } from '../analysis/ZoneTable';
import {
  backfillLoadSummaries,
  loadFitnessHistory,
  type FitnessHistory,
} from '../analysis/history';
import { sampledPoints, trendReadings, trendSentence } from '../analysis/trend';
import { ChartSlot } from '../design/ChartSlot';
import { nowOf } from '../analysis/set-threshold-power';
import type { AnalysisPort } from '../analysis/store-port';
import { thresholdSetByText } from '../analysis/threshold-set-by';
import { thresholdsToSave } from '../analysis/thresholds';
import { Button, ButtonLink } from '../design/Button';
import { EmptyState } from '../design/EmptyState';
import { KeptVisible } from '../design/KeptVisible';
import { SectionHeading } from '../design/SectionHelp';
import { StatusMessage } from '../design/StatusMessage';
import { VisuallyHidden } from '../design/VisuallyHidden';
import { pluralCount, formatDuration, formatPowerValue, POWER_UNIT } from '../format';
import { rideChoiceLabels } from '../library/ride-title';
import { FIND_THRESHOLD_ROUTE, hrefFor, hrefForFileJob, routeById } from '../shell/routes';
import { inBrowserCopy } from '../support/release-channel';
import { FIND_YOURS_BEFORE } from '../workouts/find-threshold/text';
import { ScrollTable } from '../design/ScrollTable';

/**
 * Training zones and duration personal bests (#78).
 *
 * ## Colour is never the only carrier of which zone is which
 *
 * #78's seventh criterion. Every zone is a labelled table row carrying its
 * **name**, its **range in watts or beats**, its **time** and its **share**.
 * Since #2069 a bar chart above each table draws the same rows in the zone
 * colours #2039 ruled on (ADR 0063 D-4), with each bar's number and name and
 * share beside it as text (`analysis/ZoneChart.tsx`), so the colour is a
 * second signal and never the only one. The chart is `aria-hidden`: the table
 * already says every number, and a screen reader would otherwise read each
 * share twice. It replaced the single-accent bar that sat in the Share cell.
 *
 * ## Duration bests are not segment bests, and the screen says so
 *
 * #78's eighth criterion: *"my best 20 minutes" and "my best on Box Hill" are
 * never confused*. They are different objects — one is the best average power
 * over a **span of time**, anywhere in any ride; the other is the best time
 * over a **named piece of road**. Segment bests are #67 and do not exist on
 * this device yet, so the honest thing is not to leave a silent absence: the
 * bests panel names what it is measuring in its own caption, and says in words
 * that segment bests are a separate thing this device does not hold. A rider
 * who later sees both will already have been told they are different.
 */
export interface AnalysisViewProps {
  /**
   * The local store, or `undefined` where there is none.
   *
   * `undefined` is not an error state: it is what the accessibility suite
   * renders and what a browser with no usable IndexedDB gets. The view says so
   * plainly rather than showing empty tables, which would claim the rider has
   * no rides and no bests.
   */
  readonly port?: AnalysisPort | undefined;
}

/**
 * The chart, fetched on first use.
 *
 * `React.lazy` rather than a static import, for the reason `design/ChartSlot.tsx`
 * records: a chart imported eagerly throws during the page's own render, before
 * the boundary that is supposed to replace it with its table can run. #48's
 * seventh criterion is that a failing chart does not take the page with it, and
 * this is the half of it that lives at the call site.
 */
const FitnessChart = lazy(async () => import('../analysis/FitnessChart'));

type LoadState =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'ready';
      readonly rides: readonly ActivitySummary[];
      readonly bests: LibraryBests;
    }
  | { readonly kind: 'failed'; readonly reason: string };

/**
 * Where the two thresholds go — kept on the screen beside them (#1342).
 *
 * ⚠️ **It said "Nothing is sent anywhere" until #1342, which was false for
 * threshold power.** Each clause is held to the code that makes it true by
 * `views/thresholds-disclosure.test.ts` (key names and presence; that the
 * re-plan share is never watts is `workout/replan-session.test.ts`'s, on
 * `summaryOf`):
 *
 * - **A ride analysis**: threshold power is `rider.thresholdPower` in every
 *   ride analysis' input (`@onyourleft/analysis` §`rideAnalysisInput`), read
 *   by `ride-analysis/read-input.ts` and sent by `ride-analysis/instance-job.ts`
 *   to the rider's instance, whichever model it then asks.
 * - **A re-plan during the ride**: the threshold is the divisor of each
 *   block's `meanPowerShare` (`workout/replan-session.ts` §`summaryOf`); the
 *   request (`workout/replan-job.ts` §`replanInput`) carries that share and
 *   the plan's own shares, and no watt and no threshold. It goes to the
 *   rider's instance only (`REPLAN_SOURCE`).
 * - **A synced ride** carries neither: the summary sync pushes
 *   (`ride-analysis/ride-summary.ts`) reads the threshold only as a cache key,
 *   and sync pushes no athlete row. **A private room** is sent the weight and
 *   neither threshold (`net/room-port.ts`).
 * - **Threshold heart rate** is in no analysis input and no re-plan request;
 *   the device alone checks a hold's range against it.
 *
 * A new path for either number is a new clause here, and a new row there.
 */
export const THRESHOLDS_WHERE_THEY_GO =
  'They are stored on this device with your rides. Asking for a ride analysis sends your threshold power to the model you chose, and a re-plan during the ride sends your instance each block’s power as a share of it, never in watts. Your threshold heart rate is not sent.';

/** All of it that is so in the copy that opens in a browser, which sends neither (#5059). */
const THRESHOLDS_STAY_HERE = 'They are stored on this device with your rides.';

/**
 * The sentences on this screen that are never tucked behind a section's ⓘ —
 * #666's rule, applied here by #1342: what leaves the device and to whom.
 * `a11y/kept-visible.a11y.test.tsx` fails this route if one is tucked.
 */
export const ANALYSIS_KEPT_VISIBLE: readonly string[] = [THRESHOLDS_WHERE_THEY_GO];

/** The thresholds' hint, which both boxes are described by — #1023. */
const THRESHOLD_HINT_ID = 'oyl-thresholds-hint';
/** #3689: how and when the power was set, under its field and its description. */
const THRESHOLD_SET_BY_ID = 'oyl-threshold-set-by';

export function AnalysisView({ port }: AnalysisViewProps): JSX.Element {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [selected, setSelected] = useState<ActivityId | undefined>(undefined);
  const [zones, setZones] = useState<RideZoneAnalysis | undefined>(undefined);
  /** What the threshold form holds, as typed. Empty means "not set". */
  const [powerField, setPowerField] = useState('');
  const [heartRateField, setHeartRateField] = useState('');
  const [saved, setSaved] = useState<string | undefined>(undefined);
  /** Bumped on save, so the zones and the load reload against the new numbers. */
  const [thresholdVersion, setThresholdVersion] = useState(0);
  const [history, setHistory] = useState<FitnessHistory | undefined>(undefined);
  const [backfilling, setBackfilling] = useState(false);
  const [backfillNote, setBackfillNote] = useState<string | undefined>(undefined);
  /**
   * The stored power and how it was set (#3689), read from the athlete row on
   * its own: the zones above need a ride, and the line does not.
   */
  const [storedPower, setStoredPower] = useState<
    | { readonly power: number | undefined; readonly setBy: ThresholdPowerSetBy | undefined }
    | undefined
  >(undefined);

  useEffect(() => {
    if (port === undefined) return;
    let live = true;
    void (async () => {
      const athlete = await port.store.getAthlete(port.athleteId).catch(() => undefined);
      if (live) {
        setStoredPower({ power: athlete?.thresholdPower, setBy: athlete?.thresholdPowerSetBy });
      }
    })();
    return () => {
      live = false;
    };
  }, [port, thresholdVersion]);

  const load = useCallback(async (): Promise<void> => {
    if (port === undefined) {
      return;
    }
    setState({ kind: 'loading' });
    // `thresholdVersion` is read so that saving a threshold redraws the history
    // too — every point of it is derived from the number that just changed.
    void thresholdVersion;
    try {
      const rides = await loadRideChoices(port);
      const bests = await loadLibraryBests(port);
      setState({ kind: 'ready', rides, bests });
      // Separate from the ready state deliberately: the history is one list
      // read and no decode, so it does not need to hold up the rest of the
      // screen, and a failure to draw it must not empty the page.
      setHistory(await loadFitnessHistory(port));
      // The newest ride, so the screen opens on something rather than on a
      // prompt to choose. A rider arriving here has just finished a ride far
      // more often than they have come to compare an old one.
      setSelected(rides[0]?.id);
    } catch (error: unknown) {
      // Said out loud rather than rendered as empty tables. "You have no
      // rides" is indistinguishable from the truth and is the answer a rider
      // would act on.
      setState({ kind: 'failed', reason: error instanceof Error ? error.message : String(error) });
    }
  }, [port, thresholdVersion]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (port === undefined || selected === undefined) {
      setZones(undefined);
      return;
    }
    let live = true;
    void (async () => {
      const result = await loadRideZones(port, selected);
      if (live) {
        setZones(result);
      }
    })();
    return () => {
      live = false;
    };
  }, [port, selected, thresholdVersion]);

  // The form is seeded from what is stored, and only from what is *stored*: an
  // assumed default must not be typed into the box, or a rider who never set a
  // threshold would save 200 W as though they had chosen it.
  useEffect(() => {
    if (zones === undefined) {
      return;
    }
    // A stored threshold above the maximum is shown as it is, unused, so a
    // save of the other box does not clear it unseen; saving it is refused.
    const { ignoredPower } = zones.thresholds;
    setPowerField(
      ignoredPower !== undefined
        ? String(Math.round(ignoredPower))
        : zones.thresholds.assumed.power
          ? ''
          : String(Math.round(zones.thresholds.thresholdPower)),
    );
    setHeartRateField(
      zones.thresholds.assumed.heartRate
        ? ''
        : String(Math.round(zones.thresholds.thresholdHeartRate)),
    );
  }, [zones]);

  const runBackfill = useCallback(async (): Promise<void> => {
    if (port === undefined) {
      return;
    }
    setBackfilling(true);
    try {
      const outcome = await backfillLoadSummaries(port);
      setBackfillNote(
        `Measured ${pluralCount(outcome.computed, 'more ride')}` +
          // #1084: these are marked as they are found, so no later pass counts them again.
          (outcome.nothingToWorkOut === 0
            ? ''
            : `, and found ${String(outcome.nothingToWorkOut)} with nothing to work a load out from — too short, or no usable power or heart rate`) +
          (outcome.remaining === 0 ? '.' : `. ${String(outcome.remaining)} still to go.`) +
          // #1084's review: left unmarked, so this is said on every pass that finds them.
          (outcome.noStreamsYet === 0 ? '' : ` ${noStreamsSentence(outcome.noStreamsYet)}`),
      );
      setHistory(await loadFitnessHistory(port));
    } finally {
      setBackfilling(false);
    }
  }, [port]);

  const saveThresholds = useCallback(async (): Promise<void> => {
    if (port === undefined) {
      return;
    }
    const decision = thresholdsToSave(powerField, heartRateField);
    if (decision.kind === 'refused') {
      setSaved(decision.reason);
      return;
    }
    // #3689: a power typed here is stored as typed, today. One left as it
    // was (a save of the heart rate alone) passes none, and keeps its own.
    const typed =
      decision.thresholdPower !== undefined && decision.thresholdPower !== storedPower?.power;
    await port.store.setAthleteThresholds(port.athleteId, {
      thresholdPower: decision.thresholdPower,
      thresholdHeartRate: decision.thresholdHeartRate,
      ...(typed ? { setBy: { how: 'typed', at: nowOf(port) } } : {}),
    });
    setSaved('Saved. Every zone and every load on this page now uses these numbers.');
    setThresholdVersion((version) => version + 1);
  }, [port, powerField, heartRateField, storedPower]);

  if (port === undefined) {
    return (
      <>
        <StatusMessage tone="danger">
          No local store on this browser. Rides are kept in this browser&rsquo;s own storage and
          this page cannot reach it — a private window or blocked site data is the usual reason.
        </StatusMessage>
        {/*
          #666, finishing #668's fifth criterion here: the two next steps are
          drawn as buttons rather than as links in a sentence, the way the
          Activities screen's own no-store state draws them. The rides are the
          primary — this screen is about them — and importing steps down.
        */}
        <p>
          <a className="oyl-button" href={hrefFor(routeById('activities'))}>
            Your rides
          </a>{' '}
          <a className="oyl-button oyl-button--secondary" href={hrefForFileJob('import')}>
            Import or export files
          </a>
        </p>
      </>
    );
  }

  const setByText =
    storedPower === undefined ? undefined : thresholdSetByText(storedPower.setBy, nowOf(port));

  return (
    <>
      {state.kind === 'failed' ? (
        <StatusMessage tone="warning" live>
          Could not read the rides on this device. {state.reason}
        </StatusMessage>
      ) : undefined}

      {/* #1014: the four panels flow into columns where `main` is wide enough.
          #2197: two tracks at most, because two of them sit in a column (the
          thresholds and the bests; the zones and fitness span), and a third
          track was left empty beside them (`theme.css` §`--halves`). */}
      <div className="oyl-sections oyl-sections--halves">
        <section className="oyl-panel" aria-labelledby="oyl-zones-heading">
          {/* #1013: each section keeps one line, and its explanation is behind its ⓘ. */}
          <SectionHeading
            level={2}
            id="oyl-zones-heading"
            help={
              <p>
                Zones need power or heart rate, so a ride recorded without a power meter or a
                heart-rate strap has none to show.
              </p>
            }
          >
            Time in zone
          </SectionHeading>

          <p>
            <label htmlFor="oyl-zone-ride">Ride</label>{' '}
            <select
              className="oyl-input oyl-input--block oyl-ride-picker"
              id="oyl-zone-ride"
              value={selected ?? ''}
              onChange={(event) => {
                setSelected(event.target.value === '' ? undefined : activityId(event.target.value));
              }}
            >
              {state.kind === 'ready' && state.rides.length > 0 ? (
                // #4009: named as History names them; #4010: short enough for
                // a 320 px phone, the time added only where two would match.
                rideChoiceLabels(state.rides).map((label, index) => {
                  const ride = state.rides[index];
                  return ride === undefined ? null : (
                    <option key={ride.id} value={ride.id}>
                      {label}
                    </option>
                  );
                })
              ) : (
                <option value="">
                  {state.kind === 'loading' ? 'Reading your rides…' : 'No rides on this device'}
                </option>
              )}
            </select>
          </p>

          {zones?.load === undefined ? undefined : <LoadPanel load={zones.load} />}

          {zones === undefined ? (
            state.kind === 'ready' && state.rides.length === 0 ? (
              // #943: secondary, because *Save thresholds* is this page's primary.
              <EmptyState
                art="power"
                heading="Zones after your first ride"
                level={3}
                action={
                  <ButtonLink variant="secondary" href={hrefFor(routeById('ride'))}>
                    Start a ride
                  </ButtonLink>
                }
              >
                <p>Nothing recorded yet. Zones appear here the moment you finish a ride.</p>
              </EmptyState>
            ) : (
              <p className="oyl-muted">Reading that ride…</p>
            )
          ) : (
            <>
              {zones.power === undefined && zones.heartRate === undefined ? (
                <p className="oyl-muted">
                  That ride has no power and no heart-rate data, so there are no zones to show.
                </p>
              ) : undefined}

              {zones.power === undefined ? undefined : (
                <ZoneTable
                  breakdown={zones.power}
                  movingTime={zones.movingTime}
                  unit={POWER_UNIT}
                  heading="Power zones"
                  thresholdNoun="threshold power"
                  assumed={zones.thresholds.assumed.power}
                  basis="power"
                />
              )}

              {zones.heartRate === undefined ? undefined : (
                <ZoneTable
                  breakdown={zones.heartRate}
                  movingTime={zones.movingTime}
                  unit="bpm"
                  heading="Heart-rate zones"
                  thresholdNoun="threshold heart rate"
                  assumed={zones.thresholds.assumed.heartRate}
                  basis="heartRate"
                />
              )}
            </>
          )}
        </section>

        <section className="oyl-panel" aria-labelledby="oyl-fitness-heading">
          <SectionHeading
            level={2}
            id="oyl-fitness-heading"
            help={
              <p>
                Your training load, smoothed two ways: <strong>fitness</strong> over about six weeks
                and <strong>fatigue</strong> over about one. <strong>Freshness</strong> is the gap
                between them. Rising fatigue is what training looks like, not a warning — this page
                reports what moved and by how much, and does not tell you whether that is good.
              </p>
            }
          >
            Fitness and fatigue
          </SectionHeading>

          {history === undefined ? (
            <p className="oyl-muted">Reading your history…</p>
          ) : (
            <FitnessPanel
              history={history}
              backfilling={backfilling}
              note={backfillNote}
              onBackfill={() => {
                void runBackfill();
              }}
            />
          )}
        </section>

        <section className="oyl-panel" aria-labelledby="oyl-thresholds-heading">
          <SectionHeading
            level={2}
            id="oyl-thresholds-heading"
            help={
              <p>
                Every zone boundary and every load on this page is derived from these two numbers.
              </p>
            }
          >
            Your thresholds
          </SectionHeading>
          <KeptVisible>
            <p className="oyl-muted">
              {inBrowserCopy() ? THRESHOLDS_STAY_HERE : THRESHOLDS_WHERE_THEY_GO}
            </p>
          </KeptVisible>

          <div className="oyl-trainer__form">
            {/* #4010: each field its label over its box, the same for both. */}
            <p className="oyl-threshold-field">
              <label htmlFor="oyl-threshold-power">Threshold power ({POWER_UNIT})</label>
              <input
                className="oyl-input"
                id="oyl-threshold-power"
                inputMode="numeric"
                aria-describedby={
                  setByText === undefined
                    ? THRESHOLD_HINT_ID
                    : `${THRESHOLD_SET_BY_ID} ${THRESHOLD_HINT_ID}`
                }
                value={powerField}
                placeholder="not set"
                onChange={(event) => {
                  setPowerField(event.target.value);
                  setSaved(undefined);
                }}
              />
            </p>
            {/* #3689: how and when the stored power was set, and past eight
              weeks that a fresh test keeps targets right — read here, where
              the threshold is, never announced. The link after it is #3688's. */}
            {setByText === undefined ? undefined : (
              <p
                id={THRESHOLD_SET_BY_ID}
                className="oyl-muted oyl-field-hint"
                data-oyl-threshold-set-by=""
              >
                {setByText.set}
                {setByText.retest === undefined ? undefined : ` ${setByText.retest}`}
              </p>
            )}
            {/* #3688: a link, never a button, so it cannot save the form; its
              words are the title of the screen it opens. A row of its own, so
              it reads under the power field and before the heart-rate one. */}
            <p className="oyl-field-hint" data-oyl-find-threshold-link="">
              {FIND_YOURS_BEFORE}{' '}
              <a href={hrefFor(FIND_THRESHOLD_ROUTE)}>{FIND_THRESHOLD_ROUTE.title}</a>
            </p>
            <p className="oyl-threshold-field">
              <label htmlFor="oyl-threshold-heart-rate">Threshold heart rate (bpm)</label>
              <input
                className="oyl-input"
                id="oyl-threshold-heart-rate"
                inputMode="numeric"
                aria-describedby={THRESHOLD_HINT_ID}
                value={heartRateField}
                placeholder="not set"
                onChange={(event) => {
                  setHeartRateField(event.target.value);
                  setSaved(undefined);
                }}
              />
            </p>
            {/* #1023: the two fields' instruction is under them and is their
              description (WCAG 2.2 SC 3.3.2), not behind the section's ⓘ. */}
            <p id={THRESHOLD_HINT_ID} className="oyl-muted oyl-field-hint">
              Leave one blank to go back to the assumed default.
            </p>
            <Button
              onClick={() => {
                void saveThresholds();
              }}
            >
              Save thresholds
            </Button>
          </div>

          {saved === undefined ? undefined : (
            <StatusMessage tone={saved.startsWith('Saved') ? 'success' : 'warning'} live>
              {saved}
            </StatusMessage>
          )}
        </section>

        {/* #2195: its two-column table fits a column, so it sits beside the
            thresholds rather than across the page (`theme.css` §"Across every
            column"). */}
        <section
          className="oyl-panel oyl-sections__fits-column"
          aria-labelledby="oyl-bests-heading"
        >
          <SectionHeading
            level={2}
            id="oyl-bests-heading"
            help={
              <p>
                The best average power you have held for each length of time, anywhere in any ride
                on this device. These are <strong>not</strong> segment bests: a duration best is a
                span of time, a segment best is a named stretch of road. This device does not hold
                segment bests — they are a separate feature and they will be shown separately.
              </p>
            }
          >
            Duration personal bests
          </SectionHeading>

          {state.kind === 'ready' ? <BestsTable bests={state.bests} /> : undefined}
        </section>
      </div>

      <p>
        <a href={hrefFor(routeById('activities'))}>Your rides</a>
        {' · '}
        <a href={hrefForFileJob('import')}>Import or export files</a>
      </p>
    </>
  );
}

/**
 * The bests table's caption — #4010: "across 1 of the 1 rides" read as a
 * counter, not a sentence. Every ride carrying power is said as all of them.
 */
export function bestsCaption(withPower: number, read: number): string {
  const lead = 'Best average power over each duration,';
  if (withPower === read) {
    return read === 1
      ? `${lead} from the one ride on this device.`
      : `${lead} across all ${pluralCount(read, 'ride')} on this device.`;
  }
  return `${lead} across ${pluralCount(withPower, 'ride')} of the ${String(read)} on this device.`;
}

function BestsTable({ bests }: { readonly bests: LibraryBests }): JSX.Element {
  if (bests.curve.length === 0) {
    return (
      <p className="oyl-muted">
        {bests.activitiesRead === 0
          ? 'Nothing recorded yet. Duration bests appear here once you have ridden with a power meter.'
          : // #4010: never "None of the 1 rides".
            bests.activitiesRead === 1
            ? 'The one ride on this device carries no power data, so there are no duration bests to show yet.'
            : `None of the ${pluralCount(bests.activitiesRead, 'ride')} on this device carries power data, so there are no duration bests to show yet.`}
      </p>
    );
  }
  return (
    <>
      <ScrollTable
        className="oyl-table"
        caption={bestsCaption(bests.activitiesWithPower, bests.activitiesRead)}
      >
        <thead>
          <tr>
            <th scope="col">Duration</th>
            <th scope="col">Best average power ({POWER_UNIT})</th>
          </tr>
        </thead>
        <tbody>
          {bests.curve.map((effort) => (
            <tr key={effort.duration}>
              <th scope="row">
                {durationLabel(effort.duration)}
                <VisuallyHidden> ({formatDuration(effort.duration)})</VisuallyHidden>
              </th>
              <td>{formatPowerValue(effort.power)}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
      {bests.truncated ? (
        <StatusMessage tone="info">
          These are your bests across the {pluralCount(bests.activitiesRead, 'most recent ride')} on
          this device, not across every ride you have ever stored here.
        </StatusMessage>
      ) : undefined}
    </>
  );
}

/**
 * One ride's load, and — the part #76's fifth criterion is actually about —
 * which channel it came from.
 *
 * The basis is a sentence rather than a badge. "Heart rate" alone would tell a
 * rider which trace was used and not that the two numbers are on the same scale
 * without being the same measurement, which is the thing that would let them
 * compare Tuesday against Thursday and draw a wrong conclusion.
 */
function LoadPanel({ load }: { readonly load: RideLoad }): JSX.Element {
  return (
    <div className="oyl-ride-summary">
      <dl className="oyl-metric">
        <dt className="oyl-metric__label">Ride load</dt>
        <dd className="oyl-metric__value">{formatLoad(load.load)}</dd>
        <dd className="oyl-metric__note">
          An hour at your threshold is {String(LOAD_AT_THRESHOLD_FOR_ONE_HOUR)}. This one is{' '}
          {LOAD_BASIS_TEXT[load.basis]}
        </dd>
        <dd className="oyl-metric__note">
          Measured over the {formatDuration(load.coveredSeconds)} the sensor actually reported.
        </dd>
      </dl>
    </div>
  );
}

interface FitnessPanelProps {
  readonly history: FitnessHistory;
  readonly backfilling: boolean;
  readonly note: string | undefined;
  readonly onBackfill: () => void;
}

/**
 * The chart, its readings, what it rests on, and the offer to measure more.
 *
 * ⚠️ The **readings** are the non-visual equivalent #77's sixth criterion asks
 * for — current values, direction and recent change, in sentences. Not the
 * table: a decade of riding is 3 650 rows, and a table nobody can read is not
 * an equivalent of a picture anybody can. The table beside the chart is
 * sampled, and it is there for a reader who wants the numbers rather than for
 * one who cannot see the drawing.
 */
function FitnessPanel({ history, backfilling, note, onBackfill }: FitnessPanelProps): JSX.Element {
  const readings = trendReadings(history.points);
  const sampled = sampledPoints(history.points);

  if (history.points.length === 0) {
    return (
      <>
        <p className="oyl-muted">
          {history.ridesWithoutSummary === 0
            ? history.ridesWithNoLoad === 0
              ? 'Nothing to chart yet. This fills in as you record or import rides.'
              : // #1084: rides are here, and none of them could ever give a load.
                `Nothing to chart yet. ${noLoadSentence(history.ridesWithNoLoad)} This fills in as you record or import rides with power or heart rate.`
            : // #4010: never "None of the 1 rides".
              history.ridesWithoutSummary === 1
              ? 'The one ride on this device has not been measured for load yet.'
              : `None of the ${pluralCount(history.ridesWithoutSummary, 'ride')} on this device has been measured for load yet.`}
        </p>
        {history.ridesWithoutSummary === 0 ? undefined : (
          <BackfillControl
            missing={history.ridesWithoutSummary}
            backfilling={backfilling}
            onBackfill={onBackfill}
          />
        )}
        <BackfillNote note={note} />
      </>
    );
  }

  return (
    <>
      <ul className="oyl-metric-grid">
        {readings.map((reading) => (
          <li className="oyl-metric" key={reading.label}>
            <span className="oyl-metric__label">{reading.label}</span>
            <span className="oyl-metric__value">{String(Math.round(reading.value))}</span>
            <span className="oyl-metric__note">{trendSentence(reading)}</span>
          </li>
        ))}
      </ul>

      <ChartSlot
        caption={`Fitness and fatigue across ${pluralCount(history.points.length, 'day')}, from ${pluralCount(history.ridesCounted, 'measured ride')}`}
        columns={['Day', 'Load', 'Fitness', 'Fatigue', 'Freshness']}
        rows={sampled.map((point) => [
          point.day,
          String(Math.round(point.load)),
          String(Math.round(point.base)),
          String(Math.round(point.recent)),
          String(Math.round(point.freshness)),
        ])}
        emptyMessage="Nothing to chart yet."
        chart={
          // ⚠️ The boundary is not optional. Without it the suspending chunk
          // suspends the *whole* tree, so the readings, the thresholds and the
          // personal bests all stop rendering while a drawing loads — which is
          // how this was found. `ActivityDetailView` wraps its trace the same
          // way, and `null` is the right fallback: `ChartSlot`'s table is
          // already beside it, so there is nothing missing to apologise for.
          <Suspense fallback={null}>
            <FitnessChart points={history.points} />
          </Suspense>
        }
        tablePosition="beside"
      />

      {history.points[0]?.warmingUp === true && history.points.at(-1)?.warmingUp === true ? (
        <StatusMessage tone="info">
          Both averages start from zero on the day of your first ride, because this device has no
          record of what you did before it. The first few weeks of this chart are therefore climbing
          out of nothing rather than describing your training.
        </StatusMessage>
      ) : undefined}

      <p className="oyl-muted">{basisNote(history)}</p>

      {history.ridesWithoutSummary === 0 ? undefined : (
        <BackfillControl
          missing={history.ridesWithoutSummary}
          backfilling={backfilling}
          onBackfill={onBackfill}
        />
      )}
      <BackfillNote note={note} />
    </>
  );
}

/**
 * What the last measuring pass did, kept alive after the control it came from.
 *
 * `live`, so a screen-reader user hears the outcome of a button they pressed
 * without having to go looking for it.
 */
function BackfillNote({ note }: { readonly note: string | undefined }): JSX.Element | undefined {
  return note === undefined ? undefined : (
    <StatusMessage tone="success" live>
      {note}
    </StatusMessage>
  );
}

/**
 * What the line is made of.
 *
 * #77's eighth criterion: the chart states the basis rather than silently
 * blending power-derived and heart-rate-derived loads. "Mixed" is the honest
 * answer for most real histories and is said plainly, because a rider comparing
 * this year against last needs to know if the measurement changed underneath
 * them.
 */
function basisNote(history: FitnessHistory): string {
  // #1084: a ride with nothing to work a load out from is said, not hidden.
  const without =
    history.ridesWithNoLoad === 0 ? '' : ` ${noLoadSentence(history.ridesWithNoLoad)}`;
  return `${basisOf(history)}${without}`;
}

/**
 * How many rides have no load at all — #1084. Worded to be true of every
 * marked ride, including one stored before #1084 that the backfill marked:
 * the streams it read held nothing a load could come from.
 */
function noLoadSentence(count: number): string {
  return count === 1
    ? '1 ride has no load: nothing on it was enough to work one out from.'
    : `${String(count)} rides have no load: nothing on them was enough to work one out from.`;
}

/**
 * Rides a pass found with no recording stored — #1084's review. They may be a
 * save another tab has not finished, so they are looked at again next time
 * rather than called rides with no load.
 */
function noStreamsSentence(count: number): string {
  return count === 1
    ? '1 ride has no recording stored yet, so it was left to look at again next time.'
    : `${String(count)} rides have no recording stored yet, so they were left to look at again next time.`;
}

function basisOf(history: FitnessHistory): string {
  const from = `Built from ${pluralCount(history.ridesCounted, 'measured ride')}`;
  if (history.bases.length === 0) {
    return `${from}.`;
  }
  if (history.bases.length > 1) {
    return `${from}, some measured from power and some from heart rate. The two share a scale without being the same measurement, so a stretch built from heart rate is a rougher estimate than one built from power.`;
  }
  return history.bases[0] === 'power'
    ? `${from}, all measured from power.`
    : `${from}, all measured from heart rate — a rougher estimate than power, because heart rate lags an effort and levels off near the top.`;
}

/** The offer to measure rides that carry no load summary yet. */
/**
 * The offer to measure rides that carry no load summary yet.
 *
 * ⚠️ It does **not** own the "what happened" message. This control disappears
 * the moment the last ride is measured — which is exactly when the rider most
 * needs to be told the work succeeded — so a note rendered inside it would
 * vanish in the same frame it was written. Found by a test asserting the
 * confirmation and getting a screen with no trace of it.
 */
function BackfillControl({
  missing,
  backfilling,
  onBackfill,
}: {
  readonly missing: number;
  readonly backfilling: boolean;
  readonly onBackfill: () => void;
}): JSX.Element {
  return (
    <>
      <StatusMessage tone="info">
        {String(missing)} {missing === 1 ? 'ride was' : 'rides were'} imported before this device
        measured load, so {missing === 1 ? 'it is' : 'they are'} not in the chart. Measuring{' '}
        {missing === 1 ? 'it' : 'them'} reads each ride&rsquo;s samples once and stores the result,
        so it only has to happen once.
      </StatusMessage>
      <Button variant="secondary" onClick={onBackfill} disabled={backfilling}>
        {backfilling ? 'Measuring…' : `Measure ${String(missing)} more`}
      </Button>
    </>
  );
}
