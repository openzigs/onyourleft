// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useId, useMemo, useRef, useState, type JSX, type MouseEvent } from 'react';

import {
  THRESHOLD_POWER_MAXIMUM,
  unixSeconds,
  usableThresholdPower,
  type Kilograms,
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
  answersFromQuery,
  chooseAnswers,
  goWithin,
  hrefForAnswers,
  questionsOf,
  ridingChosenHere,
  stepFor,
  type Answers,
} from '../workouts/find-threshold/answers';
import { aboutMinutes } from '../workouts/find-threshold/before-you-start';
import { recommend, selfPacedRideable, type Context } from '../workouts/find-threshold/recommend';
import {
  CHOOSE_OTHER,
  HISTORY_HEADING,
  INTRO,
  KNOW_HEADING,
  KNOW_LINK,
  NEXT_BEFORE_YOU_START,
  otherTitle,
  PACED_CHOICES,
  PACED_QUESTION,
  QUESTIONS_HEADING,
  RIDING_CHOICES,
  RIDING_QUESTION,
  setFromHistoryText,
  SUGGESTION_HEADING,
  testTitle,
  TIME_CHOICES,
  TIME_QUESTION,
  yoursIsSetText,
} from '../workouts/find-threshold/text';
import {
  BeforeYouStart,
  THRESHOLD_TEMPLATES,
  type BeforeYouStartProps,
} from './find-threshold/BeforeYouStart';

/**
 * Find your threshold — #3683, under the epic #3675: three questions, the
 * test this app suggests and why, the other test for a rider who prefers it,
 * a starting point from the rider's own rides when there is one, and the way
 * to the Analysis screen for a rider who knows their number. Then — #3684 —
 * the *Before you start* step for the chosen test
 * (`find-threshold/BeforeYouStart.tsx`), whose primary goes to the Ride
 * screen.
 *
 * ## It rides nothing and writes nothing by itself
 *
 * The answers are the address (`workouts/find-threshold/answers.ts`), so a
 * radio pressed is a navigation: Back undoes it, a reload keeps it, and
 * nothing is held between screens. The suggestion's primary is a link to the
 * *Before you start* step (`step=ready&test=…`), and that step's primary is a
 * link to the Ride screen, where the rider presses *Ride*. The one write is
 * *Set N W as my threshold* on the "From your rides" card, made only by that
 * press and through `analysis/set-threshold-power.ts`, the writer the Ride
 * screen's test offer uses too.
 *
 * ## The step is drawn only for a test that can be ridden as written
 *
 * `step=ready` with a test is the step only when the three questions are
 * answered (the starting point needs the `riding` answer) and the test is one
 * this screen offers: the 20-minute test is not, until #3686 lets the trainer
 * hold no target in its effort, and the step's sentence about the trainer
 * would be false. Anything else draws the questions.
 *
 * ## The `riding` answer's mark goes with the rider
 *
 * ⚠️ Trainer safety (#3771's review): the step sends a starting point worked
 * out from the `riding` answer as the app's own only when the rider pressed
 * that answer here (`ridingChosenHere`). A plain press of *Next* or *Choose
 * this test instead* goes through `goWithin`, which carries that mark to the
 * step's entry; a press for a new tab is the browser's, and its entry has no
 * mark, so the step sends the link's number (`before-you-start.ts`).
 *
 * ## Not yet: *Ride a test from it*
 *
 * #3683's "From your rides" card was to gain a link to the step with that
 * number. The step already starts a rider with no threshold from their rides
 * (`startingPoint`'s first source), so the link is left out; see #3684's PR.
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
   * Whether the 20-minute test can be ridden self-paced. When absent, read
   * from {@link trainer} (#3686); a test hands in the answer directly.
   */
  readonly context?: Context | undefined;
  /**
   * The ride controller's trainer, whose simulation support decides whether
   * the 20-minute test is offered — #3686, `selfPacedRideable`. Absent where
   * this platform has no ride controller: then {@link NOT_YET}.
   */
  readonly trainer?: Parameters<typeof selfPacedRideable>[0] | undefined;
  /** The tests' templates, for the step's times; the real ones when absent. A test hands in a double. */
  readonly templates?: BeforeYouStartProps['templates'];
}

/**
 * Whether the 20-minute test can be ridden with no target during its effort,
 * where there is no trainer to ask: a platform with no ride controller
 * cannot ride it at all. With one, the paired trainer's answer (#3686).
 */
const NOT_YET: Context = { selfPacedRideable: false };

/**
 * The press of a link to the *Before you start* step: a plain press goes
 * through `goWithin`, which carries the `riding` answer's mark to the step's
 * entry (#3771's review). A press for a new tab or window is left to the
 * browser, and that page's entry carries no mark.
 */
function toStep(answers: Answers, test: ThresholdTestKind) {
  return (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    goWithin(stepFor(answers, test), {}, globalThis.history.state);
  };
}

type HistoryAnswer = 'accepted' | 'failed';

export function FindThresholdView({
  analysis,
  query,
  now,
  context: given,
  trainer,
  templates,
}: FindThresholdViewProps): JSX.Element {
  const context: Context =
    given ?? (trainer === undefined ? NOT_YET : { selfPacedRideable: selfPacedRideable(trainer) });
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
  // The length each heading says, from the same templates and by the same
  // rule as the step's Time (owner's ruling on #3797, 2026-12-06).
  const minutesOf = (test: ThresholdTestKind): number =>
    aboutMinutes(test, (templates ?? THRESHOLD_TEMPLATES)[test]);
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
  // Whether the six weeks of rides were read, or could not be.
  const [ridesRead, setRidesRead] = useState(false);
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
          // One above the maximum is not the rider's threshold: a test sent
          // with none starts from a starting point instead.
          setThreshold(usableThresholdPower(athlete?.thresholdPower));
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
        if (live) {
          setHistory(loaded);
          setRidesRead(true);
        }
      })
      .catch(() => {
        // Rides that cannot be read offer no starting point; the rest stands.
        if (live) setRidesRead(true);
      });
    return () => {
      live = false;
    };
  }, [analysis, now]);

  async function setFromHistory(power: Watts): Promise<void> {
    if (analysis === undefined || busy.current) return;
    busy.current = true;
    try {
      // #3689: dated by this screen's own clock where one is injected, the
      // one its six weeks of rides are read against.
      const clocked =
        now === undefined ? analysis : { ...analysis, now: () => unixSeconds(Math.floor(now())) };
      await setThresholdPower(clocked, power, 'from-rides');
      setThreshold(power);
      setAnswer('accepted');
    } catch {
      setAnswer('failed');
    } finally {
      busy.current = false;
    }
  }

  const choose = (change: Answers): void => {
    chooseAnswers({ ...questionsOf(answers), ...change }, change, globalThis.history.state);
  };

  // An estimate above the threshold maximum is not offered: the store would
  // refuse it, and a *Set* that can only fail says nothing about why.
  const offered =
    history?.kind === 'starting-point' && history.thresholdPower <= THRESHOLD_POWER_MAXIMUM
      ? history
      : undefined;
  // #3684: the step, for a test this screen offers once all three are answered.
  const chosen =
    answers.step === 'ready' && suggestion !== undefined && answers.riding !== undefined
      ? answers.test === suggestion.test ||
        (answers.test === suggestion.other.test && suggestion.other.offered)
        ? answers.test
        : undefined
      : undefined;

  if (chosen !== undefined && answers.riding !== undefined) {
    return (
      <div className="oyl-find-threshold" data-oyl-rides-read={ridesRead ? '' : undefined}>
        <BeforeYouStart
          // A new test is a new step: what was typed for the other is not carried.
          key={chosen}
          test={chosen}
          answers={{ ...answers, riding: answers.riding }}
          threshold={threshold}
          mass={mass}
          fromHistory={offered?.thresholdPower}
          // The number waits on the record and the rides, so it does not
          // change under a rider about to press.
          read={analysis === undefined || (athleteRead && ridesRead)}
          readFailed={athleteFailed}
          ridingIsTheRiders={ridingIsTheRiders}
          templates={templates}
        />
      </div>
    );
  }

  return (
    // `data-oyl-rides-read` once the six weeks of rides were read, whatever they held:
    // a test waits on it before saying the "From your rides" card is absent.
    <div className="oyl-find-threshold" data-oyl-rides-read={ridesRead ? '' : undefined}>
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
          <h3>{testTitle(suggestion.test, minutesOf(suggestion.test))}</h3>
          <ul>
            {suggestion.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <p>
            <ButtonLink
              href={hrefForAnswers(stepFor(answers, suggestion.test))}
              onClick={toStep(answers, suggestion.test)}
            >
              {NEXT_BEFORE_YOU_START}
            </ButtonLink>
          </p>
          <h3>{otherTitle(suggestion.other.test, minutesOf(suggestion.other.test))}</h3>
          <p>{suggestion.other.note}</p>
          {suggestion.other.offered ? (
            <p>
              <ButtonLink
                variant="secondary"
                href={hrefForAnswers(stepFor(answers, suggestion.other.test))}
                onClick={toStep(answers, suggestion.other.test)}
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
