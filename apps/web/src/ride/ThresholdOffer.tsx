// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useRef, useState, type JSX, type MouseEvent } from 'react';

import {
  RAMP_TEST,
  TWENTY_MINUTE_TEST,
  type ThresholdTestKind,
  type Watts,
  THRESHOLD_POWER_MAXIMUM,
} from '@onyourleft/domain';
import type { ThresholdPowerSource } from '@onyourleft/store';

import { setThresholdPower } from '../analysis/set-threshold-power';
import type { AnalysisPort } from '../analysis/store-port';
import { Button, ButtonLink } from '../design/Button';
import { Reading } from '../design/Reading';
import { StatusMessage } from '../design/StatusMessage';
import { hrefFor, routeById } from '../shell/routes';
import { hrefForRidingBuiltIn, rideFromAppStartingPoint } from '../workouts/built-in-ride';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import {
  AT_LEAST_NEXT_TEXT,
  CAVEAT_TEXT,
  changesText,
  NO_ESTIMATE_HEADING,
  noEstimateText,
  rangeText,
  RETEST_TEXT,
  salvageText,
  suggestionText,
  waysOn,
  workedOutText,
  type TestRideEstimate,
  type WayOn,
} from '../workouts/threshold-test-result';

/**
 * A threshold test's result, offered after the ride — #2307, under the
 * library epic #2295; made complete and honest by #3687 (epic #3675).
 *
 * ## An estimate, said as one
 *
 * The number is a reading, "about 234 W" (ADR 0030 R8: the uncertainty in the
 * same phrase as the number), then the suggestion beside the threshold the
 * rider has now, and three facts in a `dl`: how it was worked out with the
 * rider's own numbers, how sure (the range, and any caveat about the ramp's
 * steps), and what it changes. Every sentence is `threshold-test-result.ts`'s,
 * made from `THRESHOLD_TEST_RULES`. A ramp ridden to its top says "at least",
 * with no range, and that a second ramp will start higher.
 *
 * ## Nothing is written except by *Set*
 *
 * Two answers: set it, or keep what they have. Nothing is written until they
 * press the first; the second, *Done* on the result card, or leaving the
 * screen, writes nothing. A test that made no estimate says so kindly under
 * its own heading, never "failed", offers ways on that are links (none starts
 * a ride), and has nothing to accept: not a threshold, not an estimate, not a
 * record of the attempt.
 *
 * ## One place writes a threshold
 *
 * The answer is written by `analysis/set-threshold-power.ts`, through the
 * analysis port's `setAthleteThresholds`, the write the Analysis screen's
 * threshold form makes and the only one there is (`analysis/store-port.ts`).
 * It replaces BOTH thresholds, so the rider's threshold heart rate is read
 * first and written back as it was: only the power changes, and heart rate is
 * never inferred from a power test. The Find your threshold screen's "From
 * your rides" card (#3683) writes through the same function.
 *
 * ## The number big, and one primary — Owner decision D2, #3834
 *
 * The estimate is drawn at the ride's two-metre size (`Reading`'s `metric`,
 * the metric cards' own), the largest number in the result, so it reads from
 * the saddle; no new type scale. **Set my threshold to N W** is the one
 * primary and **Keep N W** names the threshold the rider has now; the two
 * stack on a phone (the ruling of 2026-11-07 (f)). D2 supersedes #3687's
 * ruling, which had the result card's *Done* as the primary and both answers
 * secondary: while the answers are up the card's *Done* is drawn secondary
 * (`RideView.tsx`), and once one is given it is the primary again. The
 * threshold is never set automatically. Beside a NEW ride (#3626) *Set* stays
 * secondary, because *Stop* is that screen's primary ({@link
 * ThresholdOfferProps.primary}). The saved ride's page draws this same offer
 * (`views/ActivityDetailView.tsx`), through the same writer.
 *
 * ## No estimate: one primary, and the threshold as it stands — D3, #3835
 *
 * A test that made no estimate states the threshold the rider keeps, says
 * which kind of gap it was when a gap refused it, and has **one** primary: its
 * first way on, *Ride the test again* for the app's pause or a salvage. The
 * result card's *Done* is drawn secondary beside it (`RideView.tsx`), so the
 * screen still has one. A ramp whose peak minute had too big a gap gets a
 * probably-low figure from its best whole minute, in a sentence and never as
 * the reading.
 */
export interface ThresholdOfferProps {
  readonly offer: TestRideEstimate;
  /** The rider's threshold power now, or `undefined` with none set. */
  readonly current: Watts | undefined;
  /** Where the answer is written; `undefined` where this browser has no store. */
  readonly analysis: AnalysisPort | undefined;
  /** The rider set the estimate as their threshold power. */
  readonly onAccepted: (power: Watts) => void;
  /**
   * The rider answered — set, kept, or a set that could not be written (whose
   * warning sends them to the Analysis screen). The owner's ruling of
   * 2026-12-02 on #3626: until then a workout opened over the saved ride
   * leaves its card, and this offer, where they are.
   */
  readonly onAnswered?: (() => void) | undefined;
  /**
   * #3626's re-review: where given, a quiet *Not now* under the two answers,
   * which puts the offer away and writes nothing. Offered beside a NEW ride,
   * where the result card's *Done* is no longer there to do it; it counts as
   * an answer, so the offer is never asked again — the rider's choice, never
   * lost silently. Absent under the card, which has *Done*.
   */
  readonly onNotNow?: (() => void) | undefined;
  /**
   * D2, #3834: whether *Set* is drawn as the screen's one primary — the
   * result and the saved ride's page. `false` beside a new ride, where *Stop*
   * is the primary (#668).
   */
  readonly primary?: boolean | undefined;
}

/** What the offer says. */
export const THRESHOLD_OFFER_TEXT = {
  heading: 'Threshold estimate',
  readingLabel: 'Estimate',
  workedOutTerm: 'How it was worked out',
  howSureTerm: 'How sure',
  changesTerm: 'What it changes',
  accept: (power: Watts): string => `Set my threshold to ${String(power)} W`,
  /** D2: names the threshold the rider has now; with none, says it stays unset. */
  keep: (current: Watts | undefined): string =>
    current === undefined ? 'Leave my threshold unset' : `Keep ${String(current)} W`,
  notNow: 'Not now',
  accepted: (power: Watts): string =>
    `Your threshold power is now ${String(power)} W. Workouts and zones use it from now on.`,
  kept: 'Your threshold power is as it was. Nothing was changed.',
  failed:
    'Your threshold could not be saved on this device, so it is as it was. You can set it on ' +
    'the Analysis screen.',
  noStore: 'This browser has no local store, so the estimate cannot be set from here.',
  /** An estimate above the threshold maximum: shown, never offered to set. */
  tooHigh: (power: Watts): string =>
    `${String(power)} W is above the ${String(THRESHOLD_POWER_MAXIMUM)} W this app accepts as a ` +
    'threshold power, so it cannot be set. A power reading that spiked can do this; ' +
    'you can set your threshold on the Analysis screen.',
} as const;

const TEMPLATES = { ramp: RAMP_TEST.template, 'twenty-minute': TWENTY_MINUTE_TEST.template };

/** How a threshold accepted from each test's estimate was set — #3689. */
const SET_BY_TEST = {
  ramp: 'ramp-test',
  'twenty-minute': 'twenty-minute-test',
} as const satisfies Record<ThresholdTestKind, ThresholdPowerSource>;

/** Where a way on goes. */
function hrefOf(way: WayOn): string {
  return way.to.kind === 'devices'
    ? hrefFor(routeById('devices'))
    : hrefForRidingBuiltIn(TEMPLATES[way.to.test], EMPTY_TAILOR_DRAFT, way.to.from);
}

/**
 * A way on's press, when it carries a starting point: the app's own (#3746),
 * as *Start again lower* on the Ride screen is, because it is the number the
 * test was just ridden from or `lowerStartingPoint` of it. A press for a new
 * tab is left to the browser, whose page reads it as a link's.
 */
function pressOf(
  test: ThresholdTestKind,
  from: Watts | undefined,
): ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined {
  if (from === undefined) return undefined;
  return (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    rideFromAppStartingPoint(TEMPLATES[test], EMPTY_TAILOR_DRAFT, from);
  };
}

type Answer = 'accepted' | 'kept' | 'failed';

export function ThresholdOffer({
  offer,
  current,
  analysis,
  onAccepted,
  onAnswered,
  onNotNow,
  primary = true,
}: ThresholdOfferProps): JSX.Element {
  const headingId = useId();
  const [answer, setAnswer] = useState<Answer | undefined>(undefined);
  // A ref, not state: two presses inside one render both see the same state.
  const busy = useRef(false);
  /*
   * The threshold the rider had when they answered: the screen reads theirs
   * again once they accept, and "it is 247 W now" beside a suggestion of
   * 247 W would describe the answer rather than the question.
   */
  const [before, setBefore] = useState<Watts | undefined>(undefined);
  const shownCurrent = answer === undefined ? current : before;

  async function accept(power: Watts): Promise<void> {
    if (analysis === undefined || busy.current) return;
    busy.current = true;
    setBefore(current);
    try {
      // Heart rate stays: the one writer reads it first (#3683 shares it).
      // #3689: stored with which test it came from, for Analysis to say.
      await setThresholdPower(analysis, power, SET_BY_TEST[offer.test]);
      setAnswer('accepted');
      onAccepted(power);
    } catch {
      setAnswer('failed');
    } finally {
      onAnswered?.();
      busy.current = false;
    }
  }

  const estimate = offer.estimate;
  if (estimate.kind === 'refused') {
    const salvage = salvageText(offer);
    return (
      <section
        className="oyl-threshold-offer"
        aria-labelledby={headingId}
        data-oyl-threshold-offer=""
        data-oyl-no-estimate=""
      >
        <h3 id={headingId}>{NO_ESTIMATE_HEADING}</h3>
        <p>{noEstimateText(offer, current)}</p>
        {salvage === undefined ? null : (
          // D3 rule 2: a sentence, never the reading — no `Reading`, no big number.
          <p data-oyl-threshold-salvage="">{salvage}</p>
        )}
        {waysOn(offer).map((way, index) => (
          <p key={way.text}>
            <ButtonLink
              // D3: the first way on is the screen's one primary; the result
              // card's *Done* steps down beside it (`RideView.tsx`).
              variant={index === 0 ? 'primary' : 'secondary'}
              href={hrefOf(way)}
              onClick={way.to.kind === 'test' ? pressOf(way.to.test, way.to.from) : undefined}
            >
              {way.text}
            </ButtonLink>
          </p>
        ))}
      </section>
    );
  }

  const power = estimate.thresholdPower;
  const range = rangeText(offer.test, estimate);
  return (
    <section
      className="oyl-threshold-offer"
      aria-labelledby={headingId}
      data-oyl-threshold-offer=""
    >
      <h3 id={headingId}>{THRESHOLD_OFFER_TEXT.heading}</h3>
      {/* The reading's text is a sentence a screen reader reads whole: "Estimate about 234 W". */}
      <p className="oyl-threshold-offer__reading" data-oyl-threshold-reading="">
        <span className="oyl-muted">{THRESHOLD_OFFER_TEXT.readingLabel}</span>{' '}
        {estimate.kind === 'at-least' ? 'at least' : 'about'}{' '}
        {/* D2: the largest number in the result, at the metric cards' size. */}
        <Reading value={String(power)} unit="W" size="metric" />
      </p>
      <p>{suggestionText(offer, shownCurrent)}</p>
      {answer !== undefined ? null : analysis === undefined ? (
        <p>{THRESHOLD_OFFER_TEXT.noStore}</p>
      ) : power > THRESHOLD_POWER_MAXIMUM ? (
        // Not offered: the store would refuse it (`setAthleteThresholds`), and
        // a *Set* that can only fail says nothing about why. *Keep* remains,
        // so the offer can still be answered and put away.
        <>
          <p data-oyl-threshold-too-high="">{THRESHOLD_OFFER_TEXT.tooHigh(power)}</p>
          <p className="oyl-threshold-offer__answers">
            <Button
              variant={primary ? 'primary' : 'secondary'}
              type="button"
              onClick={() => {
                setBefore(current);
                setAnswer('kept');
                onAnswered?.();
              }}
            >
              {THRESHOLD_OFFER_TEXT.keep(current)}
            </Button>
          </p>
        </>
      ) : (
        // The ruling of 2026-11-07 (f): the two answers the same width,
        // stacked on a phone, side by side where both fit (`theme.css`).
        <p className="oyl-threshold-offer__answers">
          <Button
            variant={primary ? 'primary' : 'secondary'}
            type="button"
            onClick={() => {
              void accept(power);
            }}
          >
            {THRESHOLD_OFFER_TEXT.accept(power)}
          </Button>{' '}
          <Button
            variant="secondary"
            type="button"
            onClick={() => {
              setBefore(current);
              setAnswer('kept');
              onAnswered?.();
            }}
          >
            {THRESHOLD_OFFER_TEXT.keep(current)}
          </Button>
        </p>
      )}
      {answer !== undefined || onNotNow === undefined ? null : (
        <p>
          <Button variant="tertiary" type="button" onClick={onNotNow}>
            {THRESHOLD_OFFER_TEXT.notNow}
            <span className="oyl-visually-hidden">: {THRESHOLD_OFFER_TEXT.heading}</span>
          </Button>
        </p>
      )}
      {/*
        The answer to the rider's own press, so it is live (#445's rule). The
        owner's ruling of 2026-11-07 (b): Keep's and Set's answers are plain
        sentences, with no "Done:" in front. Keep did nothing to be done, Set's
        sentence already says what changed, and the result card's own *Done*
        button is just above. Each sentence says its answer in words, so no
        colour or label is needed to carry it. A failure keeps its warning.
      */}
      {answer === undefined ? null : answer !== 'failed' ? (
        <p role="status" data-oyl-threshold-answer="">
          {answer === 'accepted' ? THRESHOLD_OFFER_TEXT.accepted(power) : THRESHOLD_OFFER_TEXT.kept}
        </p>
      ) : (
        <StatusMessage tone="warning" live>
          {THRESHOLD_OFFER_TEXT.failed}
        </StatusMessage>
      )}
      {/*
        D2, #3834: the facts that explain the number come after the two
        answers, so *Set* is on the owner's tablet's first screen, under the
        number it sets (`rideview.browser.spec.ts` measures it).
      */}
      <dl className="oyl-threshold-offer__facts">
        <dt>{THRESHOLD_OFFER_TEXT.workedOutTerm}</dt>
        <dd>{workedOutText(offer.test, estimate)}</dd>
        {range === undefined ? null : (
          <>
            <dt>{THRESHOLD_OFFER_TEXT.howSureTerm}</dt>
            <dd>{[range, ...estimate.caveats.map((caveat) => CAVEAT_TEXT[caveat])].join(' ')}</dd>
          </>
        )}
        <dt>{THRESHOLD_OFFER_TEXT.changesTerm}</dt>
        <dd>{changesText(power, shownCurrent)}</dd>
      </dl>
      <p className="oyl-muted">{estimate.kind === 'at-least' ? AT_LEAST_NEXT_TEXT : RETEST_TEXT}</p>
    </section>
  );
}
