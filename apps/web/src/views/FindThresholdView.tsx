// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useId, useMemo, useRef, useState, type JSX, type MouseEvent } from 'react';

import {
  RAMP_TEST,
  startingPoint,
  TWENTY_MINUTE_TEST,
  unixSeconds,
  type Kilograms,
  type RidingLately,
  type ThresholdTestKind,
  type Watts,
} from '@onyourleft/domain';

import {
  historyThresholdText,
  loadHistoryThreshold,
  type LoadedHistoryThreshold,
} from '../analysis/history-threshold';
import { setThresholdPower } from '../analysis/set-threshold-power';
import type { AnalysisPort } from '../analysis/store-port';
import { Button, ButtonLink } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import { THRESHOLD_OFFER_TEXT } from '../ride/ThresholdOffer';
import { hrefFor, routeById } from '../shell/routes';
import {
  hrefForRidingBuiltIn,
  rideFromAppStartingPoint,
  STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD,
} from '../workouts/built-in-ride';
import {
  answersFromQuery,
  chooseAnswers,
  ridingChosenHere,
  type Answers,
} from '../workouts/find-threshold/answers';
import { recommend, type Context } from '../workouts/find-threshold/recommend';
import {
  CHOOSE_OTHER,
  GO_TO_RIDE,
  HISTORY_HEADING,
  INTRO,
  KNOW_HEADING,
  KNOW_LINK,
  ON_THE_RIDE_SCREEN,
  otherTitle,
  PACED_CHOICES,
  PACED_QUESTION,
  QUESTIONS_HEADING,
  RIDING_CHOICES,
  RIDING_QUESTION,
  setFromHistoryText,
  SUGGESTION_HEADING,
  TEST_TITLES,
  TIME_CHOICES,
  TIME_QUESTION,
  yoursIsSetText,
} from '../workouts/find-threshold/text';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';

/**
 * Find your threshold — #3683, under the epic #3675: three questions, the
 * test this app suggests and why, the other test for a rider who prefers it,
 * a starting point from the rider's own rides when there is one, and the way
 * to the Analysis screen for a rider who knows their number.
 *
 * ## It rides nothing and writes nothing by itself
 *
 * The answers are the address (`workouts/find-threshold/answers.ts`), so a
 * radio pressed is a navigation: Back undoes it, a reload keeps it, and
 * nothing is held between screens. The suggestion's primary is a link to the
 * Ride screen, where the rider presses *Ride*. The one write is *Set N W as
 * my threshold* on the "From your rides" card, made only by that press and
 * through `analysis/set-threshold-power.ts`, the writer the Ride screen's
 * test offer uses too.
 *
 * ## Until #3684
 *
 * The *Before you start* step is #3684's. Until it exists the primary goes
 * straight to the Ride screen's address for the test
 * (`hrefForRidingBuiltIn`) and says so, and the card's *Ride a test from it*,
 * which links to that step, is not drawn.
 *
 * ## A rider with no threshold is sent with a starting point
 *
 * The Ride screen refuses every workout to a rider with no threshold but a
 * threshold test whose address carries a starting point (#3682). So for that
 * rider the links to the Ride screen carry one ({@link startFrom}), or the
 * primary would lead to the refusal, which links back here. A rider with a
 * threshold is sent without one, and rides the test from their own. #3746:
 * the starting point is this screen's own, so a press marks it as the app's
 * ({@link rideFromHere}) and the Ride screen does not hold it to a link's
 * ceiling.
 *
 * ⚠️ Trainer safety (#3771's review): only when every input to it is the
 * app's. The `riding` answer scales it (up to 3.0 W/kg), and the answers are
 * the address, so a link can carry one the rider never gave. The mark goes
 * only on a number worked out from an answer the rider pressed here
 * (`ridingChosenHere`) and from a record that was read. Otherwise the number
 * is sent as a link's ({@link startFromForLink}): no mark, and never above
 * the 200 W a link may carry with no threshold set.
 *
 * ## The suggestion is not announced
 *
 * It appears under the questions once all three are answered, as ordinary
 * content: not a live region, and focus stays on the radio pressed, so a
 * screen-reader rider is not interrupted mid-answer and reads on to it.
 */
export interface FindThresholdViewProps {
  /** The rider's threshold and rides; `undefined` where this browser has no store. */
  readonly analysis: AnalysisPort | undefined;
  /** The hash's query: the answers. */
  readonly query: string | undefined;
  /** Seconds since the epoch, for the six weeks of rides. `Date.now()` when absent. */
  readonly now?: (() => number) | undefined;
  /**
   * Whether the 20-minute test can be ridden self-paced. {@link NOT_YET}
   * when absent, which is every caller until #3686; a test hands in the
   * answer #3686 will give, to draw the screen as it will be then.
   */
  readonly context?: Context | undefined;
}

/**
 * Whether the 20-minute test can be ridden with no target during its effort.
 * `false` until #3686 makes it so, and then the paired trainer's answer.
 */
const NOT_YET: Context = { selfPacedRideable: false };

const TEMPLATES: Readonly<Record<ThresholdTestKind, typeof RAMP_TEST.template>> = {
  ramp: RAMP_TEST.template,
  'twenty-minute': TWENTY_MINUTE_TEST.template,
};

/** The Ride screen's address for a test, from `from` when the rider has no threshold (#3682). */
function rideHref(test: ThresholdTestKind, from: Watts | undefined): string {
  return hrefForRidingBuiltIn(TEMPLATES[test], EMPTY_TAILOR_DRAFT, from);
}

/**
 * The link's press, when it carries a starting point — #3746: the starting
 * point is this screen's own, so the press goes through
 * `rideFromAppStartingPoint`, which marks the history entry as the app's and
 * keeps the link ceiling (110 % of a threshold, 200 W with none) out of its
 * way, as the owner's ruling of 2026-12-04 says. A press that opens a new tab
 * or window is left to the browser: that page reads the address as a link's,
 * and refuses a starting point over the ceiling with a sentence.
 */
function rideFromHere(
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

/**
 * The starting point the links carry for a rider with no threshold: the
 * domain's own (`startingPoint`, from their rides, their recorded mass, or
 * their answer), which errs low.
 *
 * #3746: not held to the Ride screen's link ceiling. The press marks it as the
 * app's ({@link rideFromHere}), and until #3746 one from rides or mass above
 * 200 W was dropped here for the answer's alone, because the Ride screen
 * refused it as a link's.
 */
function startFrom(
  riding: RidingLately,
  mass: Kilograms | undefined,
  fromHistory: Watts | undefined,
): Watts | undefined {
  const point = startingPoint({ ridingLately: riding, mass, fromHistory });
  return point.kind === 'starting-point' ? point.watts : undefined;
}

/**
 * The starting point for a link the Ride screen holds to its ceiling: the
 * order {@link startFrom} uses, with each source over
 * {@link STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD} **ignored, not
 * clamped**, as `startingPoint` itself treats a history estimate above its own
 * ceiling. The order falls through to the answer alone, whose picks are all at
 * or under it, so the link is never one the Ride screen refuses and never a
 * number the rider's own data did not give. What every link from this screen
 * carried before #3746, and what one still carries whose answer came in the
 * address or whose record could not be read (#3771's review).
 */
function startFromForLink(
  riding: RidingLately,
  mass: Kilograms | undefined,
  fromHistory: Watts | undefined,
): Watts | undefined {
  for (const input of [
    { ridingLately: riding, mass, fromHistory },
    { ridingLately: riding, mass },
    { ridingLately: riding },
  ]) {
    const point = startingPoint(input);
    if (
      point.kind === 'starting-point' &&
      point.watts <= STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD
    ) {
      return point.watts;
    }
  }
  return undefined;
}

type HistoryAnswer = 'accepted' | 'failed';

export function FindThresholdView({
  analysis,
  query,
  now,
  context = NOT_YET,
}: FindThresholdViewProps): JSX.Element {
  const answers = useMemo(() => answersFromQuery(query), [query]);
  // #3771's review: whether the rider pressed the `riding` answer here, read
  // from the history entry this screen made — never from the address, which
  // any link can hold. The entry is marked before its `hashchange` reaches
  // the router, so it is read here with the query it came with. Pressing the
  // radio a link already checked changes no address, so it marks nothing:
  // that errs safe (a link's number, at most 200 W with no threshold).
  const ridingIsTheRiders = useMemo(
    () => ridingChosenHere(answers.riding, globalThis.history.state),
    [answers],
  );
  const suggestion = recommend(answers, context);
  const [threshold, setThreshold] = useState<Watts | undefined>(undefined);
  const [mass, setMass] = useState<Kilograms | undefined>(undefined);
  // Whether the rider's own record has been read (or could not be): until it
  // has, a rider with a threshold would be sent a starting point they do not
  // need, so the links carry none.
  const [athleteRead, setAthleteRead] = useState(false);
  // #3771's review: a record that could not be read is not "no threshold", so
  // no number is marked as the app's from it.
  const [athleteFailed, setAthleteFailed] = useState(false);
  const [history, setHistory] = useState<LoadedHistoryThreshold | undefined>(undefined);
  const [answer, setAnswer] = useState<HistoryAnswer | undefined>(undefined);
  // A ref, not state: two presses inside one render both see the same state.
  const busy = useRef(false);
  const ids = {
    questions: useId(),
    suggestion: useId(),
    history: useId(),
    know: useId(),
  };

  useEffect(() => {
    if (analysis === undefined) return;
    let live = true;
    const at = unixSeconds(Math.floor(now === undefined ? Date.now() / 1000 : now()));
    void analysis.store
      .getAthlete(analysis.athleteId)
      .then((athlete) => {
        if (live) {
          setThreshold(athlete?.thresholdPower);
          setMass(athlete?.mass);
          setAthleteFailed(false);
          setAthleteRead(true);
        }
      })
      .catch(() => {
        // Unread is unset: the line saying what it is set to is left out.
        if (live) {
          setAthleteFailed(true);
          setAthleteRead(true);
        }
      });
    void loadHistoryThreshold(analysis, at)
      .then((loaded) => {
        if (live) setHistory(loaded);
      })
      .catch(() => {
        // Rides that cannot be read offer no starting point; the rest stands.
      });
    return () => {
      live = false;
    };
  }, [analysis, now]);

  async function setFromHistory(power: Watts): Promise<void> {
    if (analysis === undefined || busy.current) return;
    busy.current = true;
    try {
      await setThresholdPower(analysis, power);
      setThreshold(power);
      setAnswer('accepted');
    } catch {
      setAnswer('failed');
    } finally {
      busy.current = false;
    }
  }

  const choose = (change: Answers): void => {
    chooseAnswers({ ...answers, ...change }, change, globalThis.history.state);
  };

  const offered = history?.kind === 'starting-point' ? history : undefined;
  // #3682: no threshold — none set, or no store to hold one — and the
  // answers given: the Ride screen offers the test from this.
  // #3771's review: the app's own only when the answer is the rider's press
  // here and the record was read (or there is no store to read); else a
  // link's, which the Ride screen holds to its ceiling.
  const appOwn = ridingIsTheRiders && !athleteFailed;
  const from =
    (analysis === undefined || athleteRead) &&
    threshold === undefined &&
    answers.riding !== undefined
      ? (appOwn ? startFrom : startFromForLink)(answers.riding, mass, offered?.thresholdPower)
      : undefined;
  const pressFor = (test: ThresholdTestKind) => (appOwn ? rideFromHere(test, from) : undefined);

  return (
    // `data-oyl-rides-read` once the six weeks of rides were read, whatever they held:
    // a test waits on it before saying the "From your rides" card is absent.
    <div
      className="oyl-find-threshold"
      data-oyl-rides-read={history === undefined ? undefined : ''}
    >
      <p>{INTRO}</p>
      {threshold === undefined ? null : <p>{yoursIsSetText(threshold)}</p>}

      <section aria-labelledby={ids.questions}>
        <h2 id={ids.questions}>{QUESTIONS_HEADING}</h2>
        <Question
          name="riding"
          legend={RIDING_QUESTION}
          choices={RIDING_CHOICES}
          chosen={answers.riding}
          onChoose={(riding) => {
            choose({ riding });
          }}
        />
        <Question
          name="paced"
          legend={PACED_QUESTION}
          choices={PACED_CHOICES}
          chosen={answers.paced}
          onChoose={(paced) => {
            choose({ paced });
          }}
        />
        <Question
          name="time"
          legend={TIME_QUESTION}
          choices={TIME_CHOICES}
          chosen={answers.time}
          onChoose={(time) => {
            choose({ time });
          }}
        />
      </section>

      {suggestion === undefined ? null : (
        <section aria-labelledby={ids.suggestion} data-oyl-suggestion="">
          <h2 id={ids.suggestion}>{SUGGESTION_HEADING}</h2>
          <h3>{TEST_TITLES[suggestion.test]}</h3>
          <ul>
            {suggestion.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <p>
            <ButtonLink href={rideHref(suggestion.test, from)} onClick={pressFor(suggestion.test)}>
              {GO_TO_RIDE}
            </ButtonLink>
          </p>
          <p className="oyl-muted">{ON_THE_RIDE_SCREEN}</p>
          <h3>{otherTitle(suggestion.other.test)}</h3>
          <p>{suggestion.other.note}</p>
          {suggestion.other.offered ? (
            <p>
              <ButtonLink
                variant="secondary"
                href={rideHref(suggestion.other.test, from)}
                onClick={pressFor(suggestion.other.test)}
              >
                {CHOOSE_OTHER}
              </ButtonLink>
            </p>
          ) : null}
        </section>
      )}

      {offered === undefined ? null : (
        <section aria-labelledby={ids.history} data-oyl-history-offer="">
          <h2 id={ids.history}>{HISTORY_HEADING}</h2>
          <p>{historyThresholdText(offered)}</p>
          {answer !== undefined ? null : analysis === undefined ? null : (
            <p>
              <Button
                variant="secondary"
                type="button"
                onClick={() => {
                  void setFromHistory(offered.thresholdPower);
                }}
              >
                {setFromHistoryText(offered.thresholdPower)}
              </Button>
            </p>
          )}
          {/* The answer to the rider's own press, so it is live, as on the Ride screen's offer. */}
          {answer === undefined ? null : answer === 'accepted' ? (
            <p role="status" data-oyl-threshold-answer="">
              {THRESHOLD_OFFER_TEXT.accepted(offered.thresholdPower)}
            </p>
          ) : (
            <StatusMessage tone="warning" live>
              {THRESHOLD_OFFER_TEXT.failed}
            </StatusMessage>
          )}
        </section>
      )}

      <section aria-labelledby={ids.know}>
        <h2 id={ids.know}>{KNOW_HEADING}</h2>
        <p>
          <a href={hrefFor(routeById('analysis'))}>{KNOW_LINK}</a>
        </p>
      </section>
    </div>
  );
}

interface QuestionProps<T extends string> {
  readonly name: string;
  readonly legend: string;
  readonly choices: readonly (readonly [T, string])[];
  readonly chosen: T | undefined;
  readonly onChoose: (value: T) => void;
}

/** One question: a `fieldset` of native radios, its `legend` the question. */
function Question<T extends string>({
  name,
  legend,
  choices,
  chosen,
  onChoose,
}: QuestionProps<T>): JSX.Element {
  return (
    <fieldset data-oyl-question={name}>
      <legend>{legend}</legend>
      {choices.map(([value, label]) => (
        <p key={value}>
          <label>
            <input
              type="radio"
              name={name}
              value={value}
              checked={chosen === value}
              onChange={() => {
                onChoose(value);
              }}
            />
            {label}
          </label>
        </p>
      ))}
    </fieldset>
  );
}
