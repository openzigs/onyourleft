// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Settings panel for the two optional inputs a heart-rate calorie estimate
 * needs — the sex and the year of birth (#2432), beside the weight panel.
 *
 * ## The sex is the rider choice above, not a control here
 *
 * The owner's ruling of 2026-11-20, "They should be a single choice": Settings
 * asks Female or Male once, under *Your rider*, saved on change, and that is
 * both the rider drawn and this estimate's sex. So this panel has no sex
 * control. It says which sex the estimate uses ({@link calorieSexReading}, from
 * `riderSex`, the shell's copy of the choice, which the rider panel updates
 * after each save) and keeps the year of birth, with its own save.
 *
 * ## Why it reads the store itself
 *
 * `calorie-inputs-port.ts` says: nothing else in the client holds the year, so
 * the panel reads the row on mount and shows what came back from each save,
 * never what was typed, as `MaskedWordsPanel` does.
 *
 * ## What it says
 *
 * {@link CALORIE_INPUTS_LEAD} is what they are for, where they are kept and
 * what happens without them. It is kept on the screen rather than behind the
 * section's ⓘ (#666), because it is about what leaves the device. The line
 * under the form says whether a heart-rate ride gets a figure today, from the
 * rider choice, the stored year and the weight the rider entered: all three,
 * {@link CALORIE_INPUTS_SET}; both of these but no weight,
 * {@link CALORIE_INPUTS_NO_WEIGHT}; otherwise {@link CALORIE_INPUTS_UNSET}.
 *
 * The weight is `SettingsView`'s `riderMass` rather than this panel's read of
 * the row, because the weight panel beside it can change it after this one
 * has read, and `riderMass` is what that save updates.
 */

import { useEffect, useId, useState, type JSX } from 'react';

import type { Kilograms } from '@onyourleft/domain';
import type { RiderBody } from '@onyourleft/store';

import { Button } from '../design/Button';
import { KeptVisible } from '../design/KeptVisible';
import { SectionHeading } from '../design/SectionHelp';
import { StatusMessage } from '../design/StatusMessage';
import { birthYearToSave } from './calorie-inputs';
import type { CalorieInputsPort } from './calorie-inputs-port';

export const CALORIE_INPUTS_HEADING = 'Calorie estimate from heart rate';

/** What the two are for, where they are kept, and what happens without them. */
export const CALORIE_INPUTS_LEAD =
  'Used only to estimate calories from heart rate on a ride with no power. They are kept on this ' +
  'device, are never sent to an instance or a model, and go only into your own account export. ' +
  'Leave them unset and such a ride shows no calorie figure.';

/**
 * Which sex the estimate uses, read out under a *Sex* term: the rider's one
 * choice under *Your rider* (2026-11-20), or a pointer to it when they have
 * not chosen. A reading rather than a control, so it is a `<dd>`.
 */
export function calorieSexReading(riderSex: RiderBody | undefined): string {
  return riderSex === undefined
    ? 'Not set. Choose Female or Male under Your rider, above.'
    : `${riderSex === 'female' ? 'Female' : 'Male'}, the rider you chose under Your rider, above.`;
}

/** Said under the form when the stored row has both and a weight is entered. */
export const CALORIE_INPUTS_SET =
  'A ride with heart rate and no power gets a calorie estimate from these and your weight.';

/**
 * Said under the form when the stored row has both but no weight is entered:
 * the estimate uses the entered weight and never the assumed one (#2430's open
 * question 3), so the rider is told what is missing and where to enter it.
 */
export const CALORIE_INPUTS_NO_WEIGHT =
  'Still no calorie figure on a ride with heart rate and no power: enter a weight under Your weight, above.';

/** Said under the form when the stored row lacks either. */
export const CALORIE_INPUTS_UNSET =
  'A ride with heart rate and no power shows no calorie figure until these and your weight are all set.';

export const CALORIE_INPUTS_SAVED = 'Saved. Rides you save from now on use this year of birth.';

export const CALORIE_INPUTS_NO_STORE =
  'This browser has no local store, so anything entered here would be forgotten as soon as the ' +
  'page reloaded.';

export const CALORIE_INPUTS_NOT_READ = 'These could not be read on this device.';

export const CALORIE_INPUTS_READING = 'Reading…';

/** Written out rather than shared, for `SettingsView.tsx` §`MASS_NO_ATHLETE`'s reason. */
export const CALORIE_INPUTS_NO_ATHLETE =
  'there is no athlete row on this device to save it against, so nothing was written';

export function calorieInputsSaveFailure(reason: string): string {
  return `That could not be saved, so these are as they were: ${reason}`;
}

type Message = { readonly tone: 'success' | 'danger'; readonly text: string };

interface Stored {
  readonly birthYear: number | undefined;
}

export function CalorieInputsPanel({
  port,
  riderMass,
  riderSex,
  currentYear = new Date().getUTCFullYear(),
}: {
  readonly port?: CalorieInputsPort | undefined;
  /**
   * The rider's one Female / Male choice (`riderChoiceOf` of the row, kept by
   * the shell and updated by the rider panel's save), `undefined` when they
   * have not chosen: then the estimate has no sex.
   */
  readonly riderSex?: RiderBody | undefined;
  /** The weight the rider entered, `undefined` when they have not: never the assumed one. */
  readonly riderMass?: Kilograms | undefined;
  /**
   * The year it is now, which bounds the year of birth. In UTC, the clock
   * `calorieRiderFor` takes the ride's year from. A test hands one in.
   */
  readonly currentYear?: number;
}): JSX.Element {
  const [stored, setStored] = useState<Stored | undefined>(undefined);
  const [unreadable, setUnreadable] = useState(false);
  const [year, setYear] = useState('');
  const [message, setMessage] = useState<Message | undefined>(undefined);
  const yearId = useId();
  const yearHintId = useId();

  function show(row: Stored): void {
    setStored(row);
    setYear(row.birthYear === undefined ? '' : String(row.birthYear));
  }

  useEffect(() => {
    if (port === undefined) {
      return undefined;
    }
    let current = true;
    port.store.getAthlete(port.athleteId).then(
      (row) => {
        if (current) {
          show({ birthYear: row?.birthYear });
        }
      },
      () => {
        if (current) {
          setUnreadable(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [port]);

  async function save(): Promise<void> {
    if (port === undefined) {
      return;
    }
    const decision = birthYearToSave(year, currentYear);
    if (decision.kind === 'refused') {
      setMessage({ tone: 'danger', text: decision.reason });
      return;
    }
    try {
      const saved = await port.store.setAthleteBirthYear(port.athleteId, decision.birthYear);
      if (saved === undefined) {
        setMessage({ tone: 'danger', text: calorieInputsSaveFailure(CALORIE_INPUTS_NO_ATHLETE) });
        return;
      }
      // What landed, not what was asked for.
      show({ birthYear: saved.birthYear });
      setMessage({ tone: 'success', text: CALORIE_INPUTS_SAVED });
    } catch (error: unknown) {
      setMessage({
        tone: 'danger',
        text: calorieInputsSaveFailure(error instanceof Error ? error.message : String(error)),
      });
    }
  }

  return (
    <section className="oyl-panel oyl-calorie-inputs" aria-labelledby="oyl-calorie-inputs-heading">
      <SectionHeading
        level={3}
        id="oyl-calorie-inputs-heading"
        help={
          <p className="oyl-muted">
            The heart-rate estimate is an equation fitted for men and for women separately, and it
            uses your age and weight. A ride with power is estimated from the work you did and needs
            neither.
          </p>
        }
      >
        {CALORIE_INPUTS_HEADING}
      </SectionHeading>
      <KeptVisible>
        <p className="oyl-muted">{CALORIE_INPUTS_LEAD}</p>
      </KeptVisible>

      {port === undefined ? (
        <StatusMessage tone="warning" label="No local store">
          {CALORIE_INPUTS_NO_STORE}
        </StatusMessage>
      ) : unreadable ? (
        <StatusMessage tone="danger">{CALORIE_INPUTS_NOT_READ}</StatusMessage>
      ) : stored === undefined ? (
        <p className="oyl-muted">{CALORIE_INPUTS_READING}</p>
      ) : (
        <form
          aria-labelledby="oyl-calorie-inputs-heading"
          className="oyl-trainer__form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {/* 2026-11-20: the one choice is under Your rider; this says which it is. */}
          <dl className="oyl-calorie-inputs__sex">
            <dt>Sex</dt>
            <dd>{calorieSexReading(riderSex)}</dd>
          </dl>
          <p>
            <label htmlFor={yearId}>Year of birth</label>{' '}
            <input
              className="oyl-input"
              id={yearId}
              inputMode="numeric"
              autoComplete="bday-year"
              value={year}
              placeholder="not set"
              aria-describedby={yearHintId}
              onChange={(event) => {
                setYear(event.target.value);
                setMessage(undefined);
              }}
            />
          </p>
          <p id={yearHintId} className="oyl-muted oyl-field-hint">
            Leave it blank to unset it.
          </p>
          <Button variant="secondary" type="submit">
            Save year of birth
          </Button>
        </form>
      )}

      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}

      {stored === undefined ? null : (
        <p className="oyl-muted">
          {riderSex === undefined || stored.birthYear === undefined
            ? CALORIE_INPUTS_UNSET
            : riderMass === undefined
              ? CALORIE_INPUTS_NO_WEIGHT
              : CALORIE_INPUTS_SET}
        </p>
      )}
    </section>
  );
}
