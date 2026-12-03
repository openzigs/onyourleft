// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a rider says whether they ride in kilometres or in miles (#238), and
 * what they weigh (#325).
 *
 * ## Why this is its own screen
 *
 * It changes what **every** other screen says, so it belongs to none of them.
 * The thresholds on the analysis screen are inputs to the numbers beside them
 * and are rightly there; this is not — a rider looking for "how do I get
 * miles" would not think to look under Analysis, and a preference that is hard
 * to find is one that gets reported as a missing feature.
 *
 * It is also a route, which means the accessibility gate reaches it without
 * anyone remembering to add a case: `routes.a11y.test.tsx` iterates the table
 * in `shell/routes.ts`.
 *
 * ## Why the weight is here and not on the game screen
 *
 * #325's sixth acceptance criterion is that there *be* a way for a rider to
 * enter their mass. The physics reads it, so the game is where its effect is
 * felt — and a setting belongs where a rider would look for it rather than
 * where it is consumed, which is the same argument this file already makes
 * about units against the thresholds on the analysis screen. It is also the
 * screen that already knows which units the rider reads in, and a weight is the
 * fourth quantity ADR 0020 D-1 put inside that switch.
 *
 * ⚠️ **Two ports, not one.** `athlete/store-port.ts` says why: a display
 * preference and an input to the physics are not the same kind of thing, and a
 * screen offering one is not thereby entitled to the other.
 *
 * ⚠️ **The route being in the table is not enough, and a review caught this.**
 * With no `settings` port the shell renders {@link UNITS_NO_STORE} — a
 * paragraph with nothing interactive in it — so the gate audited a route on
 * which the radio group had never rendered, and reported it clean. What makes
 * the control audited is `routes.a11y.test.tsx` §`settingsPort`, which hands
 * the shell a port that answers. Removing it turns a control with no
 * accessible name back into a green run.
 *
 * ## The current choice is visible, never implied
 *
 * #238 is explicit that the default must not be a silent guess from the
 * locale. So the control is a radio group whose selected option *is* the
 * current setting, each option names the units it means in the words a rider
 * would use, and the panel says what the choice does and does not affect. A
 * rider who has never chosen sees `metric` selected and can see that it is
 * selected, which is the difference between a default and a guess.
 *
 * ## What it changes, and what it does not
 *
 * The write is one call on {@link UnitsPort}, and it lands on the athlete row
 * (ADR 0020 D-2). Nothing else in the database moves: the conversion happens
 * at the formatting boundary and `packages/store`'s
 * `activity-store.units.test.ts` reads a ride back either side of a change to
 * prove it. An exported FIT, GPX or TCX file is likewise unaffected, and the
 * panel says so — a rider about to send a file to a coach should not have to
 * guess.
 */

import { useEffect, useState, type JSX, type ReactNode } from 'react';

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

import { DEFAULT_RIDER_MASS_KILOGRAMS, massToSave, riderMassFor } from '../athlete/mass';
import type { AthleteKitColourPort } from '../athlete/kit-colour-port';
import type { AthleteRiderBodyPort } from '../athlete/rider-body-port';
import { RIDER_BODY_NAMES } from '../game/rider-body';
import {
  MASKED_WORDS_CAVEAT,
  MASKED_WORDS_LEAD,
  MaskedWordsPanel,
} from '../athlete/MaskedWordsPanel';
import type { MaskedWordsPort } from '../athlete/masked-words-port';
import type { CalorieInputsPort } from '../athlete/calorie-inputs-port';
import { CALORIE_INPUTS_LEAD, CalorieInputsPanel } from '../athlete/CalorieInputsPanel';
import { GOALS_KEY, MAXIMUM_GOALS_CHARACTERS } from '@onyourleft/store';
import { RIDER_TEXT_KEPT_VISIBLE } from '../rider-text/disclosure';
import { DocumentsPanel } from '../rider-text/DocumentsPanel';
import { WorkoutGoalsPanel } from '../workout-goals/WorkoutGoalsPanel';
import type { WorkoutGoalsPort } from '../workout-goals/workout-goals-port';
import { WORKOUT_GOALS_CARD_TITLE, WORKOUT_GOALS_KEPT_VISIBLE } from '../workout-goals/wording';
import { RiderTextBox } from '../rider-text/RiderTextBox';
import type { RiderTextPort } from '../rider-text/rider-text-port';
import { GOALS_WORDS } from '../rider-text/words';
import type { AthleteMassPort } from '../athlete/store-port';
import type { InstancePort, InstanceState } from '../instance/instance-port';
import { Button } from '../design/Button';
import { VisuallyHidden } from '../design/VisuallyHidden';
// The parts' own files, not the kit's index: the index names every part, and
// a part these cards do not draw is not this screen's to pull into a bundle.
import { Hills } from '../design/illustration/Hills';
import { RoadRibbon } from '../design/illustration/RoadRibbon';
import { Sky } from '../design/illustration/Sky';
import { KeptVisible } from '../design/KeptVisible';
import { SectionHeading } from '../design/SectionHelp';
import {
  THEME_CHOICES,
  chooseTheme,
  currentThemeChoice,
  deviceThemeStorage,
  type ThemeChoice,
  type ThemeStorage,
} from '../design/theme-selection';
import { StatusMessage } from '../design/StatusMessage';
import { Stepper } from '../design/Stepper';
import { CLEARING_STILL_REMOVES, PersistenceNotice } from '../support/PersistenceNotice';
import type { StorageManagerLike } from '../support/persistent-storage';
import { useOffered } from '../shell/offered';
import { hrefFor, routeById } from '../shell/routes';
import { distanceUnit, formatMass, massIn, massUnit, measurementText } from '../units/format';
import {
  DISTANCE_EVERY_CHOICES,
  climbLeadChoices,
  climbLeadIn,
  climbLeadText,
  INTERVAL_LEAD_CHOICES,
  POWER_EVERY_CHOICES,
  deviceStorage,
  readAnnouncementPreference,
  writeAnnouncementPreference,
  type AnnouncementPreference,
  type Every,
  type PreferenceStorage,
} from '../game/hud/announce-preference';
import {
  HUD_ARRANGEMENTS,
  HUD_DELIVERY_VIEWS,
  HUD_PANELS,
  HUD_POWER_VIEWS,
  HUD_ROUTE_VIEWS,
  HUD_TEXT_SIZES,
  climbCalloutChosen,
  deliveryEverything,
  panelShown,
  powerView,
  readHudLayout,
  totalsStripChosen,
  writeHudLayout,
  type HudArrangement,
  type HudDeliveryView,
  type HudLayoutPreference,
  type HudPanelId,
  type HudPowerView,
  type HudRouteView,
  type HudTextSize,
} from '../game/hud/hud-layout-preference';
import {
  readRideChrome,
  writeRideChrome,
  type RideChromePreference,
} from '../game/hud/ride-chrome-preference';
import {
  readCuePreference,
  steppedVolume,
  writeCuePreference,
  type CuePreference,
} from '../game/cue-preference';
import { readMusicAndMaster, writeAudioBus, type BusSetting } from '../game/audio-mix';
import type { CueOutput } from '../game/audio-port';
import { sharedCueOutput } from '../game/web-audio';
import {
  menuVolumeFromSlider,
  readMenuSoundPreference,
  writeMenuSoundPreference,
  type MenuSoundPreference,
} from '../shell/menu-sound-preference';
import type { UnitsPort } from '../units/store-port';
import { readRealisticWorldChoice, writeRealisticWorldChoice } from '../game/world-preference';
import { REALISTIC_DOWNLOAD_SIZE_TEXT } from '../game/realistic-assets';
import { readRealisticReport, realisticReportText } from '../game/realistic-report';
import { readHolidayDecorations, writeHolidayDecorations } from '../game/holiday-preference';
import { readDraftReadingChoice, writeDraftReadingChoice } from '../game/draft-preference';
import { readSoloDraftChoice, writeSoloDraftChoice } from '../game/solo-draft-preference';
import {
  OBSTACLE_SETTINGS,
  readDeliveryAssist,
  writeDeliveryAssist,
  type DeliveryAssist,
} from '../game/delivery/assist-preference';
import {
  LAP_RACE_ASSIST_PARTS,
  readLapRaceAssist,
  writeLapRaceAssist,
  type LapRaceAssist,
} from '../game/lap-race/assist-preference';
import { presentationFor } from '../ride/MetricGrid';
import type { RideMetricId } from '../ride/metrics';
import {
  chosenReadings,
  moveReading,
  readRideReadings,
  showReading,
  writeRideReadings,
  type RideReadingsChoice,
} from '../ride/reading-choice';
import { KIT_PALETTE } from '../game/bicycle';
import { PUBLISHED_BASEMAP_URL, type BasemapConfig } from '../map/basemap';
import type { TerrainConfig } from '../terrain/config';
import { readMapTilesChoice, writeMapTilesChoice } from '../map/tiles-preference';

/**
 * What a panel is currently telling the rider, or `undefined` for nothing.
 *
 * Named because it crosses a component boundary — see {@link WeightPanel} for
 * why the weight panel's message is held a level above the field that sets it.
 */
type PanelMessage = { readonly tone: 'success' | 'warning' | 'danger'; readonly text: string };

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

/** Where the announcement choice is kept — on the screen, beside the switch (#699's review, N9). */
export const ANNOUNCEMENTS_STAY_HERE = 'Off unless you turn it on, and kept on this device only.';

/**
 * What the Delivery choices touch (#1813): a privacy sentence, so it stays on
 * the screen under the controls, not behind the section's ⓘ (`SectionHelp`).
 */
export const DELIVERY_ASSIST_STAYS_HERE =
  'They change nothing on any other ride and nothing your trainer is sent. They are kept on this device only.';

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

/**
 * The sentences on this screen that are never tucked behind a section's ⓘ
 * disclosure — #666. They are about what leaves the device and to whom, and
 * what a rider can lose: the map-tile host (#534's review, #558), where a
 * weight is kept and sent, and that clearing site data takes the rides with it.
 * `a11y/kept-visible.a11y.test.tsx` fails this route if any of them has a
 * closed `<details>` above it. Fragments where the sentence names a host.
 */
export const SETTINGS_KEPT_VISIBLE: readonly string[] = [
  WEIGHT_WHERE_IT_GOES,
  // #2432: where the sex and year of birth are kept, and that they are never sent.
  CALORIE_INPUTS_LEAD,
  // #2839, the owner's ruling of 2026-11-20: the one rider choice is the
  // calorie estimate's sex, so where it is kept is said on the screen.
  RIDER_BODY_IS_ONE_CHOICE,
  RIDER_BODY_SEEN_IN_A_ROOM,
  ANNOUNCEMENTS_STAY_HERE,
  DELIVERY_ASSIST_STAYS_HERE,
  'opening a ride that has GPS asks',
  'sends the map area and your device’s IP address to',
  'It sends no ride data.',
  // #1539: the corridor read, from the same host, and never near a zone.
  'With the realistic world chosen, choosing or saving a route also asks',
  'never for the map near your privacy zones',
  'keeps a record of each map request',
  'We don’t use it or share it.',
  'the app asks',
  CLEARING_STILL_REMOVES,
  MASKED_WORDS_LEAD,
  // #1040: what masking cannot promise, and that your own computer is sent
  // the text in full.
  MASKED_WORDS_CAVEAT,
  // #836, ADR 0040 D-11: what the goals and documents are kept as, where they
  // go, and that a model reads them.
  ...RIDER_TEXT_KEPT_VISIBLE,
  // #1237: where the typed workout goals are kept, and where a sync sends them.
  ...WORKOUT_GOALS_KEPT_VISIBLE,
];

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

export interface SettingsViewProps {
  /** `undefined` where this browser has no local store — see {@link UNITS_NO_STORE}. */
  readonly port?: UnitsPort | undefined;
  /** The current choice, from the athlete row `main.tsx` read at start-up. */
  readonly units: UnitSystem;
  /**
   * Told when the write succeeded, so the rest of the client re-renders.
   *
   * ⚠️ **Called only after the store has answered with a written row**, never
   * optimistically and never on the store's `undefined`. A screen that
   * switched to miles and then failed to persist would show a rider miles
   * until they reloaded and kilometres afterwards, with nothing saying which
   * is real — the same class of defect as a write that reports success while
   * the read cannot see it, moved up into the UI. "Answered" is not enough:
   * `undefined` *is* an answer, and it means nothing was written.
   */
  readonly onUnitsChange: (units: UnitSystem) => void;
  /** `undefined` where this browser has no local store — see {@link MASS_NO_STORE}. */
  readonly mass?: AthleteMassPort | undefined;
  /**
   * What the rider currently weighs, or `undefined` where they have never said.
   *
   * ⚠️ **Not defaulted on the way in.** The one place a default is substituted
   * is `athlete/mass.ts` §`riderMassFor`, and this screen has to be able to tell
   * "assumed" from "entered" in order to say which it is showing — a prop that
   * arrived pre-defaulted could not.
   */
  readonly riderMass?: Kilograms | undefined;
  /**
   * Told when the weight write succeeded, so the rest of the client follows.
   *
   * ⚠️ **Called only after the store has answered with a written row**, never
   * optimistically and never on the store's `undefined`, for
   * {@link SettingsViewProps.onUnitsChange}'s reason — and here the
   * disagreement would be a rider being ridden up a hill at a weight the disk
   * does not hold.
   */
  readonly onRiderMassChange: (mass: Kilograms | undefined) => void;
  /** The kit colour's write (#623). `undefined` where this browser has no local store — see {@link KIT_NO_STORE}. */
  readonly kit?: AthleteKitColourPort | undefined;
  /**
   * The rider's kit colour, or `undefined` where they have never chosen —
   * shown as the house kit, which is what they ride in.
   */
  readonly kitColour?: KitColour | undefined;
  /**
   * Told when the rider's choice should be ridden in: only after the store
   * has answered with a written row. Never on the store's `undefined`, for
   * {@link SettingsViewProps.onUnitsChange}'s reason.
   */
  readonly onKitColourChange?: ((kitColour: KitColour | undefined) => void) | undefined;
  /** Which rider is drawn: its write (#2839). `undefined` where this browser has no local store — see {@link RIDER_BODY_NO_STORE}. */
  readonly rider?: AthleteRiderBodyPort | undefined;
  /** The rider's choice, or `undefined` where they have never chosen — shown as the default, which is what they are drawn as. */
  readonly riderBody?: RiderBody | undefined;
  /** Told when the choice should be drawn: only after the store has answered with a written row, for {@link onKitColourChange}'s reason. */
  readonly onRiderBodyChange?: ((riderBody: RiderBody | undefined) => void) | undefined;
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
  /**
   * Where the announcement preference is kept (#397) — this DEVICE's
   * `localStorage` unless a test hands in a double. Not a port on the athlete
   * row: #395 decided the device.
   */
  readonly announcements?: PreferenceStorage | undefined;
  /**
   * The basemap this build draws, so the map-tiles panel can name the host a
   * tile request goes to rather than a host somebody typed beside it —
   * `undefined` for a build configured with none, which contacts no tile host
   * whatever the switch says.
   */
  readonly basemap?: BasemapConfig | undefined;
  /**
   * The terrain archive this build reads a drawn route's heights from (#2013),
   * so the map-tiles panel can say that the switch governs that read too, and
   * name its host. `undefined` for a build that reads none.
   */
  readonly terrain?: TerrainConfig | undefined;
  /**
   * Where the palette choice is kept (#672) — this DEVICE's `localStorage`
   * unless a test hands in a double, for the reason the announcements are:
   * the choice has to be read before the first paint, which the athlete row
   * cannot be. `design/theme-selection.ts` argues it.
   */
  readonly themeStorage?: ThemeStorage | undefined;
  /**
   * The rider's list of words masked before anything is sent to a hosted
   * model (#839). `undefined` where this browser has no local store — the
   * panel then says so and offers no list.
   */
  readonly maskedWords?: MaskedWordsPort | undefined;
  /**
   * The rider's sex and year of birth, for a heart-rate calorie estimate
   * (#2432). `undefined` where this browser has no local store — the panel
   * then says so and offers no control.
   */
  readonly calorieInputs?: CalorieInputsPort | undefined;
  /**
   * The rider's goals and documents for the ride analysis (#836).
   * `undefined` where this browser has no local store — each panel then says
   * so and offers no control.
   */
  readonly riderText?: RiderTextPort | undefined;
  /**
   * The rider's typed workout goals (#1237), which bound a heart-rate hold.
   * `undefined` where this browser has no local store — the panel then says
   * so and offers no control.
   */
  readonly workoutGoals?: WorkoutGoalsPort | undefined;
  /**
   * The output whose buses follow a volume or a switch moved here — #2056, so
   * a sound already playing follows at once. The app's shared one when absent
   * (`game/web-audio.ts` §`sharedCueOutput`), which makes no audio context
   * until a press asks for sound; a test hands in one over a fake context.
   */
  readonly soundOutput?: CueOutput | undefined;
  /**
   * The Connect screen's port (#777), read here only to say whether this
   * device is connected (#2756) — never to connect, and never with a form.
   * `undefined` where this browser cannot connect, and the card then says
   * what it says with nothing connected.
   */
  readonly instance?: InstancePort | undefined;
}

export function SettingsView({
  port,
  units,
  onUnitsChange,
  mass,
  riderMass,
  onRiderMassChange,
  kit,
  kitColour,
  onKitColourChange,
  rider,
  riderBody,
  onRiderBodyChange,
  storage,
  announcements,
  basemap,
  terrain,
  themeStorage,
  maskedWords,
  calorieInputs,
  riderText,
  workoutGoals,
  soundOutput,
  instance,
}: SettingsViewProps): JSX.Element {
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  // #1780: where an instance is not offered (the iOS app), neither is AI
  // analysis, which runs only on one (ADR 0046 D-1). The words, goals and
  // documents cards hold what only the analysis reads, and the Instance line
  // links to the screen that is hidden, so none of the four is drawn.
  const offered = useOffered();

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
    // #1014: the cards flow into columns where `main` is wide enough
    // (`theme.css` §"A screen of sections"), in this order — broad ones,
    // because each segmented choice stays on one row.
    <div className="oyl-sections oyl-sections--broad">
      <SettingsCard
        id="oyl-settings-you"
        title={SETTINGS_CARD_TITLES.you}
        picture={
          <>
            <Sky />
            <RoadRibbon />
          </>
        }
      >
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
                  A rider who wants miles for distance and metres for climbing cannot have that —
                  the whole app follows one setting, and splitting it later is something we can add
                  without taking anything away.
                </p>
                <p className="oyl-muted">
                  This changes how numbers are <strong>shown</strong> and nothing else. Every ride
                  stays recorded exactly as it was, and a FIT, GPX or TCX file you export is
                  unaffected — those formats have their own unit rules and another program reads
                  them.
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

        {/* #2432. Beside the weight: the heart-rate calorie estimate needs all three. */}
        <CalorieInputsPanel port={calorieInputs} riderMass={riderMass} riderSex={riderBody} />

        {/* #623. Beside the weight: both are about the rider, and both are kept on the athlete. */}
        <KitPanel
          {...(kit === undefined ? {} : { port: kit })}
          {...(kitColour === undefined ? {} : { kitColour })}
          {...(onKitColourChange === undefined ? {} : { onKitColourChange })}
        />

        {/*
          #1813: how the rider plays Delivery, beside the kit they ride it in.
          Here rather than in *The ride* because there it made that card 2.25×
          *Your words* beside it on the CI runner (2.19× locally, compact),
          over #1026's balance rule (`sections.browser.spec.ts`
          §`ROW_BALANCE_LIMIT`); here it evens this card's row instead.
        */}
        <DeliveryAssistPanel
          storage={announcements === undefined ? deviceStorage() : announcements}
        />

        {/* #1905: how the rider races the lap race, beside how they play Delivery. */}
        <LapRaceAssistPanel
          storage={announcements === undefined ? deviceStorage() : announcements}
        />

        {/*
          #946: the menus' own switch and volume — how the app answers the
          rider's own presses, apart from the ride's sounds in *Look and sound*.
          Here rather than beside those because there it made that card 2.07×
          this one on the CI runner, over #1026's balance rule
          (`sections.browser.spec.ts` §`ROW_BALANCE_LIMIT`).
        */}
        <MenuSoundsPanel
          storage={announcements === undefined ? deviceStorage() : announcements}
          output={soundOutput}
        />

        {/*
          #2056: the music's own switch and volume, beside the menus' sounds —
          music plays in the menus and nowhere else (#2058).
        */}
        <MusicPanel
          storage={announcements === undefined ? deviceStorage() : announcements}
          output={soundOutput}
        />
      </SettingsCard>

      <SettingsCard id="oyl-settings-look" title={SETTINGS_CARD_TITLES.look} picture={<Sky />}>
        <AppearancePanel
          storage={themeStorage === undefined ? deviceThemeStorage() : themeStorage}
        />

        {/*
        #409. Last, because it is the one panel a rider reads rather than
        acts on — and it is on this screen rather than About because About is
        prose about the product and this is a fact about *this browser* that
        can change between visits.
      */}
        <AnnouncementsPanel
          units={units}
          storage={announcements === undefined ? deviceStorage() : announcements}
        />

        <SoundsPanel
          storage={announcements === undefined ? deviceStorage() : announcements}
          output={soundOutput}
        />

        {/*
          #2079: the ride HUD's panels and the size of its numbers — how the
          ride looks. Here rather than in *The ride* because there it made
          that card 2.53× the shortest in its row at 1280×800, over #1026's
          balance rule (`sections.browser.spec.ts` §`ROW_BALANCE_LIMIT`).
        */}
        <HudLayoutPanel storage={announcements === undefined ? deviceStorage() : announcements} />
      </SettingsCard>

      <SettingsCard
        id="oyl-settings-ride"
        title={SETTINGS_CARD_TITLES.ride}
        picture={
          <>
            <Sky clouds={false} />
            <Hills />
            <RoadRibbon />
          </>
        }
      >
        {/* #1433: which readings the Ride screen shows, and in which order. */}
        <RideReadingsPanel
          units={units}
          storage={announcements === undefined ? deviceStorage() : announcements}
        />

        <GameWorldPanel storage={announcements === undefined ? deviceStorage() : announcements} />

        {/* #787: whether a ride in a room shows and says this rider's draft. */}
        <DraftReadingPanel
          storage={announcements === undefined ? deviceStorage() : announcements}
        />

        {/* #2425: whether a solo ride drafts behind the pacer and your own best. */}
        <SoloDraftPanel storage={announcements === undefined ? deviceStorage() : announcements} />

        <MapTilesPanel
          storage={announcements === undefined ? deviceStorage() : announcements}
          basemap={basemap}
          terrain={terrain}
        />
      </SettingsCard>

      {/*
        #839, #836: what is masked, and the goals and documents it is masked in.
        ⚠️ Three cards since #1026, where #942 made them one: the one card was
        1959 px tall at half a landscape tablet, so the row it shared with The
        ride was four times as tall as that card. The sections are in the order
        they were, so the tab order and each one's first control are unchanged.
      */}
      {!offered.instance ? null : (
        <>
          <SettingsCard
            id="oyl-settings-words"
            title={SETTINGS_CARD_TITLES.words}
            picture={
              <>
                <Sky sun={false} />
                <Hills seed={1} />
              </>
            }
          >
            <MaskedWordsPanel port={maskedWords} />
          </SettingsCard>

          <SettingsCard
            id="oyl-settings-goals"
            title={SETTINGS_CARD_TITLES.goals}
            picture={
              <>
                <Sky clouds={false} />
                <Hills seed={3} />
                <RoadRibbon />
              </>
            }
          >
            <RiderTextBox
              port={riderText}
              kind="goal"
              textKey={GOALS_KEY}
              maximum={MAXIMUM_GOALS_CHARACTERS}
              words={GOALS_WORDS}
              headingLevel={3}
            />
          </SettingsCard>

          <SettingsCard
            id="oyl-settings-documents"
            title={SETTINGS_CARD_TITLES.documents}
            picture={
              <>
                <Sky sun={false} clouds={false} />
                <Hills seed={4} />
              </>
            }
          >
            <DocumentsPanel port={riderText} />
          </SettingsCard>
        </>
      )}

      {/*
        #1237. The TYPED goals, which bound a heart-rate hold — their own card,
        after the goals and documents in words, which never set a number. It
        spans both columns of a landscape tablet: beside the short Connect
        card in one column it was three times that card's height
        (`sections.browser.spec.ts` §"#1026"), and across both its boxes sit
        side by side.
      */}
      <SettingsCard
        id="oyl-settings-workout-goals"
        wide
        title={SETTINGS_CARD_TITLES.workoutGoals}
        picture={
          <>
            <Sky sun={false} />
            <Hills seed={5} />
            <RoadRibbon />
          </>
        }
      >
        <WorkoutGoalsPanel port={workoutGoals} />
      </SettingsCard>

      <SettingsCard
        id="oyl-settings-device"
        title={SETTINGS_CARD_TITLES.device}
        picture={
          <>
            <Sky clouds={false} />
            <Hills seed={2} />
          </>
        }
      >
        {/* #777. A link, not the form: the one screen that sends something to a
          server is its own page, with what it sends above its Connect button. */}
        {!offered.instance ? null : (
          <section className="oyl-panel" aria-labelledby="oyl-instance-link-heading">
            <h3 id="oyl-instance-link-heading">Instance</h3>
            <InstanceLink port={instance} />
          </section>
        )}

        <PersistenceNotice {...(storage === undefined ? {} : { storage })} />
      </SettingsCard>
    </div>
  );
}

/**
 * What this device's connection is, as {@link InstancePort.current} reads it:
 * `undefined` until it answers, and kept with the port it answered for, so a
 * new port reads as unanswered until it does (`where-rides-are.ts` does the
 * same for About). The More menu's Instance line reads it too (#2859).
 */
export function useInstanceState(port: InstancePort | undefined): InstanceState | undefined {
  const [answer, setAnswer] = useState<
    { readonly port: InstancePort; readonly state: InstanceState } | undefined
  >(undefined);
  useEffect(() => {
    if (port === undefined) return undefined;
    let cancelled = false;
    port
      .current()
      .then((state) => {
        if (!cancelled) setAnswer({ port, state });
      })
      // Deliberate: a read that throws leaves the card on its unanswered wording.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [port]);
  if (port === undefined) return { kind: 'not-connected' };
  return answer?.port === port ? answer.state : undefined;
}

/**
 * The Instance section's line — #2756. It used to say *Connect to an
 * instance* on a device that was connected, and the owner read a connected
 * tablet as a disconnected one. Connected, it says so: the instance's ADDRESS
 * and the rider's name there, both as the instance answered them, never a
 * position. With nothing connected it offers to connect to a server. A device that
 * holds a sign-in the instance did not answer as connected (signed out,
 * unreachable, or a sign-in it cannot read) names the address and sends the
 * rider to the Instance screen, which says which. Wording approved by the
 * owner in #2756's pull request (2026-11-18), which says "server" where the
 * setup screens do.
 */
function InstanceLink({ port }: { readonly port: InstancePort | undefined }): JSX.Element {
  const state = useInstanceState(port);
  const href = hrefFor(routeById('instance'));
  const see = <a href={href}>See this device’s connection</a>;
  if (state === undefined) {
    return <p>{see} and your devices there, or connect to a server to ride with other people.</p>;
  }
  switch (state.kind) {
    case 'not-connected':
      return (
        <p>
          <a href={href}>Connect to a server</a>, to ride with other people, and see this device’s
          connection and your devices there.
        </p>
      );
    case 'connected':
      return (
        <p>
          Connected to your server at {state.origin} as {state.displayName}. {see} and your devices
          there.
        </p>
      );
    case 'signed-out':
    case 'unreadable':
    case 'unreachable':
      return (
        <p>
          Your server at {state.origin} is not answering right now. <a href={href}>See why</a>.
        </p>
      );
  }
}

/**
 * The titles of the cards Settings' sections are gathered into — #942.
 *
 * ⚠️ **Gathered, not reordered**: every section is where it was, in the order
 * #666 set, so the tab order and each section's own first control are
 * unchanged; the cards only put a title and a picture over a run of them. The
 * titles name a topic and claim nothing about what a section does, because
 * the sentences that do are the sections' own and some are kept visible
 * (`SETTINGS_KEPT_VISIBLE`).
 */
export const SETTINGS_CARD_TITLES = {
  you: 'You and your bike',
  look: 'Look and sound',
  ride: 'The ride',
  words: 'Your words',
  goals: 'Your goals',
  documents: 'Your documents',
  workoutGoals: WORKOUT_GOALS_CARD_TITLE,
  device: 'Connect and keep',
} as const;

/**
 * One titled card of Settings — #942, epic #935.
 *
 * The title is an `h2` and each section inside it an `h3`, so the outline a
 * screen reader walks is the grouping a sighted rider sees. The picture is the
 * illustration kit's, `aria-hidden` by the kit's own rule, and sits BESIDE the
 * title rather than around anything: no sentence is inside an illustration's
 * wrapper (`a11y/kept-visible.a11y.test.tsx` fails one that is). The card's
 * box is token utilities over `surface`, the surface every section already
 * sat on, so no new contrast pair; `theme.css` §`.oyl-settings-card` takes
 * each section's own panel chrome off inside it and rules a line between them.
 */
function SettingsCard({
  id,
  title,
  picture,
  children,
  wide = false,
}: {
  readonly id: string;
  readonly title: string;
  readonly picture: ReactNode;
  readonly children: ReactNode;
  /** Across both columns of a landscape tablet (#1237), for a card of many boxes. */
  readonly wide?: boolean;
}): JSX.Element {
  return (
    <section
      className={`oyl-settings-card${wide ? ' oyl-settings-card--wide' : ''} tw:bg-surface-raised tw:rounded-card`}
      aria-labelledby={id}
    >
      <div className="tw:flex tw:items-center tw:gap-sm tw:mb-md">
        <span className="oyl-settings-card__picture">{picture}</span>
        <h2 id={id} className="tw:mt-0 tw:mb-0">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

/** What each palette choice is called, and what it means (#672). */
const THEME_CHOICE_TEXT: Readonly<
  Record<ThemeChoice, { readonly label: string; readonly detail: string }>
> = {
  device: {
    label: 'Match this device',
    detail: 'Light or dark as this device is set, and it changes when the device does.',
  },
  light: { label: 'Light', detail: 'Light, whatever this device is set to.' },
  dark: { label: 'Dark', detail: 'Dark, whatever this device is set to.' },
};

/** Said beside the choice: where it is kept. */
export const APPEARANCE_STAYS_HERE = 'Kept on this device only. The ride screen does not change.';

/** Said in Appearance's help: where a device that has never chosen starts (#992). */
export const APPEARANCE_STARTS_DARK = 'A device that has not chosen yet starts dark.';

/**
 * Light or dark — #672, the owner's ruling of 2026-09-27, and since #992 (the
 * owner's ruling of 2026-10-02) a device that has never chosen is DARK.
 *
 * ⚠️ **Three choices, as a segmented control of native radios (#668, #667),
 * and not a switch**: a switch has two states, and "follow the device" is the
 * third. Every choice's sentence is in the help, so the one for a
 * choice not made is still on the screen (#666: nothing is deleted).
 *
 * Applied at once, to this page, through the same rules the inline script
 * uses before the first paint (`design/theme-selection.ts`); a reload is then
 * painted in the chosen palette from its first frame. The ride's HUD is the
 * same in both palettes, which the sentence beside the control says.
 */
function AppearancePanel({ storage }: { readonly storage: ThemeStorage | undefined }): JSX.Element {
  const [choice, setChoice] = useState<ThemeChoice>(() => currentThemeChoice(document, storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  function choose(next: ThemeChoice): void {
    setChoice(next);
    // The page follows what was CHOSEN even where the device would not keep
    // it — held on the page for its life, so a device change later does not
    // undo it — and the message says it will not survive a reload.
    const kept = chooseTheme(
      {
        document,
        localStorage: storage,
        matchMedia:
          typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : undefined,
      },
      next,
    );
    setMessage(
      kept
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }

  return (
    <section className="oyl-panel" aria-labelledby="oyl-appearance-heading">
      {/* #1013: what the chosen palette means is the fieldset's description, in
        the section's help — behind its ⓘ since #1031. */}
      <SectionHeading
        level={3}
        id="oyl-appearance-heading"
        help={
          <>
            <p id="oyl-appearance-detail" className="oyl-muted">
              {THEME_CHOICE_TEXT[choice].detail}
            </p>
            <p className="oyl-muted">{APPEARANCE_STARTS_DARK}</p>
            <dl className="oyl-muted">
              {THEME_CHOICES.map((option) => (
                <div key={option}>
                  <dt>{THEME_CHOICE_TEXT[option].label}</dt>
                  <dd>{THEME_CHOICE_TEXT[option].detail}</dd>
                </div>
              ))}
            </dl>
          </>
        }
      >
        Appearance
      </SectionHeading>
      <fieldset className="oyl-segmented" aria-describedby="oyl-appearance-detail">
        <legend>Light or dark?</legend>
        <div className="oyl-segmented__options">
          {THEME_CHOICES.map((option) => (
            <label key={option} htmlFor={`oyl-theme-${option}`}>
              <input
                type="radio"
                id={`oyl-theme-${option}`}
                name="oyl-theme"
                value={option}
                checked={choice === option}
                onChange={() => {
                  choose(option);
                }}
              />{' '}
              {THEME_CHOICE_TEXT[option].label}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="oyl-muted">{APPEARANCE_STAYS_HERE}</p>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/** What a rider is told when the device kept the choice, and when it would not. */
export const ANNOUNCEMENTS_SAVED = 'Saved on this device.';
export const ANNOUNCEMENTS_NOT_KEPT =
  'This device would not keep that, so it lasts until the page closes. A private window or blocked site data is the usual reason.';

/**
 * Announcements for riding with a screen reader — #397, as #395 decided.
 *
 * ⚠️ **Off by default**, and every row has "never": WCAG 2.2 SC 2.2.2 (Level
 * A) requires the rider to control auto-updating information, and an
 * unasked-for live region interrupts. Kept on THIS DEVICE — assistive
 * technology is a property of the machine a rider sits at — so it needs no
 * store and is offered even where there is none.
 *
 * ⚠️ Not a speech engine: the sentences go into a live region in the ride
 * HUD, and the rider's own screen reader speaks them.
 */
function AnnouncementsPanel({
  units,
  storage,
}: {
  readonly units: UnitSystem;
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [preference, setPreference] = useState<AnnouncementPreference>(() =>
    readAnnouncementPreference(storage),
  );
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  function save(next: AnnouncementPreference): void {
    setPreference(next);
    const kept = writeAnnouncementPreference(storage, next);
    setMessage(
      kept
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }

  const unit = distanceUnit(units);
  return (
    <section className="oyl-panel oyl-announce" aria-labelledby="oyl-announce-heading">
      <SectionHeading
        level={3}
        id="oyl-announce-heading"
        help={
          <p className="oyl-muted">
            During a ride in the trainer game, your screen reader is given a short sentence now and
            then — never more than one every few seconds, and nothing you have not chosen below.
          </p>
        }
      >
        Announcements
      </SectionHeading>
      <p className="oyl-muted">For riding with a screen reader.</p>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={preference.enabled}
            onChange={(event) => {
              save({ ...preference, enabled: event.currentTarget.checked });
            }}
          />{' '}
          Announce the ride to a screen reader
        </label>
      </p>
      <EveryChoice
        id="oyl-announce-power"
        label="Say your power"
        value={preference.powerEverySeconds}
        choices={POWER_EVERY_CHOICES}
        describe={(seconds) =>
          seconds < 60 ? `every ${String(seconds)} seconds` : `every ${String(seconds / 60)} min`
        }
        onChange={(powerEverySeconds) => {
          save({ ...preference, powerEverySeconds });
        }}
      />
      <EveryChoice
        id="oyl-announce-distance"
        label="Say the distance to go"
        value={preference.distanceEvery}
        choices={DISTANCE_EVERY_CHOICES}
        describe={(every) => `every ${String(every)} ${unit}`}
        onChange={(distanceEvery) => {
          save({ ...preference, distanceEvery });
        }}
      />
      <EveryChoice
        id="oyl-announce-interval"
        label="Say a workout's next block"
        value={preference.intervalLeadSeconds}
        choices={INTERVAL_LEAD_CHOICES}
        describe={(seconds) => `${String(seconds)} seconds before it starts`}
        onChange={(intervalLeadSeconds) => {
          save({ ...preference, intervalLeadSeconds });
        }}
      />
      <EveryChoice
        id="oyl-announce-climb"
        label="Say a climb ahead"
        // #399: stored in metres, labelled in the rider's own unit. #1440: and
        // offered in its own round steps, a stored step shown as the nearest.
        value={climbLeadIn(preference.climbLeadMetres, units)}
        choices={climbLeadChoices(units)}
        describe={(metres) => `${climbLeadText(metres, units)} before it starts`}
        onChange={(climbLeadMetres) => {
          save({ ...preference, climbLeadMetres });
        }}
      />
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
      {/*
        #699's review (N9): where the choice is kept stays on the screen, as
        "Your weight" keeps WEIGHT_WHERE_IT_GOES there; how the announcements behave
        is what is tucked.
      */}
      <KeptVisible>
        <p className="oyl-muted">{ANNOUNCEMENTS_STAY_HERE}</p>
      </KeptVisible>
    </section>
  );
}

/** #3663: the words of the Sounds section's two workout switches. */
export const BLOCK_NOTES_LABEL = 'Two notes when a workout block changes';
export const TONE_LABEL = 'Steady power tone during a workout';
export const TONE_DESCRIPTION =
  'A continuous tone that rises when your power is over the target and falls when it is ' +
  'under. Silent with no power reading.';
export const SOUND_SWITCHES_NEED_MASTER = 'These play only while Play sounds during a ride is on.';

/**
 * Sounds during a ride — #400. Off by default, kept on this device beside the
 * announcements.
 *
 * ⚠️ **The mute is not here, and that is deliberate**: it is on the ride's own
 * screen (`game/SoundControls.tsx`), because WCAG 2.2 SC 1.4.2 needs a rider
 * to be able to stop the sound where it is playing. The volume is here AND
 * there — set once, adjusted mid-ride.
 *
 * ⚠️ Nothing here claims a sound is better than the screen — the research does
 * not establish that. The claim is only what each sound means.
 *
 * ## Each workout sound its own switch — #3663
 *
 * Under the master, the block-change notes (on by default) and the steady
 * power tone (off by default) each have a switch. Both are ALWAYS drawn and
 * always operable, whatever the master says — a control that appears under a
 * finger is worse than one that stays put — and with the master off one
 * sentence under them says when they play. That sentence and the tone's own
 * are the switches' descriptions (`aria-describedby`), so each is read with
 * its switch. ⚠️ The tone's switch belongs inside the page's one Advanced
 * disclosure, which #3644 adds; until it does, it is the section's last
 * control, visible. `game/audio-cues.ts` does the gating, not this panel.
 */
function SoundsPanel({
  storage,
  output,
}: {
  readonly storage: PreferenceStorage | undefined;
  readonly output: CueOutput | undefined;
}): JSX.Element {
  const [preference, setPreference] = useState<CuePreference>(() => readCuePreference(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  function save(next: CuePreference): void {
    setPreference(next);
    setMessage(
      writeCuePreference(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
    // #2056: the cue bus follows at once, on a graph already built.
    (output ?? sharedCueOutput()).applyMix();
  }

  return (
    <section className="oyl-panel oyl-announce oyl-sounds" aria-labelledby="oyl-sounds-heading">
      <SectionHeading
        level={3}
        id="oyl-sounds-heading"
        help={
          <p className="oyl-muted">
            Three sounds during a ride, as well as anything your screen reader says, each switched
            on its own under Play sounds during a ride. Two rising notes when a workout block
            changes, on unless you turn them off. A steady tone during a workout that rises when
            your power is over the target and falls when it is under, off unless you turn it on. And
            one low note as each distance-to-go mark passes in the game. That note plays only with
            its spoken sentence, so it needs announcements turned on above, with &ldquo;Say the
            distance to go&rdquo; set to a distance. The tone is silent whenever there is no power
            reading.
          </p>
        }
      >
        Sounds
      </SectionHeading>
      <p className="oyl-muted">
        Off unless you turn it on; while riding, a Mute sounds button and a volume slider are on the
        ride screen.
      </p>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={preference.enabled}
            onChange={(event) => {
              save({ ...preference, enabled: event.currentTarget.checked });
            }}
          />{' '}
          Play sounds during a ride
        </label>
      </p>
      <p className="oyl-volume-row">
        <label htmlFor="oyl-sounds-volume">Sound volume</label>{' '}
        <input
          id="oyl-sounds-volume"
          type="range"
          min={0}
          max={100}
          step={10}
          value={Math.round(preference.volume * 100)}
          onChange={(event) => {
            const volume = steppedVolume(Number(event.currentTarget.value) / 100);
            if (volume !== undefined) save({ ...preference, volume });
          }}
        />
      </p>
      <div className="oyl-sounds__each">
        <label className="oyl-announce__switch oyl-sounds__switch oyl-sounds__switch--under">
          <input
            type="checkbox"
            role="switch"
            checked={preference.blockNotes}
            aria-describedby={preference.enabled ? undefined : 'oyl-sounds-need-master'}
            onChange={(event) => {
              save({ ...preference, blockNotes: event.currentTarget.checked });
            }}
          />{' '}
          {BLOCK_NOTES_LABEL}
        </label>
        <label className="oyl-announce__switch oyl-sounds__switch">
          <input
            type="checkbox"
            role="switch"
            checked={preference.tone}
            aria-describedby={
              preference.enabled
                ? 'oyl-sounds-tone-description'
                : 'oyl-sounds-tone-description oyl-sounds-need-master'
            }
            onChange={(event) => {
              save({ ...preference, tone: event.currentTarget.checked });
            }}
          />{' '}
          {TONE_LABEL}
        </label>
        <p id="oyl-sounds-tone-description" className="oyl-muted">
          {TONE_DESCRIPTION}
        </p>
        {preference.enabled ? null : (
          <p id="oyl-sounds-need-master" className="oyl-muted">
            {SOUND_SWITCHES_NEED_MASTER}
          </p>
        )}
      </div>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * Sounds in the menus — #946. Off by default, kept on this device under its
 * own key (`shell/menu-sound-preference.ts`), with its own volume: turning
 * these on turns on nothing during a ride, and the ride's sounds above turn on
 * nothing here. They never play during a ride (`shell/menu-sounds.ts`).
 */
function MenuSoundsPanel({
  storage,
  output,
}: {
  readonly storage: PreferenceStorage | undefined;
  readonly output: CueOutput | undefined;
}): JSX.Element {
  const [preference, setPreference] = useState<MenuSoundPreference>(() =>
    readMenuSoundPreference(storage),
  );
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  function save(next: MenuSoundPreference): void {
    setPreference(next);
    setMessage(
      writeMenuSoundPreference(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
    // #2056: the effects bus follows at once, on a graph already built.
    (output ?? sharedCueOutput()).applyMix();
  }

  return (
    <section className="oyl-panel oyl-menu-sounds" aria-labelledby="oyl-menu-sounds-heading">
      <SectionHeading
        level={3}
        id="oyl-menu-sounds-heading"
        help={
          <>
            <p className="oyl-muted">
              A short soft note when you press a link or a button in the menus, two rising notes
              when you confirm something and two falling notes when you go back. They play only when
              you press, never during a ride, and every press still shows its result on the screen.
            </p>
            <p className="oyl-muted">
              Off unless you turn it on, and separate from the sounds during a ride. Their volume is
              offered once they are on.
            </p>
          </>
        }
      >
        Menu sounds
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={preference.enabled}
            onChange={(event) => {
              save({ ...preference, enabled: event.currentTarget.checked });
            }}
          />{' '}
          Play sounds in the menus
        </label>
      </p>
      {/*
        The volume once the sounds are on, straight after the switch that
        brought it — a slider for sounds that cannot play is one more stop in
        the tab order that does nothing. Kept, not reset, while they are off.
      */}
      {preference.enabled ? (
        <p className="oyl-volume-row">
          <label htmlFor="oyl-menu-sounds-volume">Menu sound volume</label>{' '}
          <input
            id="oyl-menu-sounds-volume"
            type="range"
            min={0}
            max={100}
            step={10}
            value={Math.round(preference.volume * 100)}
            onChange={(event) => {
              const volume = menuVolumeFromSlider(Number(event.currentTarget.value));
              if (volume !== undefined) save({ ...preference, volume });
            }}
          />
        </p>
      ) : null}
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * Music in the menus — #2056. On by default (owner ruling 2 of 2026-11-03),
 * kept on this device in the mix itself (`game/audio-mix.ts`), because music
 * has no older key of its own. Its switch is the music bus's mute and its
 * slider the bus's volume: a rider who switches it off keeps the volume for
 * when they switch it back, as the two panels of sounds do.
 *
 * The header's *Mute all sound* silences it with everything else; this is the
 * way to silence music alone. It never plays during a ride (#2058).
 */
function MusicPanel({
  storage,
  output,
}: {
  readonly storage: PreferenceStorage | undefined;
  readonly output: CueOutput | undefined;
}): JSX.Element {
  const [music, setMusic] = useState<BusSetting>(() => readMusicAndMaster(storage).music);
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);

  function save(next: BusSetting): void {
    setMusic(next);
    setMessage(
      writeAudioBus(storage, 'music', next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
    // A loop already playing follows at once; with no graph yet, nothing starts.
    (output ?? sharedCueOutput()).applyMix();
  }

  return (
    <section className="oyl-panel oyl-music" aria-labelledby="oyl-music-heading">
      <SectionHeading
        level={3}
        id="oyl-music-heading"
        help={
          <p className="oyl-muted">
            A music loop in the menus, from your first press. It never plays during a ride, and Mute
            all sound at the top of every menu screen silences it with every other sound.
          </p>
        }
      >
        Music
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={!music.muted}
            onChange={(event) => {
              save({ ...music, muted: !event.currentTarget.checked });
            }}
          />{' '}
          Play music in the menus
        </label>
      </p>
      <p className="oyl-volume-row">
        <label htmlFor="oyl-music-volume">Music volume</label>{' '}
        <input
          id="oyl-music-volume"
          type="range"
          min={0}
          max={100}
          step={10}
          value={Math.round(music.volume * 100)}
          onChange={(event) => {
            const volume = steppedVolume(Number(event.currentTarget.value) / 100);
            if (volume !== undefined) save({ ...music, volume });
          }}
        />
      </p>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * Which world the trainer game draws — #475, ADR 0026 D-3 and D-12: the
 * realistic world, offered to a rider now that its four layers have landed,
 * and **on by default since #3523** (ADR 0108, the owner's ruling of
 * 2026-11-29), so turning this off is how a rider chooses the standard world.
 *
 * ⚠️ **A device choice, not an athlete one** (`world-preference.ts`), and a
 * checkbox rather than a pair of radios: there are two worlds and one of them
 * is the default, so the switch reads as that default, on, and a rider turns
 * it off to keep the standard world on this device.
 *
 * ⚠️ **What happens offline is said HERE as well as on the ride**, because it
 * is a property of the choice: in a browser the realistic set is not in the
 * service worker's precache (D-7), so with no network a ride falls back to the
 * standard world. The route picker says it again, and the ride's stage says so
 * when it happens.
 */
function GameWorldPanel({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [chosen, setChosen] = useState(() => readRealisticWorldChoice(storage));
  // #2289: why the last realistic ride stepped down or left, read once.
  const [report] = useState(() => {
    const kept = readRealisticReport(storage);
    return kept === undefined ? undefined : realisticReportText(kept);
  });
  // #1622: on by default, in either world — only a stored "off" turns it off.
  const [decorated, setDecorated] = useState(() => readHolidayDecorations(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  // ⚠️ `oyl-announce` for its switch's declared 24×24 target (`theme.css`
  // §`.oyl-announce input[type='checkbox']`), as the Sounds panel carries it:
  // without it this checkbox was a browser's own ~13 px, under WCAG 2.2 SC
  // 2.5.8 — #475's review. `oyl-world` is the hook the tests find it by.
  return (
    <section className="oyl-panel oyl-announce oyl-world" aria-labelledby="oyl-world-heading">
      {/* #1013: the section keeps its switch, and what the two worlds are is its
        help — behind its ⓘ since #1031. */}
      <SectionHeading
        level={3}
        id="oyl-world-heading"
        help={
          <>
            <p className="oyl-muted">
              The trainer game draws the realistic world — photographic road, ground and sky,
              photoscanned trees and a modelled rider — unless you turn it off here for the standard
              one.
            </p>
            <p className="oyl-muted">
              It asks much more of the device. If the device gets too hot during a ride, the rest of
              that ride is in the standard world and the ride screen says so.
            </p>
            <p className="oyl-muted">
              In a browser the realistic world is downloaded when a ride starts —{' '}
              {REALISTIC_DOWNLOAD_SIZE_TEXT} — and is not kept on this device for use offline. With
              no network, or if it cannot be loaded, the ride is in the standard world instead and
              the ride screen says so. In the Android app it is already on the device.
            </p>
          </>
        }
      >
        Game world
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={chosen}
            onChange={(event) => {
              const next = event.currentTarget.checked;
              setChosen(next);
              setMessage(
                writeRealisticWorldChoice(storage, next)
                  ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                  : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
              );
            }}
          />{' '}
          Ride in the realistic world
        </label>
      </p>
      {/* #2289: what the last realistic ride's ladder read — the owner's
        diagnostic, and a rider's answer to "why did it go standard". Counts and
        milliseconds only: `realistic-report.ts` keeps no coordinate. One plain
        line; the figures behind a native "Details" disclosure (2026-11-07). */}
      {report === undefined ? null : (
        <div className="oyl-world__report">
          <p className="oyl-muted">{report.summary}</p>
          {report.details.length === 0 ? null : (
            <details className="oyl-world__report-details">
              <summary>Details</summary>
              {report.details.map((line) => (
                <p className="oyl-muted" key={line}>
                  {line}
                </p>
              ))}
            </details>
          )}
        </div>
      )}
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={decorated}
            onChange={(event) => {
              const next = event.currentTarget.checked;
              setDecorated(next);
              setMessage(
                writeHolidayDecorations(storage, next)
                  ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                  : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
              );
            }}
          />{' '}
          Holiday decorations
        </label>
      </p>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * What the assisted Delivery setting says (#1813). Each number in it is a
 * constant in the module that applies it, and a test holds the sentence to
 * that constant: `throw.ts` §`ASSISTED_THROW_SCALE`, `obstacles.ts`
 * §`OBSTACLE_SPACING_METRES` and §`FEWER_OBSTACLES_KEEP_ONE_IN`.
 */
export const DELIVERY_ASSIST_TEXT = {
  heading: 'Delivery',
  about:
    'Delivery is a round of houses in the trainer game: you throw parcels to doorsteps as you ride past. These choices make a round easier.',
  stays: DELIVERY_ASSIST_STAYS_HERE,
  widerLabel: 'Wider throw windows',
  widerDetail:
    'A parcel counts from three times as far along the road from the doorstep, so you have longer to throw.',
  obstaclesLegend: 'Obstacles',
  obstacles: {
    normal: {
      label: 'As usual',
      detail: 'A bin, a trolley or a cone rolls across the road about every 250 metres.',
    },
    fewer: { label: 'Fewer', detail: 'Half as many: about one every 500 metres.' },
    none: { label: 'None', detail: 'Nothing rolls across the road.' },
  },
  noFailLabel: 'Keep missed houses on the round',
  noFailDetail: 'A house you miss stays on the next day’s round instead of dropping out.',
} as const satisfies {
  readonly [part: string]: unknown;
  readonly obstacles: Readonly<
    Record<(typeof OBSTACLE_SETTINGS)[number], { label: string; detail: string }>
  >;
};

/**
 * The assisted Delivery setting — #1813, the owner's ruling DL10: wider throw
 * windows, fewer or no obstacles, and no fail, so the throw's timing need not
 * be a barrier (WCAG 2.2 SC 2.2.1 is not leaned on for an exception).
 *
 * ⚠️ **A device choice**, as {@link GameWorldPanel}'s is
 * (`game/delivery/assist-preference.ts`). Two switches and a group of three
 * native radios. What each changes is its sentence in the section's help,
 * behind its ⓘ (#1031), and each control is described by that sentence
 * through `aria-describedby`, so a screen reader reads what it changes as well
 * as its name — as {@link AppearancePanel}'s group is. The group's
 * description is the chosen option's own sentence, and every option's is in
 * the help, so the ones not chosen are still on the screen (#666).
 *
 * In *You and your bike*, after the kit, and not in *The ride*: there it made
 * that card 2.25× *Your words* beside it on the CI runner's landscape tablet,
 * over #1026's balance rule (`sections.browser.spec.ts`
 * §`ROW_BALANCE_LIMIT`). The sentences are in the help, as the other game
 * panels' are, rather than under each control.
 *
 * The switches take the announcement switch's 24×24 target from `theme.css`
 * by this section's own class, `oyl-delivery-assist`, which is also the
 * tests' hook: `.oyl-announce` is how the announcement tests find their own
 * controls.
 */
function DeliveryAssistPanel({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [assist, setAssist] = useState<DeliveryAssist>(() => readDeliveryAssist(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  function keep(next: DeliveryAssist): void {
    setAssist(next);
    setMessage(
      writeDeliveryAssist(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }
  const text = DELIVERY_ASSIST_TEXT;
  return (
    <section
      className="oyl-panel oyl-delivery-assist"
      aria-labelledby="oyl-delivery-assist-heading"
    >
      <SectionHeading
        level={3}
        id="oyl-delivery-assist-heading"
        help={
          <>
            <p className="oyl-muted">{text.about}</p>
            <dl className="oyl-muted">
              <div>
                <dt>{text.widerLabel}</dt>
                <dd id="oyl-delivery-wider-detail">{text.widerDetail}</dd>
              </div>
              {/* #666: every obstacle choice's sentence, the ones not chosen too. */}
              {OBSTACLE_SETTINGS.map((option) => (
                <div key={option}>
                  <dt>
                    {text.obstaclesLegend}: {text.obstacles[option].label}
                  </dt>
                  <dd id={`oyl-delivery-obstacles-${option}-detail`}>
                    {text.obstacles[option].detail}
                  </dd>
                </div>
              ))}
              <div>
                <dt>{text.noFailLabel}</dt>
                <dd id="oyl-delivery-no-fail-detail">{text.noFailDetail}</dd>
              </div>
            </dl>
          </>
        }
      >
        {text.heading}
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={assist.widerWindows}
            aria-describedby="oyl-delivery-wider-detail"
            onChange={(event) => {
              keep({ ...assist, widerWindows: event.currentTarget.checked });
            }}
          />{' '}
          {text.widerLabel}
        </label>
      </p>
      <fieldset
        className="oyl-segmented"
        aria-describedby={`oyl-delivery-obstacles-${assist.obstacles}-detail`}
      >
        <legend>{text.obstaclesLegend}</legend>
        <div className="oyl-segmented__options">
          {OBSTACLE_SETTINGS.map((option) => (
            <label key={option} htmlFor={`oyl-delivery-obstacles-${option}`}>
              <input
                type="radio"
                id={`oyl-delivery-obstacles-${option}`}
                name="oyl-delivery-obstacles"
                value={option}
                checked={assist.obstacles === option}
                onChange={() => {
                  keep({ ...assist, obstacles: option });
                }}
              />{' '}
              {text.obstacles[option].label}
            </label>
          ))}
        </div>
      </fieldset>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={assist.noFail}
            aria-describedby="oyl-delivery-no-fail-detail"
            onChange={(event) => {
              keep({ ...assist, noFail: event.currentTarget.checked });
            }}
          />{' '}
          {text.noFailLabel}
        </label>
      </p>
      <KeptVisible>
        <p className="oyl-muted">{text.stays}</p>
      </KeptVisible>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * What the lap race's assisted setting says — #1905. ⚠️ Draft wording for the
 * owner's approval, as "Lap race" itself is (ADR 0060 D-1.1: the mode's name
 * is the owner's). Each part's sentence says what it changes.
 */
export const LAP_RACE_ASSIST_TEXT = {
  heading: 'Lap race',
  about:
    'A lap race is a race of laps against bots in the trainer game, with items to pick up round the lap. These choices make a race easier.',
  stays: DELIVERY_ASSIST_STAYS_HERE,
  parts: {
    itemsOff: {
      label: 'Race without items',
      detail: 'There are no items to pick up, and nothing can knock you back.',
    },
    autoUse: {
      label: 'Use items straight away',
      detail: 'An item you pick up is used at once, so you never need to press for it.',
    },
    noKnockBack: {
      label: 'Nothing knocks me back',
      detail:
        'A gust or a puddle that would knock you back does nothing to you. Your own items still work.',
    },
    gentlerBots: {
      label: 'Gentler bots',
      detail:
        'Every bot rides one level easier than the one you choose. The easiest stays the easiest.',
    },
  },
} as const satisfies {
  readonly [part: string]: unknown;
  readonly parts: Readonly<
    Record<(typeof LAP_RACE_ASSIST_PARTS)[number], { label: string; detail: string }>
  >;
};

/**
 * The lap race's assisted setting — #1905, on {@link DeliveryAssistPanel}'s
 * pattern: four switches, each described through `aria-describedby` by its
 * sentence in the section's help, behind its ⓘ (#1031), and the privacy
 * sentence kept on the screen under them (#666). A device choice
 * (`game/lap-race/assist-preference.ts`), kept the moment it is changed.
 *
 * The switches take the announcement switch's 24×24 target from `theme.css`
 * by this section's own class, `oyl-lap-race-assist`, which is also the
 * tests' hook.
 */
function LapRaceAssistPanel({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [assist, setAssist] = useState<LapRaceAssist>(() => readLapRaceAssist(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  function keep(next: LapRaceAssist): void {
    setAssist(next);
    setMessage(
      writeLapRaceAssist(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }
  const text = LAP_RACE_ASSIST_TEXT;
  return (
    <section
      className="oyl-panel oyl-lap-race-assist"
      aria-labelledby="oyl-lap-race-assist-heading"
    >
      <SectionHeading
        level={3}
        id="oyl-lap-race-assist-heading"
        help={
          <>
            <p className="oyl-muted">{text.about}</p>
            <dl className="oyl-muted">
              {LAP_RACE_ASSIST_PARTS.map((part) => (
                <div key={part}>
                  <dt>{text.parts[part].label}</dt>
                  <dd id={`oyl-lap-race-${part}-detail`}>{text.parts[part].detail}</dd>
                </div>
              ))}
            </dl>
          </>
        }
      >
        {text.heading}
      </SectionHeading>
      {LAP_RACE_ASSIST_PARTS.map((part) => (
        <p key={part}>
          <label className="oyl-announce__switch">
            <input
              type="checkbox"
              role="switch"
              checked={assist[part]}
              aria-describedby={`oyl-lap-race-${part}-detail`}
              onChange={(event) => {
                keep({ ...assist, [part]: event.currentTarget.checked });
              }}
            />{' '}
            {text.parts[part].label}
          </label>
        </p>
      ))}
      <KeptVisible>
        <p className="oyl-muted">{text.stays}</p>
      </KeptVisible>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * #2079: what each panel the rider may turn off is called here. The route's
 * names no view (#2385): what it draws is the "Route panel" choice below, and
 * the compact one has no height profile.
 */
const HUD_PANEL_LABELS: Readonly<Record<HudPanelId, string>> = {
  readings: 'Ride readings: speed, distance, the pacer and the rest',
  route: 'The route panel',
  graph: 'The last ten minutes of power and heart rate',
  standings: 'A race’s standings',
  // #2263. ⚠️ New rider-facing words, for the owner's approval.
  laps: 'Lap splits on a loop: this lap, the last and the best',
};

/** #2383: what each arrangement is called here. */
const HUD_ARRANGEMENT_LABELS: Readonly<Record<HudArrangement, string>> = {
  full: 'Full: every reading',
  focus:
    'Focus: power, cadence and heart rate large, with speed, average power, distance and ride time under them',
};

/** #2387: what the totals strip is called here. */
const HUD_TOTALS_STRIP_LABEL =
  'The ride’s totals along the bottom: lap, route, distance to go, average speed, energy and climb';

/** #2593: the climb callout's choice, on by default. */
const HUD_CLIMB_CALLOUT_LABEL = 'A climb callout: how far to the next climb, then to its top';

/**
 * #2385: what each way of drawing the route panel is called here. Neither
 * begins with a word another choice here begins with.
 */
const HUD_ROUTE_VIEW_LABELS: Readonly<Record<HudRouteView, string>> = {
  full: 'Height profile and map',
  compact: 'Compact: a small map with the gradient on it',
};

/** #2420: what each way of showing power is called here. */
const HUD_POWER_VIEW_LABELS: Readonly<Record<HudPowerView, string>> = {
  average: '3-second average',
  instant: 'Instant',
};

/**
 * #2514: what each Delivery layout is called here. ⚠️ New words, proposed to
 * the owner in #2514's pull request (old → new).
 */
const HUD_DELIVERY_VIEW_LABELS: Readonly<Record<HudDeliveryView, string>> = {
  game: 'The game strip only',
  everything: 'Everything, as on any ride',
};

/**
 * #2600: what the controls' auto-hide is called here. Its first word is no
 * other choice's here.
 */
const RIDE_CONTROLS_AUTO_HIDE_LABEL =
  'Hide Pause, End ride and the other ride controls until I touch the screen';

/** #2079: what each text size is called here. */
const HUD_TEXT_SIZE_LABELS: Readonly<Record<HudTextSize, string>> = {
  normal: 'Normal',
  large: 'Large',
  'extra-large': 'Extra large',
};

/**
 * The ride HUD's panels and the size of its numbers — #2079. Kept on this
 * device (`game/hud/hud-layout-preference.ts`) and read as the next ride
 * starts. **The notices, the controls and power, cadence and heart rate are
 * not offered**: a notice is where the HUD's safety sentences stand, and a
 * rider must always be able to pause. Since #2383 the rider may choose the
 * focus arrangement, which shows the gradient nowhere: it is a choice of
 * fewer numbers, made off the bike, and the full HUD is one choice away.
 * Since #2387 the rider may add the totals strip, off by default.
 *
 * Since #2385 the rider may draw the route panel compact: the map alone, with
 * the gradient on it, which puts the gradient back beside the focus readout.
 *
 * Since #2420 the rider may show power instant rather than as the 3-second
 * average, the default: what the HUD shows, and nothing the ride records.
 *
 * Every choice a target of at least 48 px (`theme.css` §".oyl-hud-layout"),
 * as every ride-time control is: it is set from the bars as often as the sofa.
 */
function HudLayoutPanel({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [layout, setLayout] = useState<HudLayoutPreference>(() => readHudLayout(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  // #2600: whether the ride controls hide until touched — its own key, which
  // the ride writes too (`ride-chrome-preference.ts` says why).
  const [chrome, setChrome] = useState<RideChromePreference>(() => readRideChrome(storage));

  function keepChrome(next: RideChromePreference): void {
    setChrome(next);
    setMessage(
      writeRideChrome(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }

  function keep(next: HudLayoutPreference): void {
    setLayout(next);
    setMessage(
      writeHudLayout(storage, next)
        ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
        : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
    );
  }

  return (
    <section className="oyl-panel oyl-hud-layout" aria-labelledby="oyl-hud-layout-heading">
      <SectionHeading
        level={3}
        id="oyl-hud-layout-heading"
        help={
          <>
            <p className="oyl-muted">
              What the game shows while you ride, from your next ride. Every notice is always shown,
              and so is each panel you have not collapsed. The ride controls hide after a few
              seconds until you touch the screen, unless you turn that off below. On a tablet each
              panel, Power, cadence and heart rate included, tucks away when you tap it during the
              ride and comes back when you tap its tab, and the game remembers which panels you
              tucked. Focus shows one compact readout at the top in place of every reading; a ride
              in a room, a Delivery round or a lap race keeps the full layout and draws no totals
              strip. The compact route panel is a small map with the gradient on it, in place of the
              height profile and the map. The text size applies on tablets held either way, and the
              totals strip on a tablet on its side and on one held upright that is at least 960
              pixels wide, like 1024 by 1366, or 736 to 815 pixels wide and at least 1088 tall, like
              800 by 1280, but not between those widths, like 834 by 1194: a phone or a short window
              keeps the normal size, and has no strip, because it has no room for them beside the
              road.
            </p>
            <p className="oyl-muted">
              Power changes with every pedal stroke, so by default the game shows the average of the
              last 3 seconds, as most bike computers do. It is about a second behind a sudden
              change; Instant shows each reading as it arrives. Either way, the trainer, the
              recording and the ride’s totals use every reading as it arrives.
            </p>
          </>
        }
      >
        Ride HUD
      </SectionHeading>
      <fieldset className="oyl-hud-layout__group">
        <legend>Layout</legend>
        {HUD_ARRANGEMENTS.map((arrangement) => (
          <label key={arrangement} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-arrangement"
              checked={(layout.arrangement ?? 'full') === arrangement}
              onChange={() => {
                keep({ ...layout, arrangement });
              }}
            />{' '}
            {HUD_ARRANGEMENT_LABELS[arrangement]}
          </label>
        ))}
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>Power</legend>
        {HUD_POWER_VIEWS.map((view) => (
          <label key={view} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-power-view"
              checked={powerView(layout) === view}
              onChange={() => {
                keep({ ...layout, power: view });
              }}
            />{' '}
            {HUD_POWER_VIEW_LABELS[view]}
          </label>
        ))}
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>During a Delivery round</legend>
        {HUD_DELIVERY_VIEWS.map((view) => (
          <label key={view} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-delivery-view"
              checked={(deliveryEverything(layout) ? 'everything' : 'game') === view}
              onChange={() => {
                keep({ ...layout, delivery: view });
              }}
            />{' '}
            {HUD_DELIVERY_VIEW_LABELS[view]}
          </label>
        ))}
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>Show</legend>
        {HUD_PANELS.map((panel) => (
          <label key={panel} className="oyl-hud-layout__choice">
            <input
              type="checkbox"
              checked={panelShown(layout, panel)}
              onChange={(event) => {
                const show = event.currentTarget.checked;
                keep({
                  ...layout,
                  hidden: show
                    ? layout.hidden.filter((each) => each !== panel)
                    : [...layout.hidden, panel],
                });
              }}
            />{' '}
            {HUD_PANEL_LABELS[panel]}
          </label>
        ))}
        <label className="oyl-hud-layout__choice">
          <input
            type="checkbox"
            checked={totalsStripChosen(layout)}
            onChange={(event) => {
              keep({ ...layout, totalsStrip: event.currentTarget.checked });
            }}
          />{' '}
          {HUD_TOTALS_STRIP_LABEL}
        </label>
        <label className="oyl-hud-layout__choice">
          <input
            type="checkbox"
            checked={climbCalloutChosen(layout)}
            onChange={(event) => {
              keep({ ...layout, climbCallout: event.currentTarget.checked });
            }}
          />{' '}
          {HUD_CLIMB_CALLOUT_LABEL}
        </label>
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>Route panel</legend>
        {HUD_ROUTE_VIEWS.map((view) => (
          <label key={view} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-route-view"
              checked={(layout.route ?? 'full') === view}
              onChange={() => {
                keep({ ...layout, route: view });
              }}
            />{' '}
            {HUD_ROUTE_VIEW_LABELS[view]}
          </label>
        ))}
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>Ride controls</legend>
        <label className="oyl-hud-layout__choice">
          <input
            type="checkbox"
            checked={chrome.autoHide}
            onChange={(event) => {
              keepChrome({ ...chrome, autoHide: event.currentTarget.checked });
            }}
          />{' '}
          {RIDE_CONTROLS_AUTO_HIDE_LABEL}
        </label>
      </fieldset>
      <fieldset className="oyl-hud-layout__group">
        <legend>Size of the numbers</legend>
        {HUD_TEXT_SIZES.map((size) => (
          <label key={size} className="oyl-hud-layout__choice">
            <input
              type="radio"
              name="oyl-hud-text-size"
              checked={layout.textSize === size}
              onChange={() => {
                keep({ ...layout, textSize: size });
              }}
            />{' '}
            {HUD_TEXT_SIZE_LABELS[size]}
          </label>
        ))}
      </fieldset>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * Whether a ride in a room shows and says this rider's draft — #787,
 * ADR 0038 D-5 binding #327's indicator criteria, as the owner amended them on
 * 2026-10-15: **on by default, one rider setting**. `game/draft-preference.ts`
 * says why it is not the room's switch.
 * The `oyl-announce` class for its switch's 24×24 target, as
 * {@link GameWorldPanel} carries it; `oyl-draft-reading` is the tests' hook.
 */
function DraftReadingPanel({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [shown, setShown] = useState(() => readDraftReadingChoice(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  return (
    <section
      className="oyl-panel oyl-announce oyl-draft-reading"
      aria-labelledby="oyl-draft-reading-heading"
    >
      <SectionHeading
        level={3}
        id="oyl-draft-reading-heading"
        help={
          <>
            <p className="oyl-muted">
              Riding close behind another rider in a room takes less effort, as on the road. With
              this on, the ride screen shows how much of your air resistance the draft is taking
              away, as a percentage, and a bar up to the most any draft can give. On a climb the
              number is small because there is little air to push; that is not a fault.
            </p>
            <p className="oyl-muted">
              If spoken announcements are on, you also hear when you go into the draft and out of
              it. Turning this off changes only what you see and hear: whether a room drafts is
              chosen by whoever made it.
            </p>
            <p className="oyl-muted">
              On a ride on your own, this also shows the draft from the pacer and your best, when
              you ride behind them. That draft is never spoken.
            </p>
          </>
        }
      >
        Draft
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={shown}
            onChange={(event) => {
              const next = event.currentTarget.checked;
              setShown(next);
              setMessage(
                writeDraftReadingChoice(storage, next)
                  ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                  : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
              );
            }}
          />{' '}
          Show my draft
        </label>
      </p>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * Whether a solo ride drafts the rider behind the bot pacer and their own best
 * — #2425, ADR 0066 D-6: **the physics**, on by default, one device setting,
 * and not {@link DraftReadingPanel}'s, which decides only what is shown.
 * `game/solo-draft-preference.ts` says why. `oyl-solo-draft` is the tests'
 * hook; the `oyl-announce` class for its switch's 24×24 target.
 */
function SoloDraftPanel({
  storage,
}: {
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [drafted, setDrafted] = useState(() => readSoloDraftChoice(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  return (
    <section
      className="oyl-panel oyl-announce oyl-solo-draft"
      aria-labelledby="oyl-solo-draft-heading"
    >
      <SectionHeading
        level={3}
        id="oyl-solo-draft-heading"
        help={
          <>
            <p className="oyl-muted">
              On a ride on your own, riding close behind the pacer or your best takes less effort,
              as behind another rider on the road. Neither of them gets anything from you. A result
              against your best that you rode partly in its draft says so.
            </p>
            <p className="oyl-muted">
              In a lap race against bots, you and the bots draft each other in the same way, and
              turning this off turns the draft off for every racer.
            </p>
            <p className="oyl-muted">
              Turn this off to ride on your own with no draft at all, as before. It changes nothing
              in a room. Your trainer is never sent a draft, only the gradient of the road you are
              on.
            </p>
          </>
        }
      >
        Draft on your own
      </SectionHeading>
      <p>
        <label className="oyl-announce__switch">
          <input
            type="checkbox"
            role="switch"
            checked={drafted}
            onChange={(event) => {
              const next = event.currentTarget.checked;
              setDrafted(next);
              setMessage(
                writeSoloDraftChoice(storage, next)
                  ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                  : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
              );
            }}
          />{' '}
          Draft behind the pacer and your best
        </label>
      </p>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * #1433: what the Ride screen shows a rider was not asked about until now —
 * which of the four readings, and in which order. Ranked, because the Ride
 * screen's *Zoom* keeps the top two: the order is what decides what a zoomed
 * screen shows. Kept on this device (`ride/reading-choice.ts` says why).
 *
 * Each row is a checkbox and two buttons, *Up* and *Down*, rather than a drag:
 * a drag is not operable from a keyboard or a switch, and WCAG 2.2 SC 2.5.7
 * asks for a single-pointer way that is not one. The buttons at the ends stay
 * in the tab order and say they cannot move (`aria-disabled`). Each row is
 * keyed by its reading, so the button pressed moves with its row and keeps
 * the focus (React puts it back after the move). The last reading shown
 * cannot be turned off; the panel says so rather than leaving an empty screen.
 */
function RideReadingsPanel({
  units,
  storage,
}: {
  readonly units: UnitSystem;
  readonly storage: PreferenceStorage | undefined;
}): JSX.Element {
  const [choice, setChoice] = useState(() => readRideReadings(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  const labels = presentationFor(units);

  function keep(next: RideReadingsChoice, said: string): void {
    setChoice(next);
    const kept = writeRideReadings(storage, next);
    setMessage({
      tone: kept ? 'success' : 'warning',
      text: `${said} ${kept ? ANNOUNCEMENTS_SAVED : ANNOUNCEMENTS_NOT_KEPT}`,
    });
  }

  function move(id: RideMetricId, by: -1 | 1): void {
    const next = moveReading(choice, id, by);
    if (next === choice) return;
    keep(next, rideReadingMoved(labels[id].label, next.order.indexOf(id) + 1, next.order.length));
  }

  const shown = chosenReadings(choice);
  return (
    <section className="oyl-panel oyl-ride-readings" aria-labelledby="oyl-ride-readings-heading">
      <SectionHeading
        level={3}
        id="oyl-ride-readings-heading"
        help={
          <p className="oyl-muted">
            The readings the Ride screen shows, top first. With Zoom pressed on the Ride screen it
            shows the top two, larger.
          </p>
        }
      >
        Ride screen readings
      </SectionHeading>
      <ol className="oyl-ride-readings__list">
        {choice.order.map((id, index) => {
          const label = labels[id].label;
          const on = shown.includes(id);
          return (
            <li key={id} className="oyl-ride-readings__row">
              <label>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(event) => {
                    const next = showReading(choice, id, event.currentTarget.checked);
                    if (next === choice) {
                      setMessage({ tone: 'warning', text: RIDE_READINGS_ONE_STAYS });
                      return;
                    }
                    keep(next, `${label} ${on ? 'hidden' : 'shown'}.`);
                  }}
                />{' '}
                {label}
              </label>
              {(
                [
                  [-1, 'Up', index === 0],
                  [1, 'Down', index === choice.order.length - 1],
                ] as const
              ).map(([by, word, atEnd]) => (
                <Button
                  key={word}
                  variant="secondary"
                  unavailable={atEnd}
                  onClick={() => {
                    move(id, by);
                  }}
                >
                  <VisuallyHidden>{`Move ${label} `}</VisuallyHidden>
                  {word}
                </Button>
              ))}
            </li>
          );
        })}
      </ol>
      {message === undefined ? null : (
        <StatusMessage tone={message.tone} live>
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/** #1433: said when a reading moves. ⚠️ Draft wording for the owner. */
export function rideReadingMoved(label: string, place: number, of: number): string {
  return `${label} is now ${String(place)} of ${String(of)}.`;
}

/** #1433: said when the last reading shown is unticked. ⚠️ Draft wording for the owner. */
export const RIDE_READINGS_ONE_STAYS =
  'At least one reading stays on the Ride screen. Tick another first to hide this one.';

/**
 * Whether a ride's map draws tiles under the line — the owner's decision of
 * 2026-09-25 on #534's review: **on by default, with a switch to turn it off**.
 *
 * ⚠️ **One of two Settings switches here that start ON** (the draft reading
 * is the other, which contacts nothing), and the only one that
 * decides whether this app contacts a host. So the sentence beside it says
 * exactly what turning it on sends and to whom — the map area around a ride
 * and the device's IP address, to the host named in the build's own basemap
 * URL rather than a host typed beside it — and what turning it off keeps: the
 * line, and the OpenStreetMap credit, which is a licence obligation of the map
 * panel rather than of the tiles. `map/tiles-preference.ts` is the storage
 * rule; `map.browser.spec.ts` §"with map tiles turned off" intercepts the
 * network to show that "off" is no request at all.
 *
 * A build configured with no basemap contacts no tile host whatever this
 * says, so it gets a sentence instead of a switch — absent rather than
 * disabled, for `design/Button.tsx`'s reason.
 */
function MapTilesPanel({
  storage,
  basemap,
  terrain,
}: {
  readonly storage: PreferenceStorage | undefined;
  readonly basemap: BasemapConfig | undefined;
  readonly terrain: TerrainConfig | undefined;
}): JSX.Element {
  const [drawn, setDrawn] = useState(() => readMapTilesChoice(storage));
  const [message, setMessage] = useState<PanelMessage | undefined>(undefined);
  const host = basemap === undefined ? undefined : new URL(basemap.archiveUrl).host;
  // What the host keeps is ours to state only about the host this project
  // runs: Cloudflare keeps a record of each request (IP address, time, device
  // type — not the tile) that our account can see for up to 7 days (#558,
  // `apps/mobile/RELEASE.md` §8 re-checks it). A self-hoster's build names
  // somebody else's server, and this app can say nothing either way about its
  // logs — so for that host there is no retention sentence at all.
  const ours = host !== undefined && host === new URL(PUBLISHED_BASEMAP_URL).host;
  return (
    <section
      className="oyl-panel oyl-announce oyl-map-tiles"
      aria-labelledby="oyl-map-tiles-heading"
    >
      <h3 id="oyl-map-tiles-heading">Ride map</h3>
      {host === undefined ? (
        <KeptVisible>
          <p className="oyl-muted">
            This build has no map configured, so it never asks a tile server for anything. A ride’s
            route is drawn on a plain background.
          </p>
        </KeptVisible>
      ) : (
        <>
          {/*
            #666: kept on the screen, whole. What leaves the device and to whom
            is the privacy sentence #534's review and #558 put beside this
            switch, and a closed disclosure is one press from hidden.
          */}
          <KeptVisible>
            <p className="oyl-muted">
              When this is on, opening a ride that has GPS asks {host} for the map around where you
              rode. That sends the map area and your device’s IP address to {host}. It sends no ride
              data. With the realistic world chosen, choosing or saving a route also asks {host},
              once for that route, for the map along it, so the game can place towns where the map
              has them — but never for the map near your privacy zones.
              {terrain === undefined
                ? ''
                : ` Drawing or redrawing a route also asks ${new URL(terrain.archiveUrl).host} for the heights of the ground along it, in squares several kilometres across.`}
              {ours
                ? ` Cloudflare, which runs ${host} for us, keeps a record of each map request — your IP address, the time, and your device or browser type, not which part of the map — that our Cloudflare account can see for up to 7 days. We don’t use it or share it.`
                : ''}{' '}
              When it is off, the app asks {host} for nothing and draws your route on a plain
              background.
            </p>
          </KeptVisible>
          <p>
            <label className="oyl-announce__switch">
              <input
                type="checkbox"
                role="switch"
                checked={drawn}
                onChange={(event) => {
                  const next = event.currentTarget.checked;
                  setDrawn(next);
                  setMessage(
                    writeMapTilesChoice(storage, next)
                      ? { tone: 'success', text: ANNOUNCEMENTS_SAVED }
                      : { tone: 'warning', text: ANNOUNCEMENTS_NOT_KEPT },
                  );
                }}
              />{' '}
              Use map tiles for ride maps and the realistic world’s towns
            </label>
          </p>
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

/**
 * One row: a choice of how often, or never — #1031.
 *
 * Chips rather than the `<select>` it was: every row is "never" and four or
 * five intervals, and #994's rule draws a single choice of more than three as
 * chips (`theme.css` §"CHIPS"), the kit colour's control. Still NATIVE radios
 * in a `fieldset` whose `legend` is the row's question, so the group has a
 * name, one tab stop and the platform's arrow keys, and the value written is
 * the one the select wrote: `'never'` or the stored number — the CLIMB row's
 * metres, though its label is in the rider's own unit (#399).
 */
function EveryChoice(props: {
  readonly id: string;
  readonly label: string;
  readonly value: Every;
  readonly choices: readonly number[];
  readonly describe: (value: number) => string;
  readonly onChange: (value: Every) => void;
}): JSX.Element {
  const options: readonly { readonly value: Every; readonly text: string }[] = [
    { value: 'never', text: 'never' },
    ...props.choices.map((choice) => ({ value: choice, text: props.describe(choice) })),
  ];
  return (
    <fieldset id={props.id} className="oyl-chips">
      <legend>{props.label}</legend>
      <div className="oyl-chips__options">
        {options.map((option) => {
          // `_` for `.`: an id like `…-distance-0.5` is not a CSS selector as written.
          const id = `${props.id}-${String(option.value).replaceAll('.', '_')}`;
          return (
            <label key={String(option.value)} htmlFor={id}>
              <input
                type="radio"
                id={id}
                name={props.id}
                value={String(option.value)}
                checked={props.value === option.value}
                onChange={() => {
                  props.onChange(option.value);
                }}
              />{' '}
              {option.text}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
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
        <p className="oyl-muted">{WEIGHT_WHERE_IT_GOES}</p>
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
            <p className="oyl-muted">{RIDER_BODY_SEEN_IN_A_ROOM}</p>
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
