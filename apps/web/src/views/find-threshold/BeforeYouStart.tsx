// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useState, type JSX, type MouseEvent } from 'react';

import {
  RAMP_TEST,
  STARTING_POINT_STEP,
  STARTING_POINT_TYPED_MAXIMUM,
  STARTING_POINT_TYPED_MINIMUM,
  TWENTY_MINUTE_TEST,
  type Kilograms,
  type RidingLately,
  type ThresholdTest,
  type ThresholdTestKind,
  type Watts,
} from '@onyourleft/domain';

import { AdvancedOptions } from '../../design/AdvancedOptions';
import { Button, ButtonLink } from '../../design/Button';
import { Stepper } from '../../design/Stepper';
import type { PreferenceStorage } from '../../game/hud/announce-preference';
import { protocolSentence } from '../../workout/test-protocol-text';
import { hrefForRidingBuiltIn, rideFromAppStartingPoint } from '../../workouts/built-in-ride';
import {
  goWithin,
  hrefForAnswers,
  questionsOf,
  typedHere,
  type Answers,
} from '../../workouts/find-threshold/answers';
import { riddenAgainst, timeText } from '../../workouts/find-threshold/before-you-start';
import {
  BACK_TO_QUESTIONS,
  beforeYouStartHeading,
  CALIBRATION,
  CALIBRATION_HEADING,
  CAUTION,
  CAUTION_HEADING,
  CHANGE_STARTING_POINT,
  FEELS,
  FEELS_TERM,
  GO_TO_RIDE,
  LOWER_IS_SAFER,
  ON_THE_RIDE_SCREEN,
  READY_HEADING,
  READY_LIST,
  STARTING_POINT_HEADING,
  STARTING_POINT_LABEL,
  startingPointText,
  STOP_LINE,
  TIME_TERM,
  TRAINER,
  TRAINER_TERM,
} from '../../workouts/find-threshold/text';
import { EMPTY_TAILOR_DRAFT } from '../../workouts/tailor';

/** The templates the tests are ridden as. A test hands in a double to change one. */
export const THRESHOLD_TEMPLATES: Readonly<Record<ThresholdTestKind, ThresholdTest['template']>> = {
  ramp: RAMP_TEST.template,
  'twenty-minute': TWENTY_MINUTE_TEST.template,
};

/** The least, most and step a typed starting point is offered at (`startingPoint`'s own bounds). */
const FIELD = {
  min: STARTING_POINT_TYPED_MINIMUM,
  max: STARTING_POINT_TYPED_MAXIMUM,
  step: STARTING_POINT_STEP,
} as const;

export interface BeforeYouStartProps {
  /** The chosen test. */
  readonly test: ThresholdTestKind;
  /** The step's address: the three answers, the test, and what was typed. */
  readonly answers: Answers & { readonly riding: RidingLately };
  readonly threshold: Watts | undefined;
  readonly mass: Kilograms | undefined;
  /** #3680's estimate from the rider's rides, when there is one. */
  readonly fromHistory: Watts | undefined;
  /** Whether the rider's record has been read (or could not be, or there is no store). */
  readonly read: boolean;
  readonly readFailed: boolean;
  /** Whether the `riding` answer was pressed on this screen (#3771's review). */
  readonly ridingIsTheRiders: boolean;
  /** The templates; {@link THRESHOLD_TEMPLATES} when absent. */
  readonly templates?: Readonly<Record<ThresholdTestKind, ThresholdTest['template']>> | undefined;
  /** The device's storage, for the Advanced row; a test hands in a fake. */
  readonly storage?: PreferenceStorage | undefined;
}

/**
 * *Before you start* — #3684, under the epic #3675: the chosen test in the
 * rider's own watts, how long it takes and how it feels, a readiness list,
 * what the trainer will do, where calibration stands, the starting point for
 * a rider with no threshold, and the owner's caution and stop line, both
 * before the one primary.
 *
 * ## It rides nothing and writes nothing
 *
 * The primary is a link to the Ride screen's address for the test, where the
 * rider pairs a trainer if they need to and presses *Ride*. This step does not
 * read the pairing state: the Ride screen owns that. A starting point the
 * rider types is written to this screen's address (`from=165`, replacing the
 * entry, so Back leaves the step), so a reload keeps it; nothing is stored.
 *
 * ## A refused starting point
 *
 * One that `startingPoint` refuses shows its reason beside the field, tied to
 * it by `aria-describedby`, and the primary is no link until it is fixed: a
 * button that is `aria-disabled`, in the tab order, described by the reason.
 * The reason is an `alert`, so it is announced once when it appears.
 *
 * ## The starting point's press
 *
 * As the questions' primary was before this step (#3746, #3771's review): a
 * plain press on a starting point that is the app's own goes through
 * `rideFromAppStartingPoint`, so the Ride screen does not hold it to a link's
 * ceiling; any other starting point is sent as a link's, and the Ride screen
 * judges it. A press for a new tab or window is left to the browser.
 */
export function BeforeYouStart({
  test,
  answers,
  threshold,
  mass,
  fromHistory,
  read,
  readFailed,
  ridingIsTheRiders,
  templates = THRESHOLD_TEMPLATES,
  storage,
}: BeforeYouStartProps): JSX.Element {
  const template = templates[test];
  const [draft, setDraft] = useState(answers.from ?? '');
  const typed = draft.trim() === '' ? undefined : draft.trim();
  const numbers = riddenAgainst({
    riding: answers.riding,
    typed,
    threshold,
    mass,
    fromHistory,
    read,
    readFailed,
    ridingIsTheRiders,
    typedIsTheRiders: typedHere(typed, globalThis.history.state),
  });
  const ids = {
    heading: useId(),
    field: useId(),
    hint: useId(),
    problem: useId(),
  };
  const rideHref = hrefForRidingBuiltIn(template, EMPTY_TAILOR_DRAFT, numbers.rideFrom);

  const type = (value: string): void => {
    setDraft(value);
    const next = value.trim() === '' ? undefined : value.trim();
    // A value that came in a link is not the rider's: an edit of it stays unmarked, so a nudge
    // cannot launder a link's number into the app's own. Only a field that was empty, or whose
    // value was typed here, takes the mark.
    const mine = answers.from === undefined || typedHere(answers.from, globalThis.history.state);
    // An emptied field drops `from` from the address: `answersQuery` writes no undefined value.
    goWithin(
      { ...answers, from: next },
      next === undefined || !mine ? {} : { from: next },
      globalThis.history.state,
      'replace',
    );
  };

  const press = (event: MouseEvent<HTMLAnchorElement>): void => {
    const from = numbers.rideFrom;
    if (!numbers.appOwn || from === undefined) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    rideFromAppStartingPoint(template, EMPTY_TAILOR_DRAFT, from);
  };

  const back = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    // A press here keeps the `riding` answer's mark: the answers are still the rider's.
    event.preventDefault();
    goWithin(questionsOf(answers), {}, globalThis.history.state);
  };

  return (
    <section aria-labelledby={ids.heading} data-oyl-before-you-start="">
      <h2 id={ids.heading}>{beforeYouStartHeading(test)}</h2>
      <p data-oyl-protocol="">{protocolSentence(test, 'before', numbers.against)}</p>
      <dl>
        <dt>{TIME_TERM}</dt>
        <dd data-oyl-time="">{timeText(test, template)}</dd>
        <dt>{FEELS_TERM}</dt>
        <dd>{FEELS[test]}</dd>
        <dt>{TRAINER_TERM}</dt>
        <dd>{TRAINER[test]}</dd>
      </dl>

      <h3>{READY_HEADING}</h3>
      <ul>
        {READY_LIST.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>

      <h3>{CALIBRATION_HEADING}</h3>
      <p>{CALIBRATION}</p>

      {numbers.showsStartingPoint ? (
        <div data-oyl-your-starting-point="">
          <h3>{STARTING_POINT_HEADING}</h3>
          {numbers.startingPoint === undefined ? null : (
            <p data-oyl-starting-point-here="">
              {startingPointText(numbers.startingPoint.watts, numbers.startingPoint.from, test)}
            </p>
          )}
          <AdvancedOptions
            id="find-threshold-starting-point"
            contains={CHANGE_STARTING_POINT}
            changed={typed === undefined ? 0 : 1}
            forceOpen={numbers.refused !== undefined}
            storage={storage}
          >
            <p>
              <label htmlFor={ids.field}>{STARTING_POINT_LABEL}</label>
            </p>
            <p>
              <Stepper name="starting point" step={FIELD.step} min={FIELD.min} max={FIELD.max}>
                <input
                  id={ids.field}
                  className="oyl-input"
                  type="number"
                  inputMode="numeric"
                  min={FIELD.min}
                  max={FIELD.max}
                  step={FIELD.step}
                  value={draft}
                  aria-invalid={numbers.refused === undefined ? undefined : true}
                  aria-describedby={
                    numbers.refused === undefined ? ids.hint : `${ids.hint} ${ids.problem}`
                  }
                  onChange={(event) => {
                    type(event.target.value);
                  }}
                />
              </Stepper>
            </p>
            <p id={ids.hint}>{LOWER_IS_SAFER}</p>
            {numbers.refused === undefined ? null : (
              <p id={ids.problem} role="alert" data-oyl-starting-point-refused="">
                {numbers.refused}
              </p>
            )}
          </AdvancedOptions>
        </div>
      ) : null}

      <h3>{CAUTION_HEADING}</h3>
      <p data-oyl-caution="">{CAUTION}</p>
      <p data-oyl-stop-line="">{STOP_LINE}</p>

      <p>
        {numbers.refused === undefined ? (
          <ButtonLink href={rideHref} onClick={press}>
            {GO_TO_RIDE}
          </ButtonLink>
        ) : (
          <Button
            unavailable
            describedBy={ids.problem}
            onClick={() => {
              // Refused: the reason beside the field says what to change.
            }}
          >
            {GO_TO_RIDE}
          </Button>
        )}
      </p>
      <p className="oyl-muted">{ON_THE_RIDE_SCREEN}</p>
      <p>
        <ButtonLink variant="secondary" href={hrefForAnswers(questionsOf(answers))} onClick={back}>
          {BACK_TO_QUESTIONS}
        </ButtonLink>
      </p>
    </section>
  );
}
