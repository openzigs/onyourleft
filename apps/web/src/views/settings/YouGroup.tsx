// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → You — #3642: units, weight, the rider, the kit and the bicycle
 * beside their picture (#5170), the calorie estimate's inputs, and where
 * thresholds are set. The sections came here from `views/SettingsView.tsx`.
 */

import { useState, type JSX } from 'react';

import { kilograms, type Kilograms } from '@onyourleft/domain';
import {
  KIT_COLOURS,
  parseKitColour,
  RIDER_BODIES,
  riderChoiceOf,
  UNIT_SYSTEMS,
  type KitColour,
  type RiderBody,
  type UnitSystem,
} from '@onyourleft/store';

import { DEFAULT_RIDER_MASS_KILOGRAMS, massToSave, riderMassFor } from '../../athlete/mass';
import type { AthleteKitColourPort } from '../../athlete/kit-colour-port';
import type { AthleteRiderBodyPort } from '../../athlete/rider-body-port';
import { RIDER_BODY_NAMES } from '../../game/rider-body';
import { CalorieInputsPanel } from '../../athlete/CalorieInputsPanel';
import type { AthleteMassPort } from '../../athlete/store-port';
import { Button } from '../../design/Button';

import { KeptVisible } from '../../design/KeptVisible';
import { SectionHeading } from '../../design/SectionHelp';
import { StatusMessage } from '../../design/StatusMessage';
import { Stepper } from '../../design/Stepper';
import type { StorageManagerLike } from '../../support/persistent-storage';
import { useOffered } from '../../shell/offered';
import { FIND_THRESHOLD_ROUTE, hrefFor, routeById } from '../../shell/routes';
import { formatMass, massIn, massUnit, measurementText } from '../../units/format';
import { KIT_PALETTE } from '../../game/bicycle';
import { BicyclePanel } from './BicyclePanel';
import { RiderPreview } from './RiderPreview';
import { type PanelMessage } from './shared';
import type { SettingsViewProps } from '../SettingsView';

/** What each choice is called, and the units it actually means. */
const CHOICES: Readonly<Record<UnitSystem, { readonly label: string; readonly detail: string }>> = {
  metric: {
    label: 'Kilometres',
    detail: 'Distance in km, speed in km/h, climbing in m.',
  },
  imperial: {
    label: 'Miles',
    detail: 'Distance in mi, speed in mph, climbing in ft.',
  },
};

/** Said when the preference has been written and read back. */
export const UNITS_SAVED = 'Saved. Every screen now reads in these units.';

/** Said when there is nothing to write to. */
export const UNITS_NO_STORE =
  'This browser has no local store, so a choice made here would be forgotten as soon as the ' +
  'page reloaded. Everything is shown in kilometres.';

/** Said when the write failed. Names the failure rather than swallowing it. */
export function unitsSaveFailure(reason: string): string {
  return `That could not be saved, so this device is still reading in the units it was: ${reason}`;
}

/**
 * Why a write can land nowhere without throwing.
 *
 * ⚠️ `setAthleteUnits` answers `undefined` for *"there is no such athlete"* —
 * it does **not** throw, because a missing row is an ordinary state rather than
 * an error. Reachable here: `main.tsx` builds the port unconditionally while
 * `local-athlete.ts` §`renderAfterAthlete` deliberately swallows a failure from
 * `ensureLocalAthlete`, so a start-up where the row could not be created still
 * renders this screen over a store that answers. Discarding that return is
 * docs/agents/quality-gate.md §5's *"a write that reports success while the read cannot see it"*:
 * every screen would flip to miles, the panel would say `UNITS_SAVED`, and the
 * next reload would be back in kilometres with nothing having said so.
 */
export const UNITS_NO_ATHLETE =
  'there is no athlete row on this device to save it against, so nothing was written';

/** Said when the weight has been written and read back. */
export const MASS_SAVED = 'Saved. The trainer game now rides you at this weight.';

/** Said when the weight has been cleared and the default is back. */
export const MASS_CLEARED = 'Cleared. The trainer game rides you at the assumed weight again.';

/**
 * The assumed weight as a sentence names it — #1440: `assumed 71.0 kg` in
 * metric, and `assumed weight` in imperial, where the 71 kg it is would read
 * as 156.5 lb: a converted number, not a round one.
 */
export function assumedWeightText(units: UnitSystem): string {
  return units === 'imperial'
    ? 'assumed weight'
    : `assumed ${measurementText(formatMass(kilograms(DEFAULT_RIDER_MASS_KILOGRAMS), units))}`;
}

/**
 * Where the weight box's − and + start from when it is blank (#994) — #1440:
 * the assumed weight in kilograms, or to the nearest 5 lb (155 lb, not 156.5).
 */
export function assumedWeightStart(units: UnitSystem): number {
  const shown = massIn(kilograms(DEFAULT_RIDER_MASS_KILOGRAMS), units);
  return units === 'imperial' ? Math.round(shown / 5) * 5 : shown;
}

/**
 * Where the rider's weight goes — kept on the screen (#666).
 *
 * ⚠️ **It said "Nothing is sent anywhere" until #1333, which was false three
 * ways.** The stored weight is the one a private room's ticket declares
 * (`game/GameView.tsx` → `net/room-port.ts` §`instanceRoomLink`); it is
 * `rider.massKilograms` in every ride analysis' input (`@onyourleft/analysis`
 * §`rideAnalysisInput`), whichever model reads it; and it is the divisor of
 * the power per kilogram in the ride summary a sync pushes
 * (`ride-analysis/ride-summary.ts`). A fourth path is a fourth clause here.
 */
export const WEIGHT_WHERE_IT_GOES =
  'It is stored on this device with your rides. Joining a private room sends it to that room’s instance, and asking for a ride analysis sends it to the model you chose. A ride you sync with an instance carries your power per kilogram.';

/** All of it that is so where no instance is offered: the browser copy (#5059) and iOS (#5232). */
const WEIGHT_STAYS_HERE = 'It is stored on this device with your rides.';

/**
 * What the one choice is for and where it is kept — the owner's ruling of
 * 2026-11-20, "They should be a single choice", which supersedes the
 * 2026-11-18 wording that it was only a look. On the screen rather than behind
 * the ⓘ, for `CALORIE_INPUTS_LEAD`'s reason (#666): it is about a health input
 * and what leaves the device. ⚠️ Draft wording awaiting the owner's approval.
 */
export const RIDER_BODY_IS_ONE_CHOICE =
  'One choice for both: the rider you are drawn as in the trainer game, and the sex the calorie ' +
  'estimate from heart rate uses. It is kept on this device and is never sent to an instance or ' +
  'a model.';

/**
 * Who sees the rider you chose — the owner's room-privacy ruling of
 * 2026-11-20: other riders in a multiplayer room see it, like any game avatar,
 * and nothing else of the calorie inputs ever leaves the device
 * (`privacy/calorie-inputs-stay-here.test.ts`). Kept visible for
 * {@link RIDER_BODY_IS_ONE_CHOICE}'s reason. ⚠️ Draft wording awaiting the
 * owner's approval, and ahead of the rooms work: no room sends the rider yet.
 */
export const RIDER_BODY_SEEN_IN_A_ROOM = 'Other riders in a room see the rider you chose.';

/** Said when there is nothing to write a weight to. */
export const MASS_NO_STORE =
  'This browser has no local store, so a weight entered here would be forgotten as soon as the ' +
  'page reloaded.';

/** Said when the write failed. Names the failure rather than swallowing it. */
export function massSaveFailure(reason: string): string {
  return `That could not be saved, so the trainer game is still using the weight it was: ${reason}`;
}

/**
 * Why a weight write can land nowhere without throwing.
 *
 * `setAthleteMass` answers `undefined` for *"there is no such athlete"* for
 * {@link UNITS_NO_ATHLETE}'s reason, and it is reachable here for the same
 * reason. Discarding it would tell a rider the game was riding them at a weight
 * that had never been written down.
 *
 * ⚠️ **The same sentence as {@link UNITS_NO_ATHLETE}, written out rather than
 * shared.** They say the same thing today because the store's two narrow writes
 * fail the same way; they are two panels' copy, and one may be reworded without
 * the other. A shared constant would make "these read alike" a constraint
 * instead of a coincidence, which is not something either panel needs.
 */
export const MASS_NO_ATHLETE =
  'there is no athlete row on this device to save it against, so nothing was written';

/** Said when the kit colour has been written and read back — #623. */
export const KIT_SAVED = 'Saved. You ride in this colour from your next ride.';

/**
 * Said when there is nothing to write the kit colour to — #623.
 *
 * ⚠️ **The control is absent, exactly as the units' and the weight's are** —
 * the owner's ruling of 2026-09-28, which removed a "for this visit only"
 * choice. A choice that could not be kept is not offered; the rider rides in
 * the house kit and is told so.
 */
export const KIT_NO_STORE =
  'This browser has no local store, so a colour chosen here would be forgotten as soon as the ' +
  'page reloaded. You ride in the house kit.';

/**
 * Where the choice is kept, said in Your kit's help. Rendered only
 * where there is a store to keep it in: with none there is no choice to
 * explain, and {@link KIT_NO_STORE} says why.
 */
export const KIT_KEPT =
  'It is kept with your rides and goes with them when you take everything with you.';

/** Said when the write failed. Names the failure rather than swallowing it. */
export function kitSaveFailure(reason: string): string {
  return `That could not be saved, so you still ride in the colour you had: ${reason}`;
}

/**
 * Why a kit write can land nowhere without throwing — {@link UNITS_NO_ATHLETE}'s
 * reason, for #623's narrow write. Written out rather than shared, for
 * {@link MASS_NO_ATHLETE}'s reason.
 */
export const KIT_NO_ATHLETE =
  'there is no athlete row on this device to save it against, so nothing was written';

/**
 * Said when the rider choice has been written and read back — #2839, and since
 * the owner's ruling of 2026-11-20 the calorie estimate's sex too.
 */
export const RIDER_BODY_SAVED =
  'Saved. This is your rider from your next ride, and rides you save from now on use it for the ' +
  'calorie estimate.';

/**
 * Said when there is nothing to write the choice to — #2839. The control is
 * absent, for {@link KIT_NO_STORE}'s reason, and the rider is told which rider
 * they are drawn as.
 */
export const RIDER_BODY_NO_STORE =
  'This browser has no local store, so a rider chosen here would be forgotten as soon as the ' +
  'page reloaded. You are drawn as the male rider.';

/**
 * Said, instead of a selected option, to a rider who has never chosen — the
 * owner's ruling of 2026-11-20: drawn as the male rider, and *Not set* for the
 * calorie estimate, until they choose. No option is shown selected, because a
 * pre-selected Male would read as chosen while the estimate has no sex.
 */
export const RIDER_BODY_NOT_CHOSEN =
  'Not chosen yet: you are drawn as the male rider, and get no calorie estimate from heart rate.';

/** Said when the write failed — {@link kitSaveFailure}'s shape. */
export function riderBodySaveFailure(reason: string): string {
  return `That could not be saved, so your rider is the one you had: ${reason}`;
}

/**
 * What the rider weighs (#325).
 *
 * ## Why this control exists at all
 *
 * `AthleteRecord.mass` had been on the athlete row since schema 6, was read by
 * the segment matcher and by the account export — and **nothing in the program
 * ever wrote one**, so the trainer game rode every athlete at a hard-coded
 * 80 kg. Adding the read without adding this box would have left the fix
 * unreachable: a field with a consumer and no writer is the same defect seen
 * from the other end, and it is the one `check:wiring` cannot see because
 * nothing is dead.
 *
 * ## The box is in the rider's own units, and the store's is not
 *
 * A rider reading in miles types pounds, and what is stored is kilograms —
 * every time, in both systems, because `packages/domain`'s canonical unit does
 * not move for a display preference (ADR 0020). The conversion happens once, in
 * `athlete/mass.ts` §`massToSave`, and the reverse happens once, in
 * `units/format.ts` §`massIn`.
 *
 * ## Two keys, at two levels, and the defect that put them there
 *
 * A remount is the React idiom for *"this input's identity changed"*; the
 * alternative is an effect that writes state during render and is harder to be
 * sure of. Two different things can change that identity, and they are keyed
 * separately because **they invalidate different amounts of state**:
 *
 * - **The units** key this panel, at the call site. Switching to miles has to
 *   re-seed the box with pounds rather than leave a kilogram figure sitting
 *   under a `lb` label — a reading that is wrong by a factor of 2.2 and looks
 *   entirely plausible — and it also retires any confirmation about the weight
 *   in the units it was saved in.
 * - **The stored value** keys {@link WeightField} alone, so that a save
 *   normalises what the rider typed (`64` → `64.0`) and an external write is
 *   not left stale underneath them.
 *
 * ⚠️ **The message is held here, ABOVE the second key, and a review found out
 * why the hard way.** Both keys used to be on `WeightField`, so a successful
 * save — which calls `onRiderMassChange(saved.mass)` and *then* sets the
 * message — moved the key, remounted the field, and landed its own
 * confirmation on the instance it had just destroyed. Nothing was ever
 * announced. The inversion is the tell: re-saving the *same* weight left the
 * key still and the confirmation appeared, so it showed up exactly when
 * nothing had changed.
 *
 * It is not cosmetic. {@link MASS_SAVED} and {@link MASS_CLEARED} are rendered
 * in a `StatusMessage live`, which is the only announcement a screen-reader
 * user gets that the write landed at all.
 *
 * ⚠️ **No view-level test could see it**, because every case in
 * `SettingsView.test.tsx` passes `onRiderMassChange={() => undefined}` — the
 * prop never moves, so the key never moves. That is docs/agents/quality-gate.md §5's *wrong
 * harness*: the double is inert in exactly the dimension the defect lives in.
 * `shell/AppShell.test.tsx` §`what the rider weighs (#325)` is where the
 * regression is held, because the shell is the one place that supplies a real
 * setter.
 */
function WeightPanel({
  port,
  units,
  riderMass,
  onRiderMassChange,
}: {
  readonly port?: AthleteMassPort | undefined;
  readonly units: UnitSystem;
  readonly riderMass?: Kilograms | undefined;
  readonly onRiderMassChange: (mass: Kilograms | undefined) => void;
  /**
   * `navigator.storage`, for the panel that says whether this browser may throw
   * a rider's history away (#409).
   *
   * `undefined` is a legitimate state and not only a test's: a browser with no
   * Storage API says nothing, which is what `PersistenceNotice` renders. Passed
   * in for the reason every other port here is — the accessibility suite
   * renders this route on a machine that is none of the three browsers this has
   * to be right for.
   */
  readonly storage?: StorageManagerLike | undefined;
}): JSX.Element {
  const offered = useOffered();
  const current = riderMassFor(riderMass);
  // ⚠️ Here rather than in `WeightField`, which is remounted by a save. See the
  // note above: this is the state the field's own key used to discard.
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  return (
    <section className="oyl-panel" aria-labelledby="oyl-weight-heading">
      {/* #1013: the weight rides use is the section's one line; why an assumed
        one is wrong and the bicycle are its help, behind its ⓘ since #1031 —
        which stands ABOVE that line, so neither of its sentences says "that"
        or "it" of a weight it has not yet named. How to clear it is the
        field's own hint (#1023). */}
      <SectionHeading
        level={3}
        id="oyl-weight-heading"
        help={
          <>
            {current.assumed ? (
              <p className="oyl-muted">
                An assumed weight is a stand-in and not a measurement, and it is wrong for almost
                everybody.
              </p>
            ) : null}
            <p className="oyl-muted">
              A bicycle is added to your weight — the game rides a rider and a bike, not a rider.
            </p>
            <p className="oyl-muted">
              The trainer game works out how fast you are going from how hard you are pedalling, and
              what you weigh is most of the answer on a climb.
            </p>
            {/*
              ⚠️ #365's fifth criterion, and the half a weight box cannot carry
              on its own: weight is most of the answer on a climb and almost
              none of it on the flat, where what decides a rider's speed is how
              much air they are pushing. That is chosen per ride on the game
              screen — `game/rider.ts` §`RIDING_POSITIONS` — and a rider told
              only about their weight would go looking for the flat-road
              setting here and not find one.
            */}
            <p className="oyl-muted">
              On the flat it is mostly air rather than weight. How you are riding — sitting up, on
              the hoods, in the drops — is chosen for each ride on the{' '}
              <a href={hrefFor(routeById('game'))}>trainer game screen</a>.
            </p>
          </>
        }
      >
        Your weight
      </SectionHeading>
      <KeptVisible>
        <p className="oyl-muted">{offered.instance ? WEIGHT_WHERE_IT_GOES : WEIGHT_STAYS_HERE}</p>
      </KeptVisible>

      {port === undefined ? (
        <StatusMessage tone="warning" label="No local store">
          {MASS_NO_STORE}
        </StatusMessage>
      ) : (
        // ⚠️ Remounted when the stored value changes, so the box shows what
        // landed rather than what was typed. The units are the panel's key, one
        // level up, because they invalidate the message too. See the note above.
        <WeightField
          key={String(riderMass ?? '')}
          port={port}
          units={units}
          {...(riderMass === undefined ? {} : { riderMass })}
          onRiderMassChange={onRiderMassChange}
          {...(message === undefined ? {} : { message })}
          onMessage={setMessage}
        />
      )}

      <p className="oyl-muted">
        {current.assumed
          ? `You have not entered one, so rides use an ${assumedWeightText(units)}.`
          : `Rides use ${measurementText(formatMass(current.mass, units))}.`}
      </p>
    </section>
  );
}

/**
 * The main colour of the rider's kit in the trainer game — #623's second half.
 *
 * ⚠️ **A radio group of a fixed, named palette, never a colour picker**: the
 * owner's ruling, and `game/bicycle.ts` §`KIT_PALETTE` says why — a free
 * colour could make the rider look like the pacer or the ghost. Five options,
 * so not a segmented control (#668 stops at three): a column of #667's radio
 * ROWS, each a 44 px label wrapping its native radio. Each option is its NAME;
 * the swatch beside it is decoration, hidden from assistive technology, so no
 * option is told by colour alone (SC 1.4.1).
 *
 * The current choice is always selected — the house kit for a rider who never
 * chose, which is what they ride in (ADR 0020 D-3: a default the rider can
 * see).
 */
function KitPanel({
  port,
  kitColour,
  onKitColourChange,
}: {
  readonly port?: AthleteKitColourPort | undefined;
  readonly kitColour?: KitColour | undefined;
  readonly onKitColourChange?: ((kitColour: KitColour | undefined) => void) | undefined;
}): JSX.Element {
  // What is shown as chosen: a palette key, the house kit for anything else —
  // the same answer `bicycle.ts` §`riderKitFor` draws.
  const current = parseKitColour(kitColour);
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  async function choose(chosen: KitColour): Promise<void> {
    if (port === undefined || chosen === current) {
      return;
    }
    try {
      // ⚠️ The return is read, not discarded — see {@link KIT_NO_ATHLETE}.
      const saved = await port.store.setAthleteKitColour(port.athleteId, chosen);
      if (saved === undefined) {
        setMessage({ tone: 'danger', text: kitSaveFailure(KIT_NO_ATHLETE) });
        return;
      }
      // What landed, not what was asked for: the store writes a palette key.
      onKitColourChange?.(saved.kitColour);
      setMessage({ tone: 'success', text: KIT_SAVED });
    } catch (error: unknown) {
      setMessage({
        tone: 'danger',
        text: kitSaveFailure(error instanceof Error ? error.message : String(error)),
      });
    }
  }

  return (
    <section className="oyl-panel" aria-labelledby="oyl-kit-heading">
      {/*
        #1031: the help is offered only where the choice is: with no store
        there is no kit control, and an ⓘ explaining it would explain a choice
        not on offer.
      */}
      {port === undefined ? (
        <h3 id="oyl-kit-heading">Your kit</h3>
      ) : (
        <SectionHeading
          level={3}
          id="oyl-kit-heading"
          help={
            <>
              <p className="oyl-muted">
                The pacer rides in orange and your own best in grey-blue, so there is no red, orange
                or blue here: a rider in either could be taken for one of them at a glance.
              </p>
              <p className="oyl-muted">{KIT_KEPT}</p>
            </>
          }
        >
          Your kit
        </SectionHeading>
      )}
      {/*
        ⚠️ **Absent rather than disabled where there is nothing to write to** —
        the units' and the weight's rule, and the owner's ruling of 2026-09-28.
        There is no "for this visit" choice: the explanation takes its place,
        and so does the ⓘ, which explains a choice not on offer.
      */}
      {port === undefined ? (
        <StatusMessage tone="warning" label="No local store">
          {KIT_NO_STORE}
        </StatusMessage>
      ) : (
        <KitChoice current={current} choose={choose} />
      )}

      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * The rider's one Female / Male choice — #2839. The owner's ruling of
 * 2026-11-18 put a Rider choice beside the kit colour; the ruling of
 * 2026-11-20, "They should be a single choice", made it the calorie
 * estimate's sex as well, so Settings asks once. It saves on change, through
 * {@link AthleteRiderBodyPort}, whose one write sets `riderBody` and
 * `calorieSex` together.
 *
 * ⚠️ **What it shows is `riderChoiceOf` of the row** (`calorieSex` when it is
 * set, else `riderBody`), handed down by the shell as `riderBody`, so a row
 * whose two fields disagree shows what the game draws and the estimate uses.
 * A rider who never chose sees no option selected and
 * {@link RIDER_BODY_NOT_CHOSEN}.
 *
 * Two options, so #668's segmented control: native radios in a `fieldset`
 * whose `legend` is the question.
 */
function RiderBodyPanel({
  port,
  riderBody,
  onRiderBodyChange,
}: {
  readonly port?: AthleteRiderBodyPort | undefined;
  readonly riderBody?: RiderBody | undefined;
  readonly onRiderBodyChange?: ((riderBody: RiderBody | undefined) => void) | undefined;
}): JSX.Element {
  const offered = useOffered();
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  async function choose(chosen: RiderBody): Promise<void> {
    if (port === undefined || chosen === riderBody) {
      return;
    }
    try {
      // ⚠️ The return is read, not discarded — see {@link KIT_NO_ATHLETE}.
      const saved = await port.store.setAthleteRider(port.athleteId, chosen);
      if (saved === undefined) {
        setMessage({ tone: 'danger', text: riderBodySaveFailure(KIT_NO_ATHLETE) });
        return;
      }
      // What landed, not what was asked for, read by the one rule.
      onRiderBodyChange?.(riderChoiceOf(saved));
      setMessage({ tone: 'success', text: RIDER_BODY_SAVED });
    } catch (error: unknown) {
      setMessage({
        tone: 'danger',
        text: riderBodySaveFailure(error instanceof Error ? error.message : String(error)),
      });
    }
  }

  return (
    <section className="oyl-panel" aria-labelledby="oyl-rider-body-heading">
      <h3 id="oyl-rider-body-heading">Your rider</h3>
      {/* Absent rather than disabled where there is nothing to write to — the kit's rule. */}
      {port === undefined ? (
        <StatusMessage tone="warning" label="No local store">
          {RIDER_BODY_NO_STORE}
        </StatusMessage>
      ) : (
        <>
          <KeptVisible>
            <p className="oyl-muted">{RIDER_BODY_IS_ONE_CHOICE}</p>
            {/* #5059, #5232: where no instance is offered there is no room. */}
            {offered.instance ? <p className="oyl-muted">{RIDER_BODY_SEEN_IN_A_ROOM}</p> : null}
          </KeptVisible>
          <fieldset className="oyl-segmented">
            <legend>Are you a female or a male rider?</legend>
            <div className="oyl-segmented__options">
              {RIDER_BODIES.map((option) => (
                <label key={option} htmlFor={`oyl-rider-body-${option}`}>
                  <input
                    type="radio"
                    id={`oyl-rider-body-${option}`}
                    name="oyl-rider-body"
                    value={option}
                    checked={riderBody === option}
                    onChange={() => {
                      void choose(option);
                    }}
                  />{' '}
                  {RIDER_BODY_NAMES[option]}
                </label>
              ))}
            </div>
          </fieldset>
          {riderBody === undefined ? <p className="oyl-muted">{RIDER_BODY_NOT_CHOSEN}</p> : null}
        </>
      )}

      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/** The five named options — #623. Only ever rendered with a store to write to. */
function KitChoice({
  current,
  choose,
}: {
  readonly current: KitColour;
  readonly choose: (chosen: KitColour) => Promise<void>;
}): JSX.Element {
  return (
    <fieldset className="oyl-kit oyl-chips">
      <legend>What colour is your kit in the trainer game?</legend>
      <div className="oyl-kit__options oyl-chips__options">
        {KIT_COLOURS.map((option) => (
          <label key={option} htmlFor={`oyl-kit-${option}`}>
            <input
              type="radio"
              id={`oyl-kit-${option}`}
              name="oyl-kit"
              value={option}
              checked={current === option}
              onChange={() => {
                void choose(option);
              }}
            />
            <span
              className="oyl-kit__swatch"
              aria-hidden="true"
              style={{
                backgroundColor: `#${KIT_PALETTE[option].kit.jersey.toString(16).padStart(6, '0')}`,
              }}
            />
            {KIT_PALETTE[option].name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The box, the button and what they are told.
 *
 * ⚠️ **`message` is a prop and not state.** A successful save moves
 * `riderMass`, which is this component's key, so anything held here is
 * discarded before it can be rendered — see {@link WeightPanel}.
 *
 * @see WeightPanel
 */
/** The weight box's hint, which the box is described by — #1023. */
const WEIGHT_HINT_ID = 'oyl-rider-mass-hint';

function WeightField({
  port,
  units,
  riderMass,
  onRiderMassChange,
  message,
  onMessage,
}: {
  readonly port: AthleteMassPort;
  readonly units: UnitSystem;
  readonly riderMass?: Kilograms | undefined;
  readonly onRiderMassChange: (mass: Kilograms | undefined) => void;
  readonly message?: PanelMessage | undefined;
  readonly onMessage: (message: PanelMessage | undefined) => void;
}): JSX.Element {
  // ⚠️ Seeded to one decimal place, which makes a re-save in imperial a
  // slightly lossy round trip: 69.853 kg shows as `154.0` lb and saves back as
  // 69.85322 kg. Raised in review and left as it is. The error is bounded by
  // half a tenth of a pound — 0.05 × 0.45359237 = **22.7 g at worst**, and
  // 0.2 g in that example — on a rider-plus-bicycle of about eighty kilograms,
  // which is three orders of magnitude below what a bathroom scale reports and
  // far below anything `packages/physics` could express as a speed. Keeping the
  // original kilograms for an unedited box would need a second piece of state
  // whose only job is to be invisible.
  const [typed, setTyped] = useState(
    riderMass === undefined ? '' : massIn(riderMass, units).toFixed(1),
  );
  async function save(): Promise<void> {
    const decision = massToSave(typed, units);
    if (decision.kind === 'refused') {
      onMessage({ tone: 'danger', text: decision.reason });
      return;
    }
    try {
      // ⚠️ The return is read, not discarded. `undefined` means the store found
      // no such athlete and wrote nothing — see {@link MASS_NO_ATHLETE}.
      const saved = await port.store.setAthleteMass(port.athleteId, decision.mass);
      if (saved === undefined) {
        onMessage({ tone: 'danger', text: massSaveFailure(MASS_NO_ATHLETE) });
        return;
      }
      // ⚠️ `saved.mass` rather than `decision.mass`: what the rest of the
      // client is told is what came back off the row, so a store that stored
      // something else cannot be papered over by the value we sent it.
      //
      // ⚠️ **This is what remounts the component the line below it is setting
      // a message on**, which is why that message is the panel's state rather
      // than this one's. See {@link WeightPanel}.
      onRiderMassChange(saved.mass);
      onMessage({
        tone: 'success',
        text: decision.mass === undefined ? MASS_CLEARED : MASS_SAVED,
      });
    } catch (error: unknown) {
      onMessage({
        tone: 'danger',
        text: massSaveFailure(error instanceof Error ? error.message : String(error)),
      });
    }
  }

  return (
    <div className="oyl-trainer__form">
      <p>
        <label htmlFor="oyl-rider-mass">Your weight ({massUnit(units)})</label>{' '}
        {/*
          #994: − and + beside the box, which still takes typing. A box left
          blank starts from the assumed weight, in the rider's own units and
          rounded to 5 lb in imperial (#1440), so the first press is not a step
          from nothing.
          Nothing is saved until *Save weight*, exactly as with typing.
        */}
        <Stepper name="weight" step={0.5} min={0} start={assumedWeightStart(units)}>
          <input
            className="oyl-input"
            id="oyl-rider-mass"
            inputMode="decimal"
            value={typed}
            placeholder="not set"
            aria-describedby={WEIGHT_HINT_ID}
            onChange={(event) => {
              setTyped(event.target.value);
              onMessage(undefined);
            }}
          />
        </Stepper>
      </p>
      {/* #1023: an instruction for this field is under it and is its
        description (WCAG 2.2 SC 3.3.2), not in a disclosure away from it. */}
      <p id={WEIGHT_HINT_ID} className="oyl-muted oyl-field-hint">
        Leave it blank to go back to the {assumedWeightText(units)}.
      </p>
      <Button
        onClick={() => {
          void save();
        }}
      >
        Save weight
      </Button>

      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </div>
  );
}

/** What the You group is handed: every port and value its sections read. */
export type YouGroupProps = Pick<
  SettingsViewProps,
  | 'port'
  | 'units'
  | 'onUnitsChange'
  | 'mass'
  | 'riderMass'
  | 'onRiderMassChange'
  | 'kit'
  | 'kitColour'
  | 'onKitColourChange'
  | 'bicycle'
  | 'bicyclePaint'
  | 'onBicyclePaintChange'
  | 'rider'
  | 'riderBody'
  | 'onRiderBodyChange'
  | 'calorieInputs'
  | 'rideInProgress'
>;

/** Settings → You: Units, Your weight, Your rider, Your kit, Your bicycle, the calorie estimate's inputs, Your thresholds. */
export function YouGroup({
  port,
  units,
  onUnitsChange,
  mass,
  riderMass,
  onRiderMassChange,
  kit,
  kitColour,
  onKitColourChange,
  bicycle,
  bicyclePaint,
  onBicyclePaintChange,
  rider,
  riderBody,
  onRiderBodyChange,
  calorieInputs,
  rideInProgress,
}: YouGroupProps): JSX.Element {
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  async function choose(chosen: UnitSystem): Promise<void> {
    if (port === undefined || chosen === units) {
      return;
    }
    try {
      // ⚠️ The return is read, not discarded. `undefined` means the store found
      // no such athlete and wrote nothing — see {@link UNITS_NO_ATHLETE}.
      const saved = await port.store.setAthleteUnits(port.athleteId, chosen);
      if (saved === undefined) {
        setMessage({ tone: 'danger', text: unitsSaveFailure(UNITS_NO_ATHLETE) });
        return;
      }
      onUnitsChange(chosen);
      setMessage({ tone: 'success', text: UNITS_SAVED });
    } catch (error: unknown) {
      setMessage({
        tone: 'danger',
        text: unitsSaveFailure(error instanceof Error ? error.message : String(error)),
      });
    }
  }

  return (
    <>
      <section className="oyl-panel" aria-labelledby="oyl-units-heading">
        {/* #1013: what the chosen units mean is the fieldset's description, and
            in the section's help rather than a second line under the heading —
            behind its ⓘ since #1031, where a "More about units" used to close
            the section. */}
        <SectionHeading
          level={3}
          id="oyl-units-heading"
          help={
            <>
              <p id="oyl-units-detail" className="oyl-muted">
                {CHOICES[units].detail}
              </p>
              <p className="oyl-muted">
                A rider who wants miles for distance and metres for climbing cannot have that — the
                whole app follows one setting, and splitting it later is something we can add
                without taking anything away.
              </p>
              <p className="oyl-muted">
                This changes how numbers are <strong>shown</strong> and nothing else. Every ride
                stays recorded exactly as it was, and a FIT, GPX or TCX file you export is
                unaffected — those formats have their own unit rules and another program reads them.
              </p>
            </>
          }
        >
          Units
        </SectionHeading>
        <p className="oyl-muted">One choice covers distance, speed, climbing and weight.</p>

        {/*
        A radio group rather than a select, because there are two options and
        both should be readable without opening anything: #238 asks for the
        current unit to be visible rather than implied, and a collapsed select
        shows one option and hides the other. `fieldset`/`legend` is the
        grouping HTML already has, so no ARIA is needed to associate the label
        with the group — the same argument `HudPanel.tsx` makes for `dl`.
      */}
        {/*
        ⚠️ **Absent rather than disabled where there is nothing to write to.**
        `design/Button.tsx` states the rule and #48's first criterion is behind
        it: a disabled control leaves the tab order, so a keyboard user never
        reaches it and never hears why. The explanation takes its place.
      */}
        {port === undefined ? (
          <StatusMessage tone="warning" label="No local store">
            {UNITS_NO_STORE}
          </StatusMessage>
        ) : (
          // #668: a segmented control — the choice changes how numbers are
          // SHOWN, not what happens, and there are two options. Still native
          // radios in a fieldset, so the arrow keys and the grouping are the
          // platform's. The option's detail moved out of its label, where two
          // sentences made each segment several lines tall on a phone, into
          // the description below, which says what the CHOSEN one means.
          <fieldset className="oyl-segmented" aria-describedby="oyl-units-detail">
            <legend>Which units do you ride in?</legend>
            <div className="oyl-segmented__options">
              {UNIT_SYSTEMS.map((option) => (
                <label key={option} htmlFor={`oyl-units-${option}`}>
                  <input
                    type="radio"
                    id={`oyl-units-${option}`}
                    name="oyl-units"
                    value={option}
                    checked={units === option}
                    onChange={() => {
                      void choose(option);
                    }}
                  />{' '}
                  {CHOICES[option].label}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {message === undefined ? null : (
          <StatusMessage tone={message.tone} live>
            {message.text}
          </StatusMessage>
        )}
      </section>

      {/*
        ⚠️ A **sibling section**, not a second fieldset inside the units one.
        `a11y/audit.ts` checks heading order, and a rider looking for "where do
        I put my weight" is looking for a heading rather than for a control
        inside a panel about kilometres and miles. The two do interact — the box
        below is in whichever unit the panel above selects — and that is a
        reason to put them on one screen rather than in one panel.
      */}
      {/*
        ⚠️ **Keyed on the units, and on nothing else.** The panel is what a
        units switch invalidates: the box below it has to be re-seeded in the
        new unit, and a confirmation about the old one has stopped describing
        what is on screen. It is deliberately **not** keyed on `riderMass` —
        that value moves on every successful save, and a remount there threw
        the confirmation away. See {@link WeightPanel}.
      */}
      <WeightPanel
        key={units}
        {...(mass === undefined ? {} : { port: mass })}
        units={units}
        {...(riderMass === undefined ? {} : { riderMass })}
        onRiderMassChange={onRiderMassChange}
      />

      {/* #5170: the rider as these choices dress them, in view while they are made. */}
      <RiderPreview
        body={riderBody}
        kit={kitColour}
        paint={bicyclePaint}
        rideInProgress={rideInProgress}
      >
        {/*
          #2839, and the owner's ruling of 2026-11-20: the rider's one Female /
          Male choice, which is both the rider drawn and the calorie estimate's
          sex. Above the calorie panel, which says it uses this choice.
        */}
        <RiderBodyPanel
          {...(rider === undefined ? {} : { port: rider })}
          {...(riderBody === undefined ? {} : { riderBody })}
          {...(onRiderBodyChange === undefined ? {} : { onRiderBodyChange })}
        />

        {/* #623. Beside the weight: both are about the rider, and both are kept on the athlete. */}
        <KitPanel
          {...(kit === undefined ? {} : { port: kit })}
          {...(kitColour === undefined ? {} : { kitColour })}
          {...(onKitColourChange === undefined ? {} : { onKitColourChange })}
        />

        {/* #5046. Beside the kit: the bicycle under it. */}
        <BicyclePanel
          port={bicycle}
          bicyclePaint={bicyclePaint}
          onBicyclePaintChange={onBicyclePaintChange}
        />
      </RiderPreview>

      {/*
        #2432: the heart-rate calorie estimate needs the weight and the rider
        too, and says so. After them all since #5170, so that the three choices
        the picture shows stand together.
      */}
      <CalorieInputsPanel port={calorieInputs} riderMass={riderMass} riderSex={riderBody} />

      {/* #3645: riders look for their thresholds here; they are set on Analysis. */}
      <ThresholdsPointer />
    </>
  );
}

/** #3645: the You group's last section's words. ⚠️ Draft wording for the owner. */
export const THRESHOLDS_ARE_ON_ANALYSIS =
  'Threshold power and threshold heart rate are set on the Analysis screen.';
export const THRESHOLDS_LINK_TEXT = 'Set your thresholds on Analysis';

/**
 * Where threshold power and threshold heart rate are set — #3645. Riders look
 * for them in *You*, and they are set on Analysis (`AnalysisView.tsx` §"Your
 * thresholds"), whose kept-visible sentence stays there: moving them would
 * move sentences to another route. So this is one sentence and a link, and
 * reads nothing: no port, no store. Since #3688 a second link follows, to
 * Find your threshold, for a rider with no number to set.
 */
function ThresholdsPointer(): JSX.Element {
  return (
    <section
      className="oyl-panel oyl-thresholds-pointer"
      aria-labelledby="oyl-thresholds-pointer-heading"
    >
      <h3 id="oyl-thresholds-pointer-heading">Your thresholds</h3>
      <p className="oyl-muted">{THRESHOLDS_ARE_ON_ANALYSIS}</p>
      <p>
        <a href={hrefFor(routeById('analysis'))}>{THRESHOLDS_LINK_TEXT}</a>
      </p>
      {/* #3688: to the screen that finds one, named by that screen's title.
        ⚠️ A link with no sentence of its own: #1013's one line per section is
        the sentence above (`a11y/section-lines.a11y.test.tsx`). */}
      <p>
        <a href={hrefFor(FIND_THRESHOLD_ROUTE)}>{FIND_THRESHOLD_ROUTE.title}</a>
      </p>
    </section>
  );
}
