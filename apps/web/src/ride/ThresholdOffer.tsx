// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useRef, useState, type JSX } from 'react';

import type { Watts } from '@onyourleft/domain';

import { setThresholdPower } from '../analysis/set-threshold-power';
import type { AnalysisPort } from '../analysis/store-port';
import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import {
  conventionText,
  suggestionText,
  type TestRideEstimate,
} from '../workouts/threshold-test-result';

/**
 * A threshold test's estimate, offered after the ride — #2307, under the
 * library epic #2295.
 *
 * ## A suggestion, and only the rider's tap changes anything
 *
 * The estimate is said as a suggestion beside the threshold the rider has now,
 * with a line saying it is a convention (`threshold-test-result.ts`), and two
 * answers: set it, or keep what they have. Nothing is written until they
 * press the first; the second, *Done* on the result card, or leaving the
 * screen, writes nothing. A test that made no estimate says why and offers
 * nothing to accept.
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
 * Both answers are secondary buttons: the result card's *Done* is the Ride
 * screen's one primary while the card is up (#668).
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
}

/** What the offer says. */
export const THRESHOLD_OFFER_TEXT = {
  heading: 'Threshold estimate',
  accept: (power: Watts): string => `Set my threshold to ${String(power)} W`,
  keep: 'Keep my threshold as it is',
  notNow: 'Not now',
  accepted: (power: Watts): string =>
    `Your threshold power is now ${String(power)} W. Workouts and zones use it from now on.`,
  kept: 'Your threshold power is as it was. Nothing was changed.',
  failed:
    'Your threshold could not be saved on this device, so it is as it was. You can set it on ' +
    'the Analysis screen.',
  noStore: 'This browser has no local store, so the estimate cannot be set from here.',
} as const;

type Answer = 'accepted' | 'kept' | 'failed';

export function ThresholdOffer({
  offer,
  current,
  analysis,
  onAccepted,
  onAnswered,
  onNotNow,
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
  // An 'at-least' result (#3679) is offered as an estimate until #3687 words it.
  const estimate = offer.estimate.kind === 'refused' ? undefined : offer.estimate.thresholdPower;

  async function accept(power: Watts): Promise<void> {
    if (analysis === undefined || busy.current) return;
    busy.current = true;
    setBefore(current);
    try {
      // Heart rate stays: the one writer reads it first (#3683 shares it).
      await setThresholdPower(analysis, power);
      setAnswer('accepted');
      onAccepted(power);
    } catch {
      setAnswer('failed');
    } finally {
      onAnswered?.();
      busy.current = false;
    }
  }

  return (
    <section aria-labelledby={headingId} data-oyl-threshold-offer="">
      <h3 id={headingId}>{THRESHOLD_OFFER_TEXT.heading}</h3>
      <p>{suggestionText(offer, shownCurrent)}</p>
      {estimate === undefined ? null : (
        <>
          <p className="oyl-muted">{conventionText(offer.test)}</p>
          {answer !== undefined ? null : analysis === undefined ? (
            <p>{THRESHOLD_OFFER_TEXT.noStore}</p>
          ) : (
            // The ruling of 2026-11-07 (f): the two answers the same width,
            // stacked on a phone, side by side where both fit (`theme.css`).
            <p className="oyl-threshold-offer__answers">
              <Button
                variant="secondary"
                type="button"
                onClick={() => {
                  void accept(estimate);
                }}
              >
                {THRESHOLD_OFFER_TEXT.accept(estimate)}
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
                {THRESHOLD_OFFER_TEXT.keep}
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
        </>
      )}
      {/*
        The answer to the rider's own press, so it is live (#445's rule). The
        owner's ruling of 2026-11-07 (b): Keep's and Set's answers are plain
        sentences, with no "Done:" in front. Keep did nothing to be done, Set's
        sentence already says what changed, and the result card's own *Done*
        button is just above. Each sentence says its answer in words, so no
        colour or label is needed to carry it. A failure keeps its warning.
      */}
      {answer === undefined || estimate === undefined ? null : answer !== 'failed' ? (
        <p role="status" data-oyl-threshold-answer="">
          {answer === 'accepted'
            ? THRESHOLD_OFFER_TEXT.accepted(estimate)
            : THRESHOLD_OFFER_TEXT.kept}
        </p>
      ) : (
        <StatusMessage tone="warning" live>
          {THRESHOLD_OFFER_TEXT.failed}
        </StatusMessage>
      )}
    </section>
  );
}
