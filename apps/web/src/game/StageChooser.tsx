// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The trainer game's pre-ride chooser — #940, epic #935.
 *
 * What a rider sees before a ride: the routes as TILES, each filled by its own
 * elevation drawn from its profile, with its distance, climb and steepest
 * gradient in words on a solid band (#1011); the
 * ride's LOADOUT (the ghost, the pacer's and the group's settings, the riding
 * position and the wind, and since #1818 a Delivery round, with the realistic
 * world chosen); since #5057 the pacer's and the group's SWITCHES, first of
 * all; and ONE *Ride*, for the chosen route. It was a bulleted list with a
 * checkbox and
 * a button per route (`GameView.tsx` until #940), and everything that list did
 * is still done here — moved out of `GameView.tsx` so that what the picker
 * imports is its own graph (`stage-chooser-imports.test.ts` walks it: no
 * renderer, no map, no network).
 *
 * ## What did NOT change, and must not
 *
 * - **Every standing notice is ABOVE *Ride***, in this order since #1011:
 *   the realistic world as one compact line (#475), the release fault (#372),
 *   the trainer notice (#362), and *Asking your trainer* or the trainer
 *   promise (#509, #503) LAST, straight before *Ride*. #503 is the one that
 *   matters most: the promise is what makes the press that asks the trainer
 *   for control the rider's decision, so it is the last thing read before
 *   *Ride*. *Ride* comes straight after them — before the cards and the
 *   loadout — all in the flow and none of it pinned. Since #5057 the row of
 *   two switches, *Ride against a pacer* and *Ride with a group*
 *   ({@link CompanyControl}), is above them, with *Not released* alone above
 *   it: under the cards a phone had the two about 1200 px under the fold.
 *   #940's first review found a pinned stack of the
 *   notices covering the controls a rider tabs to (WCAG 2.2 SC 2.4.11); its
 *   second found a pinned *Ride* alone covering the promise on a phone held
 *   sideways (#503) and outgrowing its padding with a long route name (SC
 *   2.4.11 again). In the flow neither can happen whatever the screen, the
 *   notices or the name: *Ride* is on the page after every notice, and
 *   nothing covers anything.
 * - **Tab order** is therefore the two switches, the notices' one link
 *   (Settings, when the realistic world is chosen), *Ride*, the route cards
 *   (one stop, arrow keys between them), then the loadout. *Ride* names the
 *   chosen route, so a rider
 *   who chooses a card hears the change on *Ride*'s name and reaches it again
 *   with Shift+Tab; the issue's "the loadout and then Ride" is the order this
 *   gave up, for the reason above.
 * - **A refused *Ride* is `aria-disabled` with `aria-describedby`**, never
 *   `disabled` (#255), and the handler still refuses.
 * - **A route with no attempt offers the ghost disabled, with the reason as
 *   its label** (#93) — one checkbox now, for the chosen route.
 * - ***Ride* is 48 px** (`Button` §`size`, #669), and it is on
 *   `design/ride-time-controls.ts` §`RIDE_TIME_CONTROLS` as the
 *   `stage-chooser` entry: it starts the ride, so it is *Start* in the owner's
 *   ruling, and `browser/ride-targets.browser.spec.ts` measures it with the
 *   rest.
 *
 * ## Why native radios
 *
 * The routes are ONE choice, so they are one radio group (the #668 segmented
 * control's precedent): the platform supplies the arrow keys, the single tab
 * stop and the announced position, and nothing here re-implements them. Each
 * card is its radio's label, stretched over the card, so the whole card is the
 * target and still holds exactly one control.
 */

import { Check, Info } from 'lucide-react';
import { useEffect, useId, useRef, useState, type JSX, type Ref } from 'react';

import {
  BOT_TIER_WATTS_PER_KILOGRAM,
  BOT_TIERS,
  GROUP_RIDE_KINDS,
  isGroupRideKind,
  CUE_FADE_CLEAN_ROTATIONS,
  CUE_LEVELS,
  MAXIMUM_INTENSITY_WATTS_PER_KILOGRAM,
  MAX_SIMULATED_GRADE_PERCENT,
  MINIMUM_INTENSITY_WATTS_PER_KILOGRAM,
  type BotPacerPlan,
  type BotTier,
  type GroupRideKind,
  type CueLevel,
  type Metres,
  type RouteProfile,
  type Wind,
} from '@onyourleft/domain';
import type { UnitSystem } from '@onyourleft/store';

import { AdvancedOptions } from '../design/AdvancedOptions';
import { Button, ButtonLink } from '../design/Button';
import { EmptyState } from '../design/EmptyState';
import { ProfileShape } from '../design/illustration/ProfileShape';
import { StatusMessage } from '../design/StatusMessage';
import { Stepper } from '../design/Stepper';
import { NO_ROUTES_YET } from '../routes/two-importers';
import {
  coursesRouteFor,
  hrefFor,
  hrefForSettingsGroup,
  routeById,
  ROUTE_BUILDER_ROUTE,
} from '../shell/routes';
import { isNativeShell, platformCapacitor } from '../support/capacitor';
import { formatDistance, formatSmallDistance, measurementText } from '../units/format';
import { ACCOUNT_UNCONFIRMED_TEXT } from '../instance/account-unconfirmed';
import type { PacerStatus } from '../instance/pacer-port';
import { DEFAULT_PACER_INTENSITY, type PacerChoice } from './pacer-choice';
import { REALISTIC_DOWNLOAD_SIZE_TEXT, realisticWorldChosenText } from './realistic-assets';
import {
  DEFAULT_RIDING_POSITION,
  RIDING_POSITIONS,
  RIDING_POSITION_ORDER,
  type RidingPosition,
} from './rider';
import { RIDE_SKY_CHOICES, type RideSkyChoice } from './ride-sky';
import { MAXIMUM_BEARING_DEGREES, type WindChoice, type WindProblemField } from './wind-choice';
import { levelHousesText } from './delivery/levels/catalogue';
import { levelCardChosen } from './delivery/levels/level-card-chosen';
import { DAYS_IN_WEEK, FEWEST_DELIVERY_HOUSES, type WeekProgress } from './delivery/round';
import {
  LEVEL_WEATHER_CHOICES,
  type LevelSky,
  type LevelWeatherChoice,
} from './delivery/levels/level-weather';
import { corridorStateText, type CorridorState } from './world-data/corridor';
import { BOT_TIER_TEXT } from './hud/lap-race-hud';
import { pullLengthText } from './hud/GroupRideControls';
import {
  GROUP_PULL_SECONDS_CHOICES,
  GROUP_RIDE_AVERAGE_TEXT,
  GROUP_RIDE_LEAST_BOTS,
  GROUP_RIDE_MOST_BOTS,
  GROUP_RIDE_PLANNING_DELAY_MS,
  GROUP_RIDE_PLANNING_TEXT,
  GROUP_RIDE_UNAVAILABLE_TEXT,
  GROUP_WALKTHROUGH_OFFER_TEXT,
  type GroupRideAsked,
  type GroupRideChoice,
  type GroupRideUnavailable,
} from './group-ride/choice';
import {
  AI_BOTS_RACE_TEXT,
  LAP_RACE_MOST_BOTS,
  LAP_RACE_MOST_LAPS,
  type LapRaceChoice,
} from './lap-race/choice';
import { isOpenWorldRouteId } from './open-world/route-id';
import {
  PREVIEW_DEFAULT_WATTS,
  PREVIEW_MAXIMUM_WATTS,
  PREVIEW_MINIMUM_WATTS,
  PREVIEW_SPEEDUPS,
  previewPower,
  previewRider,
  type PreviewSpeedup,
  type SimulatedRider,
} from './simulated-rider';

/** One route the rider could ride, as the picker needs it. */
export interface RidableRoute {
  readonly id: string;
  readonly name: string;
  readonly profile: RouteProfile;
  /**
   * How many previous attempts this rider has on it.
   *
   * ⚠️ A **count**, not the attempts themselves. #93's fourth criterion is that
   * a rider with no previous attempt sees the ghost option *absent or disabled
   * with an explanation*, and answering that needs only a number — loading every
   * attempt's stream to render a list would be a stream decode per route, which
   * is the read budget every other screen in this app is careful about.
   */
  readonly attempts: number;
  /**
   * The rider's fastest lap of this loop in a lap race on this device, in
   * seconds of moving time — #2319, `@onyourleft/store` §`RouteRecord.bestLap`.
   * The Games tab's Lap race card and its course picker read it as "your best
   * lap". Absent: no lap raced yet, a route that is not a loop, or a built-in
   * circuit, which keeps none.
   *
   * It replaces #2292's `bestSeconds`, the fastest whole attempt's moving
   * time, which was the card's "your best" until a lap was kept.
   */
  readonly bestLapSeconds?: number | undefined;
}

/**
 * The id the pacer refusal is announced under, and referred to from both the
 * control that caused it and every control it blocks (#255).
 *
 * ⚠️ **A module constant rather than `useId`, and that is a decision.** The
 * refusal is referenced from two *different* components — the intensity box
 * inside {@link PacerSettings} and the one *Ride* in
 * {@link RoutePicker} — so a generated id would have to be threaded through
 * both, and a mismatch would be a **dangling `aria-describedby`**: the one
 * failure `a11y/audit.ts`'s `aria-reference-resolves` rule exists to catch, and
 * silent to everyone who is not using a screen reader. A constant cannot
 * collide because the picker is rendered at most once — this screen has exactly
 * one intensity control, and `PacerSettings`'s own header says why it belongs
 * to the ride rather than to a route.
 */
const PACER_PROBLEM_ID = 'oyl-game-pacer-problem';

/**
 * The same, for the wind refusal (#326) — a second id for the same reason the
 * first one is a module constant, and it must not be the same string.
 *
 * Two independent refusals can be live at once: a rider may slip a decimal in
 * the pacer box *and* leave the wind speed blank. One shared id would make
 * `aria-describedby` on *Ride* point at whichever of the two happened
 * to render, so the rider would be told about one problem and blocked by two.
 */
const WIND_PROBLEM_ID = 'oyl-game-wind-problem';

/** The same, for the group ride's refusal (#3303): a third id, for the same reason. */
const GROUP_PROBLEM_ID = 'oyl-game-group-problem';

/** The line under the pacer's and the group's switches (#5057): what they are described by. */
const COMPANY_LINE_ID = 'oyl-game-company-line';

/** The headings that name the pacer's and the group's settings (#5057). */
const PACER_SETTINGS_ID = 'oyl-game-pacer-settings';
const GROUP_SETTINGS_ID = 'oyl-game-group-settings';

/** What the pacer's intensity box is described by (#5057). */
const PACER_HINT_ID = 'oyl-game-pacer-hint';

/** The group ride's speed box and size select (#3303), labelled by a `<label for>` as the boxes below are. */
const GROUP_SPEED_ID = 'oyl-game-group-speed';
const GROUP_SIZE_ID = 'oyl-game-group-size';
/** The rider's pull select (#3700), and what it is described by. */
const GROUP_PULL_ID = 'oyl-game-group-pull';
const GROUP_PULL_HINT_ID = 'oyl-game-group-pull-hint';
/** The group ride's kind select (#3420). */
const GROUP_KIND_ID = 'oyl-game-group-kind';
/** What the kind of ride chosen does: what the group's settings are described by. */
const GROUP_KIND_HINT_ID = 'oyl-game-group-kind-hint';
/** The coaching level select (#3422), labelled the same way. */
const GROUP_COACHING_ID = 'oyl-game-group-coaching';
/** What *Fade the coaching* is described by (#3422). */
const GROUP_FADE_HINT_ID = 'oyl-game-group-fade-hint';
const GROUP_SUGGEST_ID = 'oyl-game-group-suggest';

/** What the average is, over the route or each lap (#3447): what the speed box is described by. */
const GROUP_AVERAGE_ID = 'oyl-game-group-average';

/** The id of the line that says the group's plan is being made, which *Ride* is described by then (#3614). */
const GROUP_PLANNING_ID = 'oyl-game-group-planning';

/**
 * Whether to SAY that the group's plan is being made — #3614, the owner's
 * ruling of 2026-12-01: only once it has been in the making for
 * {@link GROUP_RIDE_PLANNING_DELAY_MS}, so a short route's plan, which lands
 * inside that, does not flash a sentence nobody can read. *Ride* is busy for
 * the whole of the making either way; this holds back the words alone.
 *
 * One wait for one stretch of planning: a newer change that supersedes the
 * solve under way keeps `planning` true, so the wait is not begun again and a
 * rider stepping the pace is told once. The plan landing ends the stretch,
 * and the next one waits afresh.
 */
function usePlanningSaid(planning: boolean): boolean {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!planning) return undefined;
    const timer = setTimeout(() => {
      setWaited(true);
    }, GROUP_RIDE_PLANNING_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setWaited(false);
    };
  }, [planning]);
  return planning && waited;
}

/** The line beside *Ride* that says the group's plan is being made (#3614): where and why is at its one use. */
function GroupPlanningLine(props: { readonly offer: GroupRideOffer }): JSX.Element {
  const { offer } = props;
  const said = usePlanningSaid(offer.asked.planning === true);
  return (
    <p
      id={GROUP_PLANNING_ID}
      role="status"
      className={
        offer.unavailable === undefined && offer.chosen
          ? 'oyl-chooser__planning oyl-chooser__planning--held'
          : 'oyl-chooser__planning'
      }
    >
      {said ? GROUP_RIDE_PLANNING_TEXT : ''}
    </p>
  );
}

/**
 * The three number boxes' ids — #994. Each box is labelled by a `<label for>`
 * now rather than by a label wrapped round it, because its − and + buttons sit
 * beside it (`design/Stepper.tsx`) and a button inside a label is read as part
 * of the box's name.
 */
const PACER_INTENSITY_ID = 'oyl-game-pacer-intensity';
const WIND_SPEED_ID = 'oyl-game-wind-speed';
const WIND_BEARING_ID = 'oyl-game-wind-bearing';

/**
 * What the chooser says under *Ride* about the ride being saved — #1221, #2381.
 *
 * ⚠️ **A game ride is saved only if the Ride screen's recording is running
 * under it** (`trainer-port.ts` §`GameTrainerPort.rideMovingSeconds`): the game
 * draws a ride and records none of its own. Since #2381 (the owner's ruling of
 * 2026-11-08) the press of *Ride* starts that recording wherever a ride
 * controller can (`GameTrainerPort.recordGameRide`), and *End ride* asks
 * whether to save or discard it (#2349). So the chooser says, in words,
 * before the press, that the press records — or, where nothing can record,
 * that this ride will not be saved.
 */
export interface RecordingOffer {
  /** Whether a ride is in progress — recording or paused — under the game. */
  readonly recorded: boolean;
  /**
   * Whether pressing *Ride* starts a recording: the port has
   * `GameTrainerPort.recordGameRide`. `false` where nothing can record (no
   * ride controller: Safari, Firefox, plain HTTP), and the line says so.
   */
  readonly records: boolean;
}

/**
 * A Delivery round, as the chooser offers it — #1818 (epic #1803, ADR 0059),
 * resting on the owner's ruling DL6: offered only with the realistic world
 * chosen, because its houses are the mapped houses a realistic town draws.
 *
 * ⚠️ **The chooser cannot know whether the route's towns draw enough houses.**
 * `stage-chooser-imports.test.ts` holds it to no renderer, no map and no
 * network, and the houses are planned from the corridor at the press. So it
 * offers the round wherever the world is the realistic one, and the ride
 * decides at the press: a route with fewer houses than the week's round rides
 * a shorter one, and one with fewer than `FEWEST_DELIVERY_HOUSES`, or with no
 * houses read, is an ordinary ride the HUD says is one
 * (`hud/delivery-announce.ts` §`oweNoRound`).
 *
 * Since #2294 it is TOLD what each route holds: `GameView` counts every saved
 * route's houses through `delivery/courses.ts` once the round is switched on
 * and hands the counts in as {@link DeliveryOffer.courses}, so this file still
 * imports no planner. A route counted short of a round cannot hold one; a
 * route counted enough is "up to" its count, and the press still decides.
 */
export interface DeliveryOffer {
  /** Whether the rider switched the round on. */
  readonly chosen: boolean;
  readonly onChoose: (value: boolean) => void;
  /**
   * The week this device has kept (`delivery/delivery-progress.ts`): its day
   * and how many houses are on today's round. Counts only (DL11).
   */
  readonly week: Pick<WeekProgress, 'day' | 'houses'>;
  /**
   * Each saved route's houses for a round, by route id — #2294, counted by
   * `GameView` through `delivery/courses.ts` once the round is switched on.
   * A route not in it is still being counted. `undefined` says nothing on
   * the cards: no corridor port, or the round not chosen.
   */
  readonly courses?: ReadonlyMap<string, DeliveryCourse> | undefined;
}

/**
 * What one route's count came to, as the chooser shows it — #2294,
 * `delivery/courses.ts` §`CourseCount`, restated here so this file imports no
 * planner (`stage-chooser-imports.test.ts`). `houses` is the most a round
 * from the start line could take there, a ceiling on the round itself.
 */
export type DeliveryCourse =
  | { readonly kind: 'counted'; readonly houses: number }
  | { readonly kind: 'unread'; readonly state: Exclude<CorridorState, { kind: 'ready' }> }
  | { readonly kind: 'failed' };

/**
 * A group ride, as the chooser offers it — #3303 (epic #3296, ADR 0101 D-1):
 * a choice beside the pacer, with an average speed and a group size. Not
 * offered on a built-in circuit, a level or the open world, where the chooser
 * says so and why ({@link COMPANY_TEXT}, #5057), and {@link unavailable} says
 * why where it is not offered for another reason.
 */
export interface GroupRideOffer {
  /** Whether the rider switched the group ride on. */
  readonly chosen: boolean;
  readonly onChoose: (value: boolean) => void;
  /** The average speed, as typed, in {@link speedUnit}. */
  readonly speed: string;
  readonly onSpeed: (value: string) => void;
  /** The label the speed box is in, from `units/format.ts`. */
  readonly speedUnit: string;
  /**
   * A speed to suggest, in {@link speedUnit}, from the rider's own recent
   * solo rides on this device — #3423 (`group-ride/choice.ts`
   * §`groupRideSuggested`). Shown beside the speed box with a press that puts
   * it there through {@link onSpeed}; it never changes the box by itself.
   * `undefined` suggests nothing.
   */
  readonly suggested?: string | undefined;
  /** How many bots ride in the line. */
  readonly bots: number;
  readonly onBots: (value: number) => void;
  /**
   * The rider's pull the ride starts at, seconds (#3700): one of
   * `group-ride/choice.ts` §`GROUP_PULL_SECONDS_CHOICES`. On a phone, where
   * the ride draws no control for it, this is how a rider chooses one.
   */
  readonly pull: number;
  readonly onPull: (value: number) => void;
  /** The kind of ride (#3420): no-drop unless the rider chose a drop ride. */
  readonly kind: GroupRideKind;
  readonly onKind: (value: GroupRideKind) => void;
  /** The coaching level chosen (#3422). */
  readonly coaching: CueLevel;
  readonly onCoaching: (value: CueLevel) => void;
  /** Whether *Fade the coaching* is on (#3422): offered for `learn` only, the one level that fades. */
  readonly fade: boolean;
  readonly onFade: (value: boolean) => void;
  /**
   * Whether the route chosen is a loop, whose average is each lap's rather
   * than the whole route's (#3447, `GROUP_RIDE_AVERAGE_TEXT`).
   */
  readonly loop: boolean;
  /** The group asked for on the chosen route, or why it cannot be made there. */
  readonly asked: GroupRideAsked;
  /**
   * Why a group ride is not offered now: a workout holding the trainer at a
   * set power, or the draft switched off (ADR 0101 D-1.5). A loop is offered
   * one (#3369). Present, the switch is disabled and described by its sentence
   * (`group-ride/choice.ts` §`GROUP_RIDE_UNAVAILABLE_TEXT`).
   */
  readonly unavailable: GroupRideUnavailable | undefined;
  /**
   * The first-ride walkthrough on the chosen route (#3425), or `undefined`
   * where the group can ride none there. @see GroupWalkthroughOffer
   */
  readonly walkthrough?: GroupWalkthroughOffer | undefined;
}

/**
 * The first-ride walkthrough, as the group ride's setup offers it — #3425:
 * one slow rotation, each step explained before it happens. Offered with
 * *Skip* until it is skipped or ridden to its end on this device, and from
 * the setup's own entry at any time. Never forced: *Ride* rides the group
 * chosen, as it always has.
 */
export interface GroupWalkthroughOffer {
  /** The walkthrough's group: three bots at its slow speed (`group-ride/choice.ts` §`groupWalkthroughChoice`). */
  readonly choice: GroupRideChoice;
  /** Whether it was skipped or ridden to its end on this device: then it is not offered unprompted. */
  readonly seen: boolean;
  /** The rider pressed *Skip*. */
  readonly onSkip: () => void;
}

/**
 * A lap race, as the chooser offers it — #1907 (epic #1894, ADR 0060): on a
 * LOOP route only, because a race is laps of one (D-11.1); on any other the
 * chooser says why in words and asks for no race. Offered in either world,
 * and since #1971 ridden in the one Settings chose.
 */
export interface LapRaceOffer {
  /** Whether the rider switched the race on. */
  readonly chosen: boolean;
  readonly onChoose: (value: boolean) => void;
  /** The race's laps, field, tier and items. */
  readonly choice: LapRaceChoice;
  readonly onChoice: (choice: LapRaceChoice) => void;
  /**
   * Whether any part of the assisted race setting is on, on this device
   * (#1905). The setting is changed in Settings; the chooser says which way
   * it stands and links there.
   */
  readonly assisted: boolean;
  /**
   * AI bots (#2710, ADR 0071 D-1, D-5): present only while the rider's
   * instance offers its own local model to them. Chosen in
   * {@link LapRaceChoice.aiBots}; ridden only once a consent names the
   * instance and its model's address, asked here and nowhere else.
   */
  readonly ai?: AiBotsOffer | undefined;
}

/** What the chooser offers of AI bots, from what the rider's instance last said (#2710). */
export interface AiBotsOffer {
  /** The instance a consent names, as it names itself. */
  readonly instance: string;
  /** Its local model's address now: what a consent names. */
  readonly modelAddress: string;
  /** Whether the rider's consent names that address now. */
  readonly consented: boolean;
  /** The rider agreed: record a consent naming {@link instance} and {@link modelAddress}. */
  readonly onConsent: () => void;
  /** Withdraw the rider's consent (ADR 0071 D-5.4). */
  readonly onWithdraw: () => void;
  /**
   * The last consent call could not reach the instance, or the hosted
   * sign-up held it until the rider's address is confirmed (#3983).
   */
  readonly problem: 'unreachable' | 'unconfirmed' | undefined;
  /**
   * #4004: the model is the AI service the project's hosted instance reaches
   * on its own key, and {@link modelAddress} is that service's origin.
   */
  readonly hosted?: true;
}

/**
 * The words of the AI bots option and its consent — #2710, ADR 0071 D-1.1 and
 * D-5.2: the consent names the endpoint, the rider's instance and its local
 * model's address, and says what is sent. ⚠️ **Draft wording for the owner's
 * approval with its screenshots** (D-1.1: *"The wording is #2710's, approved by
 * the owner"*).
 */
export const AI_BOTS_TEXT = {
  label: 'AI bots',
  hint:
    'Your instance’s own model picks the bots’ moves as the race goes. The bots keep their ' +
    'strength and tire as usual, and any move the model misses is ridden the usual way. ' +
    'Nothing in the race changes what your trainer is sent.',
  consentTitle: 'Agree to AI bots',
  consent: (instance: string, modelAddress: string): string =>
    `About once a second during the race, this device sends the race as it stands to your ` +
    `instance at ${instance}, and your instance asks its own model at ${modelAddress} for the bots’ ` +
    `moves. What is sent: each bot’s place, gaps, energy and move, and your place, who is just ` +
    `ahead of you, your gaps, whether you are drafting, and your watts per kilogram. No ` +
    `location, no names and no dates. Your instance keeps none of it. ` +
    `While the race runs, write-ups on your instance wait. You can withdraw this at any time.`,
  agree: 'Agree and race AI bots',
  notNow: 'Not now',
  consented: (instance: string, modelAddress: string): string =>
    `You agreed to your instance at ${instance} asking its model at ${modelAddress}.`,
  withdraw: 'Withdraw consent',
  problem: 'Your instance could not be reached. Try again when it is.',
  /**
   * #4004: on the project's hosted instance, where the model is an AI service
   * on the instance's own key. Approved by the owner on 2026-12-09, except
   * the clause on a request the safety checks flag (#4002), which waits.
   */
  hostedHint:
    'An AI service your instance reaches on its own key picks the bots’ moves as the race ' +
    'goes, within your monthly AI minutes. The bots keep their strength and tire as usual, and ' +
    'any move the model misses is ridden the usual way. Nothing in the race changes what your ' +
    'trainer is sent.',
  hostedConsent: (instance: string, service: string): string =>
    `About once a second during the race, this device sends the race as it stands to your ` +
    `instance at ${instance}, and your instance asks the AI service at ${service}, on your instance’s ` +
    `own key, for the bots’ moves. What is sent: each bot’s place, gaps, energy and move, and ` +
    `your place in the race, who is just ahead of you, your gaps, whether you are drafting, and ` +
    `your watts per kilogram. No location, no names and no dates. That service is not yours ` +
    `and not ours, and is asked to keep none of it, but may keep a request its safety checks ` +
    `flag. Your instance keeps none of it, but counts each minute of the race with a call ` +
    `against your monthly AI minutes; when they are used, or the instance’s AI budget for the ` +
    `month is, the bots race on their own. You can withdraw this at any time.`,
  hostedConsented: (instance: string, service: string): string =>
    `You agreed to your instance at ${instance} asking the AI service at ${service}.`,
} as const;

/**
 * The AI bots switch, and the consent it asks for — #2710. A race chosen with
 * it and no consent is the seeded race: the consent is asked here, on the
 * first race, and again after a withdrawal or a change of model address.
 *
 * #2868: chosen with the consent given, the race will be against AI bots, and
 * the line the standings used to carry for the whole race says so here,
 * worded as it was (`lap-race/choice.ts` §`AI_BOTS_RACE_TEXT`).
 */
function AiBotsControl(props: {
  readonly ai: AiBotsOffer;
  readonly chosen: boolean;
  readonly onChoose: (value: boolean) => void;
  readonly id: (part: string) => string;
}): JSX.Element {
  const { ai, chosen, id } = props;
  return (
    <div className="oyl-game__ai-bots tw:flex tw:flex-col tw:items-start tw:gap-xs">
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={chosen}
          aria-describedby={id('ai-hint')}
          onChange={(event) => {
            props.onChoose(event.target.checked);
          }}
        />
        {AI_BOTS_TEXT.label}
      </label>
      <p id={id('ai-hint')} className="tw:m-0">
        {ai.hosted === true ? AI_BOTS_TEXT.hostedHint : AI_BOTS_TEXT.hint}
      </p>
      {chosen && !ai.consented ? (
        <div
          role="group"
          aria-labelledby={id('ai-consent-title')}
          aria-describedby={id('ai-consent')}
          className="tw:flex tw:flex-col tw:items-start tw:gap-xs"
        >
          <p id={id('ai-consent-title')} className="tw:m-0">
            <strong>{AI_BOTS_TEXT.consentTitle}</strong>
          </p>
          <p id={id('ai-consent')} className="tw:m-0">
            {(ai.hosted === true ? AI_BOTS_TEXT.hostedConsent : AI_BOTS_TEXT.consent)(
              ai.instance,
              ai.modelAddress,
            )}
          </p>
          <button type="button" className="oyl-button" onClick={ai.onConsent}>
            {AI_BOTS_TEXT.agree}
          </button>
          <button
            type="button"
            className="oyl-button oyl-button--secondary"
            onClick={() => {
              props.onChoose(false);
            }}
          >
            {AI_BOTS_TEXT.notNow}
          </button>
        </div>
      ) : null}
      {ai.consented ? (
        <>
          <p className="tw:m-0">
            {(ai.hosted === true ? AI_BOTS_TEXT.hostedConsented : AI_BOTS_TEXT.consented)(
              ai.instance,
              ai.modelAddress,
            )}
          </p>
          <button
            type="button"
            className="oyl-button oyl-button--secondary"
            onClick={ai.onWithdraw}
          >
            {AI_BOTS_TEXT.withdraw}
          </button>
        </>
      ) : null}
      {chosen && ai.consented ? <p className="tw:m-0">{AI_BOTS_RACE_TEXT.racing}</p> : null}
      <p role="status" className="tw:m-0">
        {ai.problem === 'unreachable'
          ? AI_BOTS_TEXT.problem
          : ai.problem === 'unconfirmed'
            ? ACCOUNT_UNCONFIRMED_TEXT
            : ''}
      </p>
    </div>
  );
}

/**
 * The app's built-in lap-race circuits, as the chooser offers them — #2293,
 * ADR 0064. Each is a loop ridden **only as a solo lap race against bots**
 * (D-8.1): chosen, its loadout is the race's and nothing else (no ghost, no
 * pacer, no round, no preview), and *Ride* always starts a race. Offered only
 * beside a {@link LapRaceOffer}: a chooser with no race offers no circuit.
 */
export interface CircuitsOffer {
  /** Each circuit, its id in the `circuit:` namespace (`@onyourleft/store` §`circuitRouteId`). */
  readonly circuits: readonly RidableRoute[];
  /**
   * `map/basemap.ts` §`OSM_ATTRIBUTION`, handed in rather than imported,
   * because this file imports no map (`stage-chooser-imports.test.ts`).
   * Shown beside the circuits (D-5.1).
   */
  readonly credit: string;
}

/**
 * One card of the app's built-in preset routes on famous US roads — #4335,
 * [ADR 0112](../../../../docs/adr/0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md):
 * a whole route, or one of its trainer segments (D-3.2), ridden alone here
 * like one of the rider's own routes. A room may be made on one from the room
 * panel, by its id (#4590, ADR 0115, which supersedes D-8.1's room clause).
 */
export interface PresetCard {
  /** Its id in the `preset:` namespace (`@onyourleft/store` §`presetRouteId`). */
  readonly route: RidableRoute;
  /** The chooser's group: flat or rolling first, then climbs (D-10.4). */
  readonly group: 'flat-or-rolling' | 'climb';
  /** For a trainer segment, its whole route's id; `undefined` for a whole route. */
  readonly segmentOf?: string | undefined;
  /** The suggested first ride, offered first to a rider with no route of their own (D-10.3). */
  readonly suggested: boolean;
  /** Whether the realistic world is drawn at a steady 30 on it — #5006, `presets/presets.ts` §`STEADY_PRESETS`. */
  readonly steady: boolean;
}

/**
 * The built-in preset routes, as the chooser offers them — #4335, ADR 0112
 * D-8.1: wherever a rider picks a route for a solo ride, beside the rider's
 * own routes, in the order {@link presets} gives (flat or rolling first, then
 * climbs, each segment after its whole route).
 */
export interface PresetsOffer {
  readonly presets: readonly PresetCard[];
  /**
   * `map/basemap.ts` §`OSM_ATTRIBUTION`, handed in for {@link CircuitsOffer.credit}'s
   * reason. Shown beside the presets (D-5.1).
   */
  readonly credit: string;
}

/**
 * The preset the chooser offers first where the rider has no route of their
 * own: the one marked as the suggested first ride (D-10.3), else the first.
 * `GameView` asks it too, so the corridor read is the chosen card's.
 */
export function firstPreset(presets: readonly PresetCard[]): RidableRoute | undefined {
  return (presets.find((card) => card.suggested) ?? presets[0])?.route;
}

/**
 * The built-in Delivery level the setup was opened on — #2362, ADR 0065:
 * its card is among {@link RoutePickerProps.routes}, first, and this says
 * which one it is. It is never one of the rider's own routes, so the cards'
 * summary does not count it; the OpenStreetMap credit and the way to the
 * licence stand beside its card (D-6.5); and it rides in the realistic world
 * whatever Settings chose (the owner's ruling of 2026-11-08 on PR #2378).
 */
export interface LevelOffer {
  /** The level's card's route id, in the `level:` namespace. */
  readonly routeId: string;
  /** `map/basemap.ts` §`OSM_ATTRIBUTION`, handed in for {@link CircuitsOffer.credit}'s reason. */
  readonly credit: string;
  /**
   * The houses on the level's round, which its card says it holds once the
   * round is chosen, in either world: the level's own count, from its file,
   * never one of the rider's routes' counts (review of PR #2378, round 3).
   */
  readonly houses: number;
  /**
   * #2970: how many of {@link houses} get no parcel, the level's own count
   * (`catalogue.ts` §`LevelListing.noDelivery`), so the setup says the houses
   * the HUD will count as left.
   */
  readonly noDelivery: number;
  /**
   * #2578: the round's weather and light to choose, beside the round's
   * switch. `undefined` offers no choice.
   */
  readonly weather?: LevelWeatherOffer | undefined;
}

/**
 * The weather and light a level's round rides in, as the setup offers it —
 * #2578: the level's own (its file's, `own`), or clear, rain or dusk.
 */
export interface LevelWeatherOffer {
  readonly own: LevelSky;
  readonly chosen: LevelWeatherChoice;
  readonly onChoose: (choice: LevelWeatherChoice) => void;
}

/**
 * The words of the weather choice — #2578, for the owner's approval: the
 * project's own. The level's own names what it is, so a rider can tell
 * whether choosing it changes anything.
 */
export const LEVEL_WEATHER_TEXT = {
  legend: 'Weather',
  level: (own: LevelSky): string => `Level’s own: ${skyName(own)}`,
  clear: 'Clear',
  rain: 'Rain',
  dusk: 'Dusk',
  hint: 'In rain and at dusk a house’s marker shows only once you are close to it. The weather changes nothing your trainer is sent.',
} as const;

/** A weather and light in words: *"clear"*, *"rain"*, *"dusk"* or *"rain at dusk"*. */
function skyName(sky: LevelSky): string {
  if (sky.weather === 'rain') return sky.light === 'dusk' ? 'rain at dusk' : 'rain';
  return sky.light === 'dusk' ? 'dusk' : 'clear';
}

/** The weather choice's hint — #2578. One chooser a page, so a fixed id. */
export const LEVEL_WEATHER_HINT_ID = 'oyl-chooser-level-weather-hint';

/**
 * The rider-facing words of a built-in level in the setup — #2362, round 2,
 * for the owner's approval: the project's own, naming no place.
 */
export const LEVEL_SETUP_TEXT = {
  /** The notice's label, before its sentence. */
  worldLabel: 'Realistic world',
  /**
   * With the standard world chosen. In a browser the realistic set is not
   * precached (ADR 0026 D-7), so the press downloads it, as Settings warns;
   * inside the Android shell it ships in the app and nothing is downloaded.
   */
  world: (inShell: boolean): string =>
    inShell
      ? 'This round rides in the realistic world. Your choice in Settings stays as it is.'
      : 'This round rides in the realistic world. This browser downloads it when the ride starts, ' +
        `${REALISTIC_DOWNLOAD_SIZE_TEXT}, and does not keep it on this device for use offline. ` +
        'Your choice in Settings stays as it is.',
} as const;

/** The level's world notice — #2362. One chooser a page, so a fixed id. */
export const LEVEL_WORLD_ID = 'oyl-chooser-level-world';

/** Everything the chooser is handed. */
interface RoutePickerProps {
  readonly routes: readonly RidableRoute[] | undefined;
  /**
   * The route the rider chose — #940. `undefined`, or an id no longer in
   * {@link routes}, is the first route: a chooser always has one chosen, so
   * there is always exactly one *Ride* and it always names a route.
   */
  readonly picked: string | undefined;
  readonly onPick: (routeId: string) => void;
  /** The rider's units, for each card's distance and climb (#238). */
  readonly units: UnitSystem;
  readonly withGhost: boolean;
  readonly onGhost: (value: boolean) => void;
  /**
   * Whether to race another rider's ghost instead of the rider's own (#331).
   * Offered only where {@link riderGhostOffered}; absent, never drawn.
   */
  readonly withRiderGhost?: boolean | undefined;
  readonly onRiderGhost?: ((value: boolean) => void) | undefined;
  /** Whether this device can ask an instance for another rider's ghost (#331). */
  readonly riderGhostOffered?: boolean | undefined;
  /** Why the last press found no other rider's ghost, and so did not start (#331). */
  readonly riderGhostProblem?: string | undefined;
  readonly withPacer: boolean;
  /** `groupOffered`: whether the group's switch stood beside the pacer's, there to be turned. */
  readonly onPacer: (value: boolean, groupOffered: boolean) => void;
  readonly intensity: string;
  readonly onIntensity: (value: string) => void;
  readonly choice: PacerChoice;
  /**
   * The AI pacer — #2712, ADR 0072: offered only where this device's
   * instance can be sealed to. Absent, never drawn.
   */
  readonly aiPacer?: AiPacerControl | undefined;
  /**
   * Whether the rider takes a draft on this ride — #2967. Absent, never
   * drawn. @see DraftControl
   */
  readonly draft?: DraftOffer | undefined;
  readonly withWind: boolean;
  readonly onWind: (value: boolean) => void;
  readonly windSpeed: string;
  readonly onWindSpeed: (value: string) => void;
  readonly windFrom: string;
  readonly onWindFrom: (value: string) => void;
  readonly air: WindChoice;
  /** The label the speed box is in, from `units/format.ts`. @see WindControls */
  readonly windUnit: string;
  /**
   * What the rider is told about the road not reaching their trainer, if
   * anything — #362. `undefined` for a ready trainer and for no trainer at all.
   */
  readonly trainerNotice: string | undefined;
  /**
   * What pressing *Ride* will do to the trainer — #503. `undefined` unless the
   * route's hills will reach it. @see trainerRoadPromise
   */
  readonly trainerPromise: string | undefined;
  /**
   * Whether *Ride* has been pressed and the trainer has not yet answered the
   * request for control — #509. The picker says so in place of the promise,
   * and every *Ride* is marked unavailable. The refusal of a second press is
   * `GameView`'s own (§`startingRef`); this is only what the rider is told.
   */
  readonly asking: boolean;
  /**
   * The last release the trainer did not confirm — #372. `undefined` almost
   * always. @see GameTrainer.releaseFault
   */
  readonly releaseNotice: string | undefined;
  /**
   * Whether the ride about to be ridden is being RECORDED, and the way to
   * record it — #1221. `undefined` says nothing at all (a chooser with no
   * trainer port: a test, or a harness). @see RecordingOffer
   */
  readonly recording?: RecordingOffer | undefined;
  /** Where the rider's hands are — #365. @see RIDING_POSITIONS */
  readonly position: RidingPosition;
  readonly onPosition: (value: RidingPosition) => void;
  /** Whether this device chose the realistic world — #475. @see realisticWorldChosenText */
  readonly worldChosen: boolean;
  /**
   * What the chosen route's corridor came to — #1539. `undefined` draws no
   * line: no port, or nothing asked yet. @see CorridorLine
   */
  readonly corridor?: CorridorState | undefined;
  /**
   * A Delivery round to offer — #1818. Drawn only where {@link worldChosen}
   * (DL6), or on a built-in level, which rides in the realistic world
   * whatever Settings chose (#2362); `undefined` draws nothing. @see DeliveryOffer
   */
  readonly delivery?: DeliveryOffer | undefined;
  /** A group ride to offer — #3303. `undefined` draws nothing. @see GroupRideOffer */
  readonly groupRide?: GroupRideOffer | undefined;
  /** A lap race to offer — #1907. `undefined` draws nothing. @see LapRaceOffer */
  readonly lapRace?: LapRaceOffer | undefined;
  /**
   * The ride's light and weather — #3281. Not drawn on a built-in level or
   * with a Delivery round chosen, which ride in the round's own weather;
   * `undefined` draws nothing. @see RideSkyOffer
   */
  readonly sky?: RideSkyOffer | undefined;
  /**
   * The built-in circuits — #2293. Drawn only beside {@link lapRace};
   * `undefined`, or none, draws nothing. @see CircuitsOffer
   */
  readonly circuits?: CircuitsOffer | undefined;
  /**
   * The built-in preset routes — #4335. Offered beside the rider's own routes
   * for any solo ride; `undefined`, or none, draws nothing. @see PresetsOffer
   */
  readonly presets?: PresetsOffer | undefined;
  /** The built-in level among {@link routes} — #2362. `undefined`, none is. @see LevelOffer */
  readonly level?: LevelOffer | undefined;
  /**
   * *Preview without a trainer* — #1992, the owner's ruling on PR #2113: the
   * chosen route ridden by the simulated rider. `undefined` draws nothing.
   * @see PreviewControl
   */
  readonly onPreview?:
    ((route: RidableRoute, rider: SimulatedRider, position: RidingPosition) => void) | undefined;
  /**
   * #4008: why the last press of *Preview* handed the picker back without
   * riding — one of `simulated-rider.ts` §`PREVIEW_REFUSED` — said beside the
   * button.
   * `undefined` says nothing.
   */
  readonly previewRefused?: string | undefined;
  /**
   * #2579: the setup opened from Delivery's own course picker (the Games tab,
   * `shell/routes.ts` §`hrefForGamePlay`): Delivery's own setup, the chosen
   * course, its round and Ride, and none of the trainer game's route cards
   * and loadout. Only where a round is offered on the chosen course (the
   * realistic world, or a built-in level); anywhere else the whole setup.
   */
  readonly focus?: 'delivery' | undefined;
  /** #2579: the rider asked for the whole setup from Delivery's own. */
  readonly onAllOptions?: (() => void) | undefined;
  readonly onStart: (
    route: RidableRoute,
    ghost: boolean,
    pacer: BotPacerPlan | undefined,
    air: Wind | undefined,
    position: RidingPosition,
    /** #331: race another rider's ghost. Never with `ghost`: one ghost at a time. */
    riderGhost?: boolean,
    /** #1818: ride a Delivery round. Never without the realistic world (DL6). */
    delivery?: boolean,
    /** #1907: ride this lap race. A route that is not a loop rides none (the press decides). */
    lapRace?: LapRaceChoice,
    /** #3303: ride with this group. Never on a circuit, a level or the open world. */
    groupRide?: GroupRideChoice,
  ) => Promise<void>;
}

/**
 * The ride's light and weather, as the setup offers it — #3281: the device's
 * choice (`ride-sky.ts`) and the way to change it, which keeps it.
 */
export interface RideSkyOffer {
  readonly chosen: RideSkyChoice;
  readonly onChoose: (choice: RideSkyChoice) => void;
}

/**
 * The words of the light and weather choice — #3281, for the owner's
 * approval: the project's own.
 */
export const RIDE_SKY_TEXT = {
  legend: 'Light and weather',
  clear: 'Clear',
  overcast: 'Overcast',
  rain: 'Rain',
  dusk: 'Dusk',
  surprise: 'Surprise me',
  hint: 'Changes only how the ride looks. Nothing is looked up, and your trainer is not affected.',
} as const satisfies Record<RideSkyChoice | 'legend' | 'hint', string>;

/** The light and weather choice's hint — #3281. One chooser a page, so a fixed id. */
export const RIDE_SKY_HINT_ID = 'oyl-chooser-ride-sky-hint';

/**
 * A route's length, at the scale a route is discussed in. The Routes screen's
 * own rule (`views/RoutesView.tsx` §`routeLength`), through the one place a
 * number becomes a unit.
 */
function routeLength(distance: Metres, units: UnitSystem): string {
  return measurementText(formatDistance(distance, units));
}

/** A route's climb, at the small scale — a kilometre would erase it. */
function routeClimb(climb: number, units: UnitSystem): string {
  return measurementText(formatSmallDistance(climb, units));
}

/**
 * The steepest climb on a route, in whole per cent — #1011.
 *
 * Read off `RouteProfile.grades`, which is the gradient the trainer is sent
 * (#89's three windows, so one bad elevation reading is not a 40 % wall), and
 * the CLIMB only: "the hardest gradient" a rider asks about before a ride is
 * the one they have to push up. A route that only falls is `0`.
 */
export function steepestClimbPercent(profile: RouteProfile): number {
  let steepest = 0;
  for (const grade of profile.grades) {
    if (grade > steepest) {
      steepest = grade;
    }
  }
  return Math.round(steepest);
}

/**
 * Whether a route is anywhere steeper, up or down, than a trainer is ever
 * sent — 2026-12-15. The rider still sees and rides the route's own grade;
 * the trainer holds at `MAX_SIMULATED_GRADE_PERCENT`, so the tile says so
 * before the ride rather than leaving the rider to find it on the hill.
 */
function steeperThanTheTrainerHolds(profile: RouteProfile): boolean {
  return profile.grades.some((grade) => Math.abs(grade) > MAX_SIMULATED_GRADE_PERCENT);
}

/**
 * What the tile adds for a route steeper than a trainer is sent — 2026-12-15.
 * ⚠️ **Draft wording for the owner.**
 */
export const TRAINER_HOLDS_AT_THE_CEILING = `the trainer holds at ${String(MAX_SIMULATED_GRADE_PERCENT)}%`;

/**
 * What a tile says about its route, in words: the drawing above it says
 * nothing more. Distance, climb and — since #1011 — the steepest gradient;
 * and since 2026-12-15, for a route steeper anywhere than a trainer is sent,
 * that the trainer holds at that ceiling.
 */
export function routeFacts(profile: RouteProfile, units: UnitSystem): string {
  const facts = `${routeLength(profile.totalDistance, units)} · climb ${routeClimb(profile.totalAscent, units)} · steepest ${String(steepestClimbPercent(profile))}%`;
  return steeperThanTheTrainerHolds(profile) ? `${facts} · ${TRAINER_HOLDS_AT_THE_CEILING}` : facts;
}

/** Choosing a route, whether to race yourself on it, and whether to be paced. */
export function RoutePicker(props: RoutePickerProps): JSX.Element {
  const ids = useId();
  const companySettingsRef = useRef<HTMLDivElement>(null);
  /** What the last press turned off for what it turned on (#5057). @see CompanyControl */
  const [replacement, setReplacement] = useState<Replacement | undefined>(undefined);
  if (props.routes === undefined) {
    return <p>Loading your routes…</p>;
  }
  // #2293: the circuits are a lap race's courses, so they come with one or not at all.
  // #2362: and none while a built-in level's card is chosen, which is
  // Delivery's; a saved route chosen on the same setup offers them as any
  // setup does (review of PR #2378, rounds 3 and 4).
  const levelChosen = levelCardChosen(props.level?.routeId, props.picked, [
    ...props.routes,
    ...(props.circuits?.circuits ?? []),
    ...(props.presets?.presets ?? []).map((card) => card.route),
  ]);
  const circuits =
    props.lapRace === undefined || props.circuits === undefined || levelChosen
      ? []
      : props.circuits.circuits;
  // #4335: the presets beside the rider's own routes, and none while a level's
  // card is chosen, for the circuits' reason. With no route of the rider's own,
  // the suggested first ride is the card chosen first (ADR 0112 D-10.3).
  const presets = props.presets === undefined || levelChosen ? [] : props.presets.presets;
  const presetRoutes = presets.map((card) => card.route);
  const first = props.routes[0] ?? firstPreset(presets) ?? circuits[0];
  if (first === undefined) {
    // ⚠️ #232's second criterion: an empty picker says **how a route gets
    // here**, not only that there are none. The sentence it used to carry named
    // one of the two ways and named neither screen as a link — and it did not
    // mention the thing a rider who has already tried has most likely done,
    // which is to import the course on the Files screen and get a ride. The
    // wording is a constant in `routes/two-importers.ts` so this screen, the
    // Files screen and the Routes screen cannot drift apart.
    return (
      <div className="oyl-game__picker">
        {/*
          #668: both next steps are actions, so both are drawn as buttons
          rather than links in sentences. Importing is the primary — it is
          the one a rider with a course from a planner, the common case, takes
          — and since #943 it is the empty state's one action, with drawing a
          route stepping down beneath it.
        */}
        <EmptyState
          art="road"
          seed={5}
          heading="Choose a route"
          level={2}
          action={
            <ButtonLink href={hrefFor(routeById('routes'))}>
              Import a route file on the Routes screen
            </ButtonLink>
          }
          note="— a course from a route planner, read on this device."
        >
          <p>{NO_ROUTES_YET}</p>
        </EmptyState>
        <p>
          <ButtonLink variant="secondary" href={hrefFor(ROUTE_BUILDER_ROUTE)}>
            Draw one on this device
          </ButtonLink>{' '}
          — place waypoints on a map or from a list, and save the route here.
        </p>
      </div>
    );
  }

  // ⚠️ The ride control is BLOCKED rather than silently dropping the pacer.
  // Starting a ride that quietly has no bot in it, because the number in the box
  // could not make one, is the same defect #237 is about arriving from the other
  // side — and this time the rider would have asked for it.
  // ⚠️ **Either refusal blocks the ride**, and the button describes whichever
  // ones are live. A wind the numbers could not make would otherwise start a
  // ride in still air after the rider had asked for a gale — #237's defect
  // arriving from the side the rider can see, which is what the pacer control
  // already refuses for its own box.
  const chosen =
    [...props.routes, ...presetRoutes, ...circuits].find((route) => route.id === props.picked) ??
    first;
  // #2293: a built-in circuit is raced, and only raced (ADR 0064 D-8.1).
  const onCircuit = circuits.includes(chosen);
  // #4335, ADR 0112 D-8: a preset is ridden alone, as the rider's own route
  // is, with the pacer, the ghost's switch, the wind and, on a loop, the race;
  // but it is not the rider's route, so no other rider's ghost, no preview
  // and no Delivery round. ⚠️ Since #5057 a group too: ADR 0101 D-1.1 has it
  // on any route the rider can ride, and ADR 0112 D-8.1 has a preset in every
  // solo mode that takes a rider's route. Its road is as fixed as theirs.
  const onPreset = presetRoutes.includes(chosen);
  // #2990: the open-world card is ridden alone (`GameView` §`start`, #2982):
  // no ghost, pacer, round or race is offered on it, and nor is a preview,
  // which plays a saved route.
  const onOpenWorld = isOpenWorldRouteId(chosen.id);
  const windRefused = props.air.problem !== undefined;
  const headingId = `${ids}-heading`;
  // #2362: a built-in level is chosen, which rides in the realistic world
  // whatever Settings chose; and the rider's own routes, without it.
  const levelId = props.level?.routeId;
  const onLevel = levelId !== undefined && chosen.id === levelId;
  // #2362: a press on a built-in level is always a Delivery round, so no race is offered on one.
  const raceOffered = props.lapRace !== undefined && !onLevel && !onOpenWorld;
  /** Whether *Ride* rides a lap race: every circuit, and a loop with the race's switch on. */
  const racing = raceOffered && chosen.profile.loop && (onCircuit || props.lapRace.chosen);
  // #3303, ADR 0101 D-1: a group ride is offered on a route whose road is
  // fixed for the group's plan: the rider's own, and since #5057 a preset. A
  // group the setup cannot make blocks the ride as a pacer's does: a ride that
  // quietly had no group in it would be #237's defect again.
  // #5057: where it is not offered, the chooser says so and why.
  const companyMissing = onCircuit
    ? 'circuit'
    : onOpenWorld
      ? 'open-world'
      : onLevel
        ? 'level'
        : undefined;
  const groupRide = companyMissing === undefined ? props.groupRide : undefined;
  const pacerOn = !onCircuit && !onOpenWorld && props.withPacer;
  // A pacer's box can refuse only a ride the pacer is in: none on a circuit or
  // in the open world, and none in a lap race (#1971), which says so (#5057).
  const pacerRides = pacerOn && !racing;
  const pacerRefused = pacerRides && props.choice.problem !== undefined;
  const groupOn = groupRide?.unavailable === undefined && groupRide?.chosen === true;
  const groupRefused = groupRide?.asked.problem !== undefined;
  // #3614: the group's plan is being made. *Ride* is busy, described by the
  // line that says so, and a press is ignored until the plan is known: a ride
  // started now would have no group in it, or would stop to solve one.
  const groupPlanning = groupRide?.asked.planning === true;
  const refused = pacerRefused || windRefused || groupRefused;
  const describedBy =
    [
      pacerRefused ? PACER_PROBLEM_ID : undefined,
      windRefused ? WIND_PROBLEM_ID : undefined,
      groupRefused ? GROUP_PROBLEM_ID : undefined,
      groupPlanning ? GROUP_PLANNING_ID : undefined,
    ]
      .filter((id) => id !== undefined)
      .join(' ') || undefined;
  const ownRoutes = props.routes.filter((route) => route.id !== levelId);
  // #1818: offered with the realistic world only (DL6), so asked for only
  // then, or on a built-in level, which rides in it for that ride (#2362).
  // #4335: and never on a preset (`onPreset`).
  const deliveryOffer = onPreset
    ? undefined
    : props.worldChosen || onLevel
      ? props.delivery
      : undefined;
  /** The game this ride is, where it is one: a race and a round turn each other off. */
  const game: CompanyGame | undefined = racing
    ? 'lap-race'
    : deliveryOffer?.chosen === true
      ? 'round'
      : undefined;
  // #5057: a press is about the road it was made on, so another road forgets it.
  if (replacement !== undefined && replacement.route !== chosen.id) setReplacement(undefined);
  /** A game's switch pressed: it turns the group off, and the line under the group's switch says so. */
  const chooseGame = (by: CompanyGame, value: boolean, choose: (value: boolean) => void): void => {
    setReplacement((last) =>
      value && groupOn
        ? { by, said: COMPANY_TEXT.gameReplacedGroup[by], route: chosen.id }
        : // A pacer on in the group's place still is; what a game did is over.
          last?.by === 'pacer'
          ? last
          : undefined,
    );
    choose(value);
  };
  /**
   * A ride on a route that is not a built-in circuit, with `group`: *Ride*'s
   * own press, and the first-ride walkthrough's (#3425), which is the same
   * ride with the walkthrough's group.
   */
  const startOwn = (group: GroupRideChoice | undefined): void => {
    // #331: another rider's ghost REPLACES the rider's own — one
    // ghost at a time (ADR 0021 D-4.1) — so the two are never both
    // sent as true.
    const riderGhost =
      !onPreset && props.riderGhostOffered === true && props.withRiderGhost === true;
    void props.onStart(
      chosen,
      !riderGhost && props.withGhost && chosen.attempts > 0,
      props.choice.plan,
      props.air.wind,
      props.position,
      riderGhost,
      deliveryOffer?.chosen === true,
      // #1907: the race switched on. The press decides on the
      // route: one that is not a loop rides no race (`GameView`).
      props.lapRace?.chosen === true ? props.lapRace.choice : undefined,
      group,
    );
  };
  // #2294: every card says what its route holds for a round, once one is chosen.
  const courses =
    deliveryOffer?.chosen === true && deliveryOffer.courses !== undefined
      ? { courses: deliveryOffer.courses, week: deliveryOffer.week }
      : undefined;
  // #2362: and a level's card its own round's houses, in either world, from
  // the level's own count and never the saved routes' counting.
  const levelCourse: DeliveryCourse | undefined =
    deliveryOffer?.chosen === true && props.level !== undefined
      ? { kind: 'counted', houses: props.level.houses }
      : undefined;
  const courseOf = (route: RidableRoute): CourseLine | undefined => {
    if (route.id === levelId) {
      if (levelCourse === undefined || props.level === undefined) return undefined;
      // #2970: a level's round is its own houses, whatever the week holds, said as
      // the setup says them below: never the week's smaller count, never "up to".
      const line = deliveryCourseLine(levelCourse, { houses: props.level.houses });
      return line.holds === true
        ? { ...line, text: `Delivery: ${levelHousesText(props.level)}` }
        : line;
    }
    return courses === undefined
      ? undefined
      : deliveryCourseLine(courses.courses.get(route.id), courses.week);
  };
  // #372: about the machine under the rider now rather than the road they are
  // about to choose. Kept (#1086): trainer-control text is never tucked away,
  // and the mark is what holds that. ⚠️ Apart from `notices` since #5057,
  // because it stays ahead of EVERY control here, the pacer's and the group's
  // switches included (`controls-first.browser.spec.ts` §"#1133").
  const released =
    props.releaseNotice === undefined ? undefined : (
      <StatusMessage key="release" tone="danger" label="Not released" live kept>
        {props.releaseNotice}
      </StatusMessage>
    );
  const notices = [
    props.worldChosen ? (
      // #475, and since #1011 ONE compact line rather than a box: which world,
      // and the way back to the choice, with D-7's offline fallback one press
      // away. FIRST, because it is about the world rather than the machine,
      // and #503's promise has to be the last thing before Ride.
      // @see RealisticWorldLine
      <RealisticWorldLine key="world" />
    ) : onLevel ? (
      // #2362: the level's world, for this ride only, and Settings untouched.
      // The app's own info notice (round 3 of PR #2378's review), not the
      // realistic world's compact line, which is about a Settings choice.
      <StatusMessage
        key="world"
        id={LEVEL_WORLD_ID}
        tone="info"
        label={LEVEL_SETUP_TEXT.worldLabel}
      >
        {LEVEL_SETUP_TEXT.world(isNativeShell(platformCapacitor()))}
      </StatusMessage>
    ) : undefined,
    props.corridor === undefined ? undefined : (
      // #1539: towns from map data, in one line that names no place — beside
      // the world line, because it is about the world.
      <CorridorLine key="corridor" state={props.corridor} />
    ),
    props.trainerNotice === undefined ? undefined : (
      // ⚠️ **Before the ride rather than only during it**, because a rider
      // who can end a workout, or choose to ride without resistance, can only
      // do so before they start. It does not block the ride: a rider who
      // wants to ride a route with no resistance is allowed to, and #362's
      // criterion is that they are told, not that they are stopped. Since
      // #503 `no-control` is not one of these — the press asks.
      <StatusMessage key="trainer" tone="warning" label="The road will not reach your trainer">
        {props.trainerNotice}
      </StatusMessage>
    ),
    props.asking ? (
      // #509: the press has asked, and the machine has up to the FTMS
      // procedure's timeout to answer. Said here, in the promise's place,
      // and `live` because it is a change the rider caused.
      <StatusMessage key="asking" tone="info" label="Your trainer" live>
        Asking your trainer for control. The ride starts when it answers.
      </StatusMessage>
    ) : props.trainerPromise === undefined ? undefined : (
      // ⚠️ #503: **the sentence that makes the Ride press the rider's
      // decision** rather than the screen's. LAST of the notices since
      // #1011, so it is straight before the button: a rider reads that the
      // trainer will follow the hills, and the next thing is the press that
      // asks it for control. Not `live`: nothing changed, it is simply what
      // this screen says.
      <StatusMessage key="promise" tone="info" label="Your trainer">
        {props.trainerPromise}
      </StatusMessage>
    ),
  ].filter((each) => each !== undefined);
  const raceOffer = raceOffered ? props.lapRace : undefined;
  const lapRace =
    raceOffer === undefined ? undefined : (
      <LapRaceControl
        offer={{
          ...raceOffer,
          onChoose: (value) => {
            chooseGame('lap-race', value, raceOffer.onChoose);
          },
        }}
        route={chosen}
        builtIn={onCircuit}
        idPrefix={ids}
      />
    );
  // #3647: *Preview without a trainer* plays a saved route, so not a circuit or the open world.
  const preview =
    props.onPreview === undefined || onCircuit || onOpenWorld || onPreset ? null : (
      <PreviewControl
        route={chosen}
        asking={props.asking}
        refused={props.previewRefused}
        onPreview={(rider) => {
          props.onPreview?.(chosen, rider, props.position);
        }}
        idPrefix={ids}
      />
    );
  /**
   * #3647: how many of Advanced's settings are not at their default, read off
   * the PROPS — what the ride is started with — and never off what the
   * disclosure remembers. The preview is a tool, not a setting: never counted.
   */
  const advancedChanged =
    (props.position === DEFAULT_RIDING_POSITION ? 0 : 1) + (props.withWind ? 1 : 0);
  // #2579: Delivery's own setup — the course, its round and Ride — where the
  // rider came from Delivery's course picker and a round is offered here.
  if (props.focus === 'delivery' && deliveryOffer !== undefined && !onCircuit && !onOpenWorld) {
    return (
      <DeliverySetup
        notices={released === undefined ? notices : [released, ...notices]}
        route={chosen}
        units={props.units}
        course={courseOf(chosen)}
        week={deliveryOffer.week}
        onLevel={onLevel}
        // ADR 0065 D-6.5: a level's credit beside it, here as on its card.
        levelCredit={onLevel ? props.level?.credit : undefined}
        // #2578: a level's weather is chosen here too, not only on the whole setup.
        levelWeather={onLevel ? props.level?.weather : undefined}
        asking={props.asking}
        recording={props.recording}
        onRide={() => {
          // A Delivery round and nothing else: no ghost, no pacer and no
          // wind, which this setup does not offer, in the position chosen.
          void props.onStart(
            chosen,
            false,
            undefined,
            undefined,
            props.position,
            false,
            true,
            undefined,
          );
        }}
        onAllOptions={props.onAllOptions}
        preview={
          props.onPreview === undefined ? undefined : (
            <PreviewControl
              route={chosen}
              asking={props.asking}
              refused={props.previewRefused}
              onPreview={(rider) => {
                props.onPreview?.(chosen, rider, props.position);
              }}
              idPrefix={ids}
            />
          )
        }
      />
    );
  }
  return (
    <div className="oyl-game__picker oyl-chooser">
      {/*
        ⚠️ **Every standing notice, and then Ride, come FIRST — in the flow,
        before the cards and the loadout, and nothing here is pinned** (#940's
        two reviews). A rider reads #503's promise before the one control that
        asks the trainer for control, on any screen and at any scroll: Ride is
        below the notices on the page, and nothing can cover them. Ride's name
        is the chosen route's, so it can stand before the cards: choosing a
        card renames it in place. They come before the "Choose a route"
        heading, which names the cards' radio group and is about the cards; on
        a phone held sideways that heading's 30 px is what lets Ride stand on
        the screen at the top of the page.
      */}
      <div className="oyl-chooser__lead tw:mb-md">
        {/*
          #5057: who the rider rides with, before anything else but a trainer
          that was not released, so a rider sees both before *Ride* on every
          screen. Above the other notices and not between them and Ride:
          #503's promise stays the last thing read.
        */}
        {released === undefined ? undefined : (
          <div className="oyl-chooser__notices">{released}</div>
        )}
        <CompanyControl
          missing={companyMissing}
          pacerOn={pacerOn}
          onPacer={props.onPacer}
          group={groupRide}
          game={game}
          replacement={replacement}
          onReplace={(by, said) => {
            setReplacement(said === undefined ? undefined : { by, said, route: chosen.id });
          }}
        />
        {notices.length === 0 ? undefined : <div className="oyl-chooser__notices">{notices}</div>}
        <div className="oyl-chooser__go">
          {/*
            ⚠️ **`aria-disabled`, deliberately, and not the `disabled`
            attribute** — #255's second defect. The attribute removes the
            button from the tab order, so a rider who slips a decimal point
            tabs from the intensity box straight past it to whatever follows,
            with no indication that the control they were heading for exists
            at all. `aria-disabled` keeps the button reachable and announced as
            unavailable, and {@link PACER_PROBLEM_ID} tells it *why* — so the
            control that is blocked says it is blocked, rather than only the
            field that blocked it.

            The refusal itself is unchanged: `onStart` is not called. A
            guard in the handler is what enforces that now, because
            `aria-disabled` is a promise to a screen reader and nothing
            whatever to a click.
          */}
          <Button
            size="ride"
            // #509: unavailable while the trainer is being asked, as well
            // as while a box refuses. The click is not guarded on `asking`
            // here — `GameView` §`startingRef` refuses it, so the refusal
            // holds for a press that lands before this re-renders.
            // #3614: and busy while the group's plan is being made.
            unavailable={refused || props.asking || groupPlanning}
            busy={groupPlanning}
            describedBy={describedBy}
            onClick={() => {
              if (refused || groupPlanning) {
                return;
              }
              if (onCircuit) {
                // #2293, ADR 0064 D-8.1: a built-in circuit is a solo race
                // against bots and nothing else — no ghost (it has no
                // attempts and is never one of the rider's routes), no pacer
                // (the race's bots are the field), no round, and the race
                // whether or not its switch was ever shown.
                void props.onStart(
                  chosen,
                  false,
                  undefined,
                  props.air.wind,
                  props.position,
                  false,
                  false,
                  props.lapRace?.choice,
                );
                return;
              }
              // #3303: the group asked for, as the setup made it.
              startOwn(groupRide?.asked.ride);
            }}
          >
            {/*
              ⚠️ ONE line, ending in an ellipsis when the route's name is
              longer than the screen is wide (`theme.css`
              §`.oyl-chooser__ride-label`): a name may be
              `routes/save.ts` §`MAXIMUM_ROUTE_NAME_LENGTH` characters, and
              wrapped it made Ride five lines tall. The text is all still in
              the button, so its accessible name is the whole name and what is
              visible is a prefix of it (WCAG 2.2 SC 2.5.3); the chosen card,
              just below, shows the name in full.
            */}
            <span className="oyl-chooser__ride-label">Ride {chosen.name}</span>
          </Button>
        </div>
        {/*
          #1221: straight UNDER Ride rather than among the notices above it.
          It is read with the press it qualifies, and it does not move Ride
          down: #940 holds Ride on the screen at the top with the notices it
          has, and a rider with no recording running — most riders, at this
          screen — would otherwise have one more above it on every phone.
        */}
        {/*
          #3614, the owner's rulings of 2026-12-01: the app says when the
          group's plan is being made, BESIDE *Ride* — the control that waits
          for it — straight after it in the reading order and under it on the
          screen, so it moves nothing #940 measures above. Its words wait
          `GROUP_RIDE_PLANNING_DELAY_MS` (`usePlanningSaid`).

          ⚠️ A live region that is THERE before it has words in it: one that
          arrives with its words is not announced. So it is mounted wherever
          the group's control is, with the switch off too (the PR's review:
          under the switch's own `on` it arrived with the first plan's words,
          and the switch being turned on was the one change said to nobody).
          Polite, so it does not interrupt, and empty once the plan is known.
          *Ride* is described by it while the plan is being made.

          With the switch on it holds a line's height whether or not it has
          words (`theme.css` §`.oyl-chooser__planning`), so the words coming
          and going move no control under a rider who is stepping the pace.
        */}
        {groupRide === undefined ? null : <GroupPlanningLine offer={groupRide} />}
        {/*
          #5057: the switches are above *Ride* and their settings are in *Your
          ride*, which on a phone is under every route card. So with one on,
          what refuses it and the way to its settings are here, under *Ride*,
          where they move nothing #940 measures. Not for a pacer a lap race
          leaves out: nothing about it is in that ride. `theme.css` draws none of it
          where the loadout stands beside the cards.
        */}
        {pacerRides || groupOn ? (
          <div className="oyl-chooser__to-settings">
            {pacerRefused || groupRefused ? (
              <p className="oyl-game__problem tw:m-0">
                {groupOn ? groupRide.asked.problem : props.choice.problem}
              </p>
            ) : null}
            <Button
              variant="secondary"
              onClick={() => {
                // Focus first, for the keyboard and a screen reader; then its top at the top.
                companySettingsRef.current?.focus({ preventScroll: true });
                companySettingsRef.current?.scrollIntoView({ block: 'start' });
              }}
            >
              {groupOn ? COMPANY_TEXT.groupSettings : COMPANY_TEXT.pacerSettings}
            </Button>
          </div>
        ) : null}
        {props.recording === undefined ? undefined : <RecordingLine offer={props.recording} />}
      </div>
      <h2 id={headingId}>Choose a route</h2>
      <RouteCards
        summary={
          // #2362: the rider's own routes only; a built-in level is not one of them.
          courses === undefined || ownRoutes.length === 0 ? undefined : (
            <CoursesLine routes={ownRoutes} courses={courses.courses} week={courses.week} />
          )
        }
        routes={props.routes}
        chosen={chosen}
        onPick={props.onPick}
        units={props.units}
        labelledBy={headingId}
        idPrefix={ids}
        level={props.level}
        course={courseOf}
        presets={
          presets.length === 0 || props.presets === undefined ? undefined : (
            <PresetCards
              presets={presets}
              credit={props.presets.credit}
              noRoutes={props.routes.length === 0}
              chosen={chosen}
              onPick={props.onPick}
              units={props.units}
              idPrefix={ids}
            />
          )
        }
        circuits={
          circuits.length === 0 || props.circuits === undefined ? undefined : (
            <CircuitCards
              circuits={circuits}
              credit={props.circuits.credit}
              // #4335: with presets offered, they are what a rider with no
              // routes is pointed at first, and say how to import one.
              noRoutes={props.routes.length === 0 && presets.length === 0}
              chosen={chosen}
              onPick={props.onPick}
              units={props.units}
              idPrefix={ids}
            />
          )
        }
      />
      <div className="oyl-chooser__loadout tw:relative tw:mb-md tw:bg-surface-raised tw:rounded-card">
        <h3 className="oyl-chooser__loadout-title tw:mt-0">Your ride</h3>
        {/* #3647: the bot paragraph is behind the ⓘ while the race's pace chips are on the panel. */}
        <LoadoutHelp lapRace={racing} />
        {/*
          #1970: on a loop the race comes FIRST in the loadout, so on a
          1280×800 tablet its switch is on the screen under Ride without a
          scroll (`pre-ride.browser.spec.ts` §"#1970"); last, it was under the
          pacer, the position and the wind, and below the fold. On any other
          route its one line saying why there is no race stays last, under
          every control a rider can use.
        */}
        {lapRace === undefined || !chosen.profile.loop ? null : lapRace}
        {/*
          #2293: a built-in circuit's loadout is the race's, the position and
          the wind. No ghost (a circuit has no attempts), no other rider's
          ghost, no pacer and no round (ADR 0064 D-8.1).
        */}
        {/*
          #2990: the open-world card's loadout is the position and the wind,
          and a line saying why there is nothing else, first, where a rider
          looking for the pacer would look.
        */}
        {onOpenWorld ? <p className="tw:mt-0">{OPEN_WORLD_ALONE_TEXT}</p> : null}
        {/*
          #5057: what the pacer or the group rides at, whichever is on, ahead
          of the switches a rider may leave alone. No pacer's in a lap race,
          which is ridden without it: its number is kept, and refuses nothing.
        */}
        {pacerRides ? (
          <PacerSettings
            settingsRef={companySettingsRef}
            intensity={props.intensity}
            onIntensity={props.onIntensity}
            problem={props.choice.problem}
            aiPacer={props.aiPacer}
          />
        ) : null}
        {groupOn ? (
          <GroupRideSettings
            settingsRef={companySettingsRef}
            offer={groupRide}
            starting={refused || props.asking}
            describedBy={describedBy}
            onWalkthrough={(choice) => {
              // #3425: the walkthrough is a ride of the group, started as *Ride* starts one.
              if (!refused) startOwn(choice);
            }}
          />
        ) : null}
        {onCircuit || onOpenWorld ? null : (
          <GhostControl route={chosen} withGhost={props.withGhost} onGhost={props.onGhost} />
        )}
        {!onCircuit &&
        !onOpenWorld &&
        !onPreset &&
        props.riderGhostOffered === true &&
        props.onRiderGhost !== undefined ? (
          <RiderGhostControl
            withRiderGhost={props.withRiderGhost === true}
            onRiderGhost={props.onRiderGhost}
            problem={props.riderGhostProblem}
          />
        ) : null}
        {props.draft === undefined || onOpenWorld ? null : <DraftControl offer={props.draft} />}
        {/*
          #3281: the ride's light and weather, on every card but a level's,
          and not while a Delivery round is chosen: a round rides in its own.
          #3647: it stays out of Advanced, straight before the Delivery switch.
        */}
        {props.sky === undefined || onLevel || deliveryOffer?.chosen === true ? null : (
          <RideSkyControl offer={props.sky} />
        )}
        {deliveryOffer === undefined || onCircuit || onOpenWorld ? null : (
          <DeliveryControl
            offer={{
              ...deliveryOffer,
              onChoose: (value) => {
                chooseGame('round', value, deliveryOffer.onChoose);
              },
            }}
            onLevel={onLevel}
            level={onLevel ? props.level : undefined}
            // #2294: said beside the switch too, for the route chosen.
            chosenCourse={courseOf(chosen)}
          />
        )}
        {/* #2578: on a level, the round's weather, under its switch. */}
        {!onLevel || props.level?.weather === undefined ? null : (
          <LevelWeatherControl offer={props.level.weather} />
        )}
        {lapRace === undefined || chosen.profile.loop ? null : lapRace}
        {/*
          #3647: what most riders never change, LAST in the panel and behind
          one remembered row, so what says what kind of ride this is stays on
          the first screen. Nothing in it is a default changed by hiding it:
          the summary counts what is not at its default, and a wind the setup
          cannot use, which refuses Ride, holds it open so its reason shows.
          ⚠️ No sentence about what the trainer is sent goes in here
          (`AdvancedOptions` §"Where it may go"); the preview's own "nothing
          paired" sentence is beside the control it describes.
        */}
        <AdvancedOptions
          id="pre-ride"
          contains={
            preview === null
              ? 'riding position and wind'
              : 'riding position, wind and a preview with no trainer'
          }
          changed={advancedChanged}
          forceOpen={windRefused || props.previewRefused !== undefined}
        >
          <PositionControl position={props.position} onPosition={props.onPosition} />
          <WindControls
            withWind={props.withWind}
            onWind={props.onWind}
            speed={props.windSpeed}
            onSpeed={props.onWindSpeed}
            fromBearing={props.windFrom}
            onFromBearing={props.onWindFrom}
            speedUnit={props.windUnit}
            problem={props.air.problem}
            field={props.air.field}
          />
          {preview}
        </AdvancedOptions>
      </div>
    </div>
  );
}

/**
 * The rider-facing words of Delivery's own setup — #2579, for the owner's
 * approval: the project's own (DL1).
 */
export const DELIVERY_SETUP_TEXT = {
  heading: 'Your Delivery round',
  otherCourse: 'Choose another course',
  allOptions: 'All ride options',
  allOptionsHint:
    'Ride with a pacer, a ghost, wind or another route: the trainer game’s whole setup, with the round still on.',
} as const;

/**
 * Delivery's own setup — #2579, the owner on the tablet: *"the menu to get
 * into the game seems quirky. Seems to bring you to the regular trainer game
 * which is a hard flow to follow."* Reached from Delivery's course picker, so
 * the course is already chosen: the standing notices and Ride first (#940's
 * order, so #503's promise is still the last thing before the press), then
 * the course and its round in words, the way back to the courses, and the
 * whole setup one press away for a rider who wants a pacer or wind with it.
 * No route cards, no loadout. Ride is still pressed here: nothing starts a
 * ride from a link (`shell/routes.ts` §`hrefForGameRoute`).
 */
function DeliverySetup(props: {
  readonly notices: readonly JSX.Element[];
  readonly route: RidableRoute;
  readonly units: UnitSystem;
  readonly course: CourseLine | undefined;
  readonly week: Pick<WeekProgress, 'day' | 'houses'>;
  readonly onLevel: boolean;
  /** A built-in level's OpenStreetMap credit (ADR 0065 D-6.5); absent on a saved route. */
  readonly levelCredit: string | undefined;
  /** #2578: a built-in level's weather and light to choose; absent on a saved route. */
  readonly levelWeather: LevelWeatherOffer | undefined;
  readonly asking: boolean;
  readonly recording: RecordingOffer | undefined;
  readonly onRide: () => void;
  readonly onAllOptions: (() => void) | undefined;
  readonly preview: JSX.Element | undefined;
}): JSX.Element {
  const headingId = useId();
  return (
    // Not `.oyl-chooser`, whose grid sets cards beside a loadout this page has
    // none of: one column, at the page's reading width.
    <div className="oyl-game__picker oyl-delivery-setup" data-setup="delivery">
      <div className="oyl-chooser__lead tw:mb-md">
        {props.notices.length === 0 ? undefined : (
          <div className="oyl-chooser__notices">{props.notices}</div>
        )}
        <div className="oyl-chooser__go">
          {/* `aria-disabled` while the trainer is asked, as the whole setup's Ride (#509). */}
          <Button size="ride" unavailable={props.asking} onClick={props.onRide}>
            <span className="oyl-chooser__ride-label">Ride {props.route.name}</span>
          </Button>
        </div>
        {props.recording === undefined ? undefined : <RecordingLine offer={props.recording} />}
      </div>
      <section className="oyl-panel tw:mb-md" aria-labelledby={headingId}>
        <h2 id={headingId} className="tw:mt-0">
          {DELIVERY_SETUP_TEXT.heading}
        </h2>
        <h3 className="tw:mt-0 tw:mb-xs">{props.route.name}</h3>
        <p className="oyl-muted tw:mt-0">{routeFacts(props.route.profile, props.units)}</p>
        {props.levelCredit === undefined ? null : (
          <p className="oyl-chooser__circuits-credit" data-credit="level">
            {props.levelCredit} ·{' '}
            <a href={hrefFor(routeById('credits'))}>{BUILT_IN_CIRCUITS_TEXT.licence}</a>
          </p>
        )}
        {props.course === undefined ? null : (
          <p className={props.course.holds ? 'tw:m-0' : 'oyl-game__problem tw:m-0'}>
            {props.course.holds
              ? props.course.text
              : `${props.course.text}. ${DELIVERY_COURSE_TEXT.chosenNoRound}`}
          </p>
        )}
        {/* A level's round is its own, never the week's (ADR 0065 D-9.3): its line above says it. */}
        {props.onLevel ? null : <p className="tw:m-0">{deliveryWeekText(props.week)}</p>}
        {props.levelWeather === undefined ? null : (
          <LevelWeatherControl offer={props.levelWeather} />
        )}
        <p>{props.onLevel ? DELIVERY_CHOICE_TEXT.levelHint : DELIVERY_CHOICE_TEXT.hint}</p>
        <p className="tw:flex tw:flex-wrap tw:gap-sm tw:mb-0">
          <ButtonLink variant="secondary" href={hrefFor(coursesRouteFor('delivery'))}>
            {DELIVERY_SETUP_TEXT.otherCourse}
          </ButtonLink>
          {props.onAllOptions === undefined ? null : (
            <Button variant="secondary" onClick={props.onAllOptions}>
              {DELIVERY_SETUP_TEXT.allOptions}
            </Button>
          )}
        </p>
        {props.onAllOptions === undefined ? null : (
          <p className="oyl-muted tw:mb-0">{DELIVERY_SETUP_TEXT.allOptionsHint}</p>
        )}
      </section>
      {props.preview}
    </div>
  );
}

/**
 * *Preview without a trainer* — #1992, the owner's ruling on PR #2113 ("Add a
 * button"): the address switch (`simulated-rider.ts`) cannot be typed in the
 * tablet app, so the same simulated ride is offered here, for the chosen route.
 *
 * ⚠️ **Its own section, last inside the loadout's *Advanced* (#3647)**,
 * because it is not a way of riding: it is a look at the route with nothing
 * paired, and none of the loadout applies to it but the riding position, which
 * is beside it there. Its heading is an `h4`, under the loadout's `h3`. It was
 * its own tile after the loadout until #3647. Its button names what it
 * does, and the sentence above it says what it does not — the trainer, the
 * recording and sharing — before the press, as #503's promise does for *Ride*.
 *
 * Every control in it is a 48 px target (`theme.css` §`.oyl-chooser__preview`;
 * the button is on `RIDE_TIME_CONTROLS`), held by `ride-targets.browser.spec.ts`:
 * the button by the list, and the stepper, the power box and the speed-ups by
 * its *Preview without a trainer* case. A power the box cannot make refuses the
 * press, as the pacer's box does (#237).
 *
 * ⚠️ **Unavailable while the trainer is being asked for control**, as *Ride*
 * is (#509, PR #2113's review). A preview mounts a new screen, and a control
 * granted to the old one in that window would be kept with nothing to release
 * it (#372). As with *Ride*, `aria-disabled` is what the rider is told; the
 * refusal is `GameView` §`startingRef`, which holds for a press that lands
 * before this re-renders.
 */
function PreviewControl(props: {
  readonly route: RidableRoute;
  readonly asking: boolean;
  readonly refused: string | undefined;
  readonly onPreview: (rider: SimulatedRider) => void;
  readonly idPrefix: string;
}): JSX.Element {
  const [power, setPower] = useState(String(PREVIEW_DEFAULT_WATTS));
  const [speedup, setSpeedup] = useState<PreviewSpeedup>(1);
  const read = previewPower(power);
  const headingId = `${props.idPrefix}-preview`;
  const powerId = `${props.idPrefix}-preview-power`;
  const problemId = `${props.idPrefix}-preview-problem`;
  const refusedId = `${props.idPrefix}-preview-refused`;
  return (
    <section className="oyl-chooser__preview" aria-labelledby={headingId}>
      <h4 id={headingId} className="tw:mt-0">
        Preview without a trainer
      </h4>
      <p>Ride this route at a steady power with nothing paired. Not recorded or shared.</p>
      <div className="tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
        <label htmlFor={powerId}>Power, watts</label>
        <Stepper
          name="preview power"
          step={10}
          min={PREVIEW_MINIMUM_WATTS}
          max={PREVIEW_MAXIMUM_WATTS}
        >
          <input
            id={powerId}
            className="oyl-input"
            type="number"
            inputMode="numeric"
            min={PREVIEW_MINIMUM_WATTS}
            max={PREVIEW_MAXIMUM_WATTS}
            step={10}
            value={power}
            aria-invalid={read.problem === undefined ? undefined : true}
            aria-describedby={read.problem === undefined ? undefined : problemId}
            onChange={(event) => {
              setPower(event.target.value);
            }}
          />
        </Stepper>
        {read.problem === undefined ? null : (
          <p className="oyl-game__problem tw:m-0" id={problemId} role="alert">
            {read.problem}
          </p>
        )}
      </div>
      <fieldset className="oyl-segmented">
        <legend>Speed-up</legend>
        <div className="oyl-segmented__options">
          {PREVIEW_SPEEDUPS.map((each) => (
            <label key={each} htmlFor={`${props.idPrefix}-preview-speedup-${String(each)}`}>
              <input
                type="radio"
                id={`${props.idPrefix}-preview-speedup-${String(each)}`}
                name={`${props.idPrefix}-preview-speedup`}
                value={each}
                checked={speedup === each}
                onChange={() => {
                  setSpeedup(each);
                }}
              />
              {`${String(each)}×`}
            </label>
          ))}
        </div>
      </fieldset>
      <Button
        variant="secondary"
        size="ride"
        unavailable={read.problem !== undefined || props.asking}
        describedBy={
          read.problem !== undefined
            ? problemId
            : props.refused === undefined
              ? undefined
              : refusedId
        }
        onClick={() => {
          if (read.watts === undefined) return;
          props.onPreview(previewRider(read.watts, speedup));
        }}
      >
        <span className="oyl-chooser__ride-label">Preview {props.route.name}</span>
      </Button>
      {props.refused === undefined ? null : (
        <p className="oyl-game__problem tw:m-0" id={refusedId} role="alert">
          {props.refused}
        </p>
      )}
    </section>
  );
}

/**
 * The routes, as cards — #940.
 *
 * One native radio group, named by the chooser's heading. Each card is a list
 * item holding its radio, its name as a heading (the radio's label, stretched
 * over the whole card by `theme.css`), the route's elevation drawn from its own
 * profile, and its distance and climb in words, which the radio is described
 * by. ⚠️ The drawing is `aria-hidden` and says nothing the words do not
 * (epic #935, principle 1): it is RELATIVE, highest point near the top whatever
 * the metres (`ProfileShape`), so the climb in metres is only in the text.
 *
 * Since #2294, with a Delivery round chosen, each card carries a second band
 * saying what its route holds for a round, and the radio is described by it
 * too. A route that cannot hold one is GREYED: its drawing is faded, and its
 * band says why in words, at the band's full contrast, because the fade alone
 * would be colour carrying the meaning. It is still a route the rider may
 * choose, for an ordinary ride; the cards keep their order while the counts
 * arrive, so nothing moves under a rider's finger or focus.
 */
function RouteCards(props: {
  readonly routes: readonly RidableRoute[];
  readonly chosen: RidableRoute;
  readonly onPick: (routeId: string) => void;
  readonly units: UnitSystem;
  readonly labelledBy: string;
  readonly idPrefix: string;
  /** #2294: each route's line about a Delivery round; `undefined` draws none. */
  readonly course?: ((route: RidableRoute) => CourseLine | undefined) | undefined;
  /** #2294: the line over the cards saying how many hold a round. Inside the group, in its grid area. */
  readonly summary?: JSX.Element | undefined;
  /**
   * #2293: the built-in circuits' cards, after the rider's own, INSIDE the
   * same fieldset and radio group: a route and a circuit are one choice.
   */
  readonly circuits?: JSX.Element | undefined;
  /**
   * #4335: the built-in preset routes' cards, after the rider's own and
   * before the circuits, INSIDE the same fieldset and radio group.
   */
  readonly presets?: JSX.Element | undefined;
  /** #2362: which of {@link routes} is a built-in level, its credit drawn beside its card. */
  readonly level?: LevelOffer | undefined;
}): JSX.Element {
  const group = `${props.idPrefix}-route`;
  const card = (route: RidableRoute, index: number): JSX.Element => (
    <RouteCard
      key={route.id}
      route={route}
      radioId={`${group}-${String(index)}`}
      group={group}
      chosen={route.id === props.chosen.id}
      onPick={props.onPick}
      units={props.units}
      course={props.course?.(route)}
    />
  );
  const levelAt = props.routes.findIndex((route) => route.id === props.level?.routeId);
  const level = levelAt < 0 ? undefined : props.routes[levelAt];
  const own = props.routes
    .map((route, index) => ({ route, index }))
    .filter(({ index }) => index !== levelAt);
  return (
    <fieldset
      className="oyl-chooser__routes tw:mt-0 tw:mx-0 tw:mb-md tw:p-0 tw:border-0 tw:min-w-0"
      aria-labelledby={props.labelledBy}
    >
      {level === undefined || props.level === undefined ? null : (
        // #2362, ADR 0065 D-6.5: the level's card, and beside it the
        // OpenStreetMap credit and the way to the licence its file is under.
        <>
          <ul className="oyl-chooser__cards tw:grid tw:gap-sm tw:m-0 tw:p-0 tw:list-none">
            {card(level, levelAt)}
          </ul>
          <p className="oyl-chooser__circuits-credit" data-credit="level">
            {props.level.credit} ·{' '}
            <a href={hrefFor(routeById('credits'))}>{BUILT_IN_CIRCUITS_TEXT.licence}</a>
          </p>
        </>
      )}
      {/* #2362: the summary counts the rider's own routes, so it heads their cards, after the level's. */}
      {props.summary}
      {own.length === 0 ? null : (
        <ul className="oyl-chooser__cards tw:grid tw:gap-sm tw:m-0 tw:p-0 tw:list-none">
          {own.map(({ route, index }) => card(route, index))}
        </ul>
      )}
      {props.presets}
      {props.circuits}
    </fieldset>
  );
}

/** One tile: its radio, its name, its shape and its facts. */
function RouteCard(props: {
  readonly route: RidableRoute;
  readonly radioId: string;
  /** The radio group's name: every tile in the chooser shares one. */
  readonly group: string;
  readonly chosen: boolean;
  readonly onPick: (routeId: string) => void;
  readonly units: UnitSystem;
  readonly course?: CourseLine | undefined;
  /** #4335: a line under the name, such as the suggested first ride's; the radio is described by it. */
  readonly mark?: string | undefined;
}): JSX.Element {
  const { route, radioId, course, mark } = props;
  const factsId = `${radioId}-facts`;
  const courseId = `${radioId}-course`;
  const markId = `${radioId}-mark`;
  return (
    <li
      className={`oyl-chooser__card${course?.holds === false ? ' oyl-chooser__card--no-round' : ''} tw:relative tw:grid tw:gap-x-sm tw:items-center tw:overflow-hidden tw:bg-surface-raised tw:text-ink tw:border-2 tw:border-surface-raised tw:rounded-card`}
    >
      <input
        className="oyl-chooser__radio tw:my-sm tw:ml-md tw:mr-0"
        type="radio"
        id={radioId}
        name={props.group}
        value={route.id}
        checked={props.chosen}
        aria-describedby={[
          mark === undefined ? undefined : markId,
          factsId,
          course === undefined ? undefined : courseId,
        ]
          .filter((id) => id !== undefined)
          .join(' ')}
        onChange={() => {
          props.onPick(route.id);
        }}
      />
      {/* #3587: the name and the chosen mark share one row only while the whole name fits beside it. */}
      <div className="oyl-chooser__head tw:flex tw:flex-wrap tw:items-center tw:gap-x-sm tw:gap-y-xs tw:py-sm tw:pr-md">
        <h3 className="oyl-chooser__name tw:m-0 tw:text-md tw:wrap-anywhere">
          <label htmlFor={radioId} className="tw:cursor-pointer">
            {route.name}
          </label>
        </h3>
        {/*
          ⚠️ #1011: the chosen tile is told by more than colour — the
          radio's dot, the doubled border, and THIS: a tick and a word.
          Hidden from assistive technology, because the radio already
          says "checked"; it is for the eye, and it survives a forced
          palette, which flattens the border's colour.
        */}
        {props.chosen ? (
          <span
            className="oyl-chooser__chosen tw:inline-flex tw:items-center tw:gap-xs tw:text-accent-text"
            aria-hidden="true"
          >
            <Check focusable="false" />
            Chosen
          </span>
        ) : undefined}
      </div>
      {mark === undefined ? null : (
        <p
          className="oyl-chooser__mark tw:col-span-full tw:m-0 tw:px-md tw:pb-sm tw:text-accent-text"
          id={markId}
        >
          {mark}
        </p>
      )}
      <ProfileShape
        className="oyl-chooser__shape tw:col-span-full tw:block tw:w-full"
        profile={route.profile}
      />
      <p
        className="oyl-chooser__facts tw:col-span-full tw:m-0 tw:py-sm tw:px-md tw:bg-surface-overlay tw:text-ink"
        id={factsId}
      >
        {routeFacts(route.profile, props.units)}
      </p>
      {course === undefined ? null : (
        <p
          className="oyl-chooser__course tw:col-span-full tw:m-0 tw:pb-sm tw:px-md tw:bg-surface-overlay tw:text-ink"
          id={courseId}
        >
          {course.text}
        </p>
      )}
    </li>
  );
}

/**
 * The rider-facing words of #2293's circuits, for the owner's approval: the
 * project's own, naming no other game and no place (ADR 0064 D-9.2).
 */
export const BUILT_IN_CIRCUITS_TEXT = {
  heading: 'Built-in circuits',
  lead:
    'Short loops on real roads, each one a lap race against bots. They are in the app, so ' +
    'they need no account and no connection.',
  noRoutes:
    'You have no routes of your own yet. Import a GPX, TCX or FIT file on the Routes screen.',
  licence: 'Map data licence',
} as const;

/**
 * #2293: the built-in circuits, after the rider's own routes inside the
 * chooser's one radio group, with the OpenStreetMap credit beside them and
 * the way to the licence they are offered under (ADR 0064 D-5.1): the Credits
 * screen, whose *Map data* entry reads the notice in place.
 *
 * ⚠️ **A disclosure, closed for a rider who has routes of their own** and has
 * not chosen a circuit. The chooser is one column of cards and then the
 * loadout, and #1970 keeps a loop's race switch on a 1280×800 tablet's first
 * screen under *Ride*: four more cards between the rider's routes and the
 * loadout would push it under the fold for every rider. Closed, the circuits
 * cost one line there. Open from the start for a rider with no routes (they
 * are all there is to ride) and when a circuit is the chosen card (the Games
 * tab's link chooses one by the address).
 */
function CircuitCards(props: {
  readonly circuits: readonly RidableRoute[];
  readonly credit: string;
  /** Whether the rider has no routes of their own, so the chooser says how one gets here. */
  readonly noRoutes: boolean;
  readonly chosen: RidableRoute;
  readonly onPick: (routeId: string) => void;
  readonly units: UnitSystem;
  readonly idPrefix: string;
}): JSX.Element {
  const group = `${props.idPrefix}-route`;
  const [open, setOpen] = useState(() => props.noRoutes || props.circuits.includes(props.chosen));
  return (
    <details
      className="oyl-details oyl-chooser__circuits tw:mt-md"
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>{BUILT_IN_CIRCUITS_TEXT.heading}</summary>
      <p>{BUILT_IN_CIRCUITS_TEXT.lead}</p>
      {props.noRoutes ? (
        <p>
          <a href={hrefFor(routeById('routes'))}>{BUILT_IN_CIRCUITS_TEXT.noRoutes}</a>
        </p>
      ) : null}
      <ul className="oyl-chooser__cards tw:grid tw:gap-sm tw:m-0 tw:p-0 tw:list-none">
        {props.circuits.map((circuit, index) => (
          <RouteCard
            key={circuit.id}
            route={circuit}
            radioId={`${group}-circuit-${String(index)}`}
            group={group}
            chosen={circuit.id === props.chosen.id}
            onPick={props.onPick}
            units={props.units}
          />
        ))}
      </ul>
      <p className="oyl-chooser__circuits-credit" data-credit="circuits">
        {props.credit} ·{' '}
        <a href={hrefFor(routeById('credits'))}>{BUILT_IN_CIRCUITS_TEXT.licence}</a>
      </p>
    </details>
  );
}

/**
 * The rider-facing words of #4335's preset routes. ⚠️ Draft wording for the
 * owner's approval. A preset's own name is real (ADR 0112 D-9.2); no closure,
 * permit or bicycle-rule note is said for any (D-10.2).
 */
export const PRESET_ROUTES_TEXT = {
  heading: 'Famous roads',
  lead:
    'Real roads in the United States. They are in the app, so they ' +
    'need no account and no connection.',
  flat: 'Flat or rolling',
  climbs: 'Climbs',
  suggested: 'Suggested first ride',
  segment: (whole: string): string => `A trainer-length part of ${whole}`,
  noRoutes: BUILT_IN_CIRCUITS_TEXT.noRoutes,
  licence: BUILT_IN_CIRCUITS_TEXT.licence,
} as const;

/**
 * #4335: the built-in preset routes, after the rider's own routes inside the
 * chooser's one radio group, in two lists — flat or rolling, then climbs
 * (ADR 0112 D-10.4) — each segment straight after its whole route, with the
 * OpenStreetMap credit beside them and the way to the licence they are
 * offered under (D-5.1).
 *
 * ⚠️ **A disclosure, closed for a rider who has routes of their own** and has
 * not chosen a preset, for {@link CircuitCards}' reason: ten more cards
 * between the rider's routes and the loadout would push #1970's race switch
 * under the fold. Open from the start for a rider with no routes, whose first
 * card is the suggested first ride, marked as such (D-10.3).
 */
function PresetCards(props: {
  readonly presets: readonly PresetCard[];
  readonly credit: string;
  /** Whether the rider has no routes of their own: the suggested first ride is marked and chosen. */
  readonly noRoutes: boolean;
  readonly chosen: RidableRoute;
  readonly onPick: (routeId: string) => void;
  readonly units: UnitSystem;
  readonly idPrefix: string;
}): JSX.Element {
  const group = `${props.idPrefix}-route`;
  const [open, setOpen] = useState(
    () => props.noRoutes || props.presets.some((card) => card.route === props.chosen),
  );
  const names = new Map(props.presets.map((card) => [card.route.id, card.route.name]));
  const list = (cards: readonly PresetCard[], heading: string, key: string): JSX.Element | null =>
    cards.length === 0 ? null : (
      <>
        {/*
          A label rather than a heading: each card's name is the h3 here, and
          a group heading at the same level would make every card its sibling.
        */}
        <p className="oyl-chooser__presets-group tw:mt-md tw:mb-sm" id={`${group}-presets-${key}`}>
          <strong>{heading}</strong>
        </p>
        <ul
          className="oyl-chooser__cards tw:grid tw:gap-sm tw:m-0 tw:p-0 tw:list-none"
          aria-labelledby={`${group}-presets-${key}`}
          data-preset-group={key}
        >
          {cards.map((card) => {
            const whole = card.segmentOf === undefined ? undefined : names.get(card.segmentOf);
            return (
              <RouteCard
                key={card.route.id}
                route={card.route}
                radioId={`${group}-preset-${String(props.presets.indexOf(card))}`}
                group={group}
                chosen={card.route.id === props.chosen.id}
                onPick={props.onPick}
                units={props.units}
                mark={
                  card.suggested && props.noRoutes
                    ? PRESET_ROUTES_TEXT.suggested
                    : whole === undefined
                      ? undefined
                      : PRESET_ROUTES_TEXT.segment(whole)
                }
              />
            );
          })}
        </ul>
      </>
    );
  return (
    <details
      className="oyl-details oyl-chooser__presets tw:mt-md"
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>{PRESET_ROUTES_TEXT.heading}</summary>
      <p>{PRESET_ROUTES_TEXT.lead}</p>
      {props.noRoutes ? (
        <p>
          <a href={hrefFor(routeById('routes'))}>{PRESET_ROUTES_TEXT.noRoutes}</a>
        </p>
      ) : null}
      {list(
        props.presets.filter((card) => card.group === 'flat-or-rolling'),
        PRESET_ROUTES_TEXT.flat,
        'flat-or-rolling',
      )}
      {list(
        props.presets.filter((card) => card.group === 'climb'),
        PRESET_ROUTES_TEXT.climbs,
        'climb',
      )}
      <p className="oyl-chooser__circuits-credit" data-credit="presets">
        {props.credit} · <a href={hrefFor(routeById('credits'))}>{PRESET_ROUTES_TEXT.licence}</a>
      </p>
    </details>
  );
}

/** What the chooser says with nothing recording — #1221. */
export const NOT_RECORDING_TEXT =
  'This ride will not be saved as an activity: nothing is recording it.';

/** ...and where nothing CAN record: no ride controller in this browser — #1221. */
export const CANNOT_RECORD_TEXT = 'This browser cannot record a ride.';

/**
 * What it says where the press of *Ride* records the ride — #2381. It names
 * the end-of-ride question's two answers (`ride/EndRideQuestion.tsx`), so the
 * rider knows before the press that an unwanted ride is theirs to discard.
 */
/** The label before it — the owner's ruling of 2026-11-08 on #2381 (it replaced "Recorded"). */
export const RECORDING_ON_LABEL = 'Recording on';

export const RECORDS_ON_RIDE_TEXT =
  'Pressing Ride records this ride. When you end it, you choose whether to save it or discard it.';

/**
 * The line under *Ride* about the ride being saved — #1221, #2381. @see RecordingOffer
 *
 * Nothing at all while a ride is already recording or paused: the HUD's
 * *Moving* time is the recording's, the press carries it on, and the rider
 * started it on the Ride screen. Otherwise one sentence, before the press:
 * that the press records the ride, or — where nothing can — that it will not
 * be saved. #1221's *Record this ride* is gone: with the press recording, an
 * unwanted ride is discarded at its end rather than declined at its start.
 */
function RecordingLine(props: { readonly offer: RecordingOffer }): JSX.Element | null {
  const { recorded, records } = props.offer;
  if (recorded) {
    return null;
  }
  return (
    <div className="oyl-chooser__recording">
      {records ? (
        <p className="tw:m-0">
          <span className="oyl-chooser__recording-label">{RECORDING_ON_LABEL}</span>
          {' · '}
          {RECORDS_ON_RIDE_TEXT}
        </p>
      ) : (
        <p className="tw:m-0">
          <span className="oyl-chooser__recording-label">Not recording</span>
          {' · '}
          {NOT_RECORDING_TEXT} {CANNOT_RECORD_TEXT}
        </p>
      )}
    </div>
  );
}

/**
 * The realistic world, as ONE compact line — #1011 (#475 before it).
 *
 * It was a full notice box, the tallest thing above *Ride* on a phone. What a
 * rider must be able to act on before the ride is that the world is the
 * realistic one and where to change it, so that is the line, with the link.
 * ADR 0026 D-7's offline fallback — the realistic world is not kept for use
 * offline, and a ride that cannot load it is in the standard world — is one
 * press away under it, in the page (so offline and to a screen reader's
 * page search alike), and the ride screen says so again if it happens.
 * Nothing on this line is a safety sentence: the trainer's notices stay boxes.
 */
function RealisticWorldLine(): JSX.Element {
  return (
    <div className="oyl-chooser__world">
      <p className="tw:m-0 tw:flex-1">
        <span className="oyl-chooser__world-label">Realistic world</span>
        {' · '}
        <a href={hrefForSettingsGroup('games-and-world')}>Change in Settings</a>
      </p>
      <details className="oyl-chooser__world-more">
        <summary>
          <Info aria-hidden="true" focusable="false" />
          <span className="oyl-visually-hidden">If the realistic world cannot load</span>
        </summary>
        <p className="tw:m-0">{realisticWorldChosenText()}</p>
      </details>
    </div>
  );
}

/**
 * The corridor's one line — #1539 behaviour 5.
 *
 * ⚠️ **Announced politely, once, and never as a count.** The progress
 * (*"reading (12 of 40)"*) is drawn for the eye and hidden from assistive
 * technology, because a live region that changed with every tile would read
 * a number out forty times. The settled words (*ready*, *not available*,
 * *off …*) go into a `status` region, which is polite, the one time they
 * arrive; `picker.a11y.test.tsx` §"#1539" holds both halves.
 */
function CorridorLine(props: { readonly state: CorridorState }): JSX.Element {
  const text = corridorStateText(props.state);
  const settled = props.state.kind !== 'reading';
  return (
    <p className="oyl-chooser__corridor tw:m-0">
      <span role="status">{settled ? text : ''}</span>
      <span aria-hidden="true">{settled ? '' : text}</span>
    </p>
  );
}

/**
 * The loadout's explanations, behind an ⓘ — #1011, the owner's #993 ruling
 * applied to the loadout: each control keeps its one label, and what it does
 * is here. A native disclosure, `ScreenHelp`'s reasons; not `ScreenHelp`
 * itself, because that one is drawn beside a SCREEN's title and the game
 * route already has one. No safety sentence is in here.
 */
export const LOADOUT_HELP: readonly string[] = [
  'Your ghost is your own fastest ride of the chosen route, replayed beside you. A route you have not ridden yet has none.',
  'A pacer rides beside you at the intensity you set, in watts per kilogram. Its own weight is fixed, so it rides the same whatever you weigh.',
  'A group is a line of simulated riders who take turns on the front, at the average speed you set, with you in the line.',
  'How you are riding is where your hands are. This sets how much air you are pushing, which is most of what decides your speed on the flat. Your weight is set on the Settings screen and is most of it on a climb.',
  'A wind blows from the direction you set for the whole ride, so it is a headwind or a tailwind as the road turns.',
];

/**
 * @param lapRace the race's pace chips are on the panel, so the paragraph on
 *   how a bot's figure moves is here, after the rest (#3647; it was under the
 *   chips, and every word of it is still on the route).
 */
function LoadoutHelp(props: { readonly lapRace: boolean }): JSX.Element {
  return (
    <details className="oyl-chooser__help">
      <summary>
        <Info aria-hidden="true" focusable="false" />
        <span className="oyl-visually-hidden">Help with your ride</span>
      </summary>
      <div className="oyl-chooser__help-panel">
        {LOADOUT_HELP.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
        {props.lapRace ? <p>{LAP_RACE_CHOICE_TEXT.tierLive}</p> : null}
      </div>
    </details>
  );
}

/**
 * Whether to race the rider's own best on the chosen route — #93.
 *
 * One checkbox for the chosen route, where it was one per route: a ghost
 * belongs to a road, and the chooser has one road chosen. #93's fourth
 * criterion holds unchanged: a route with no previous attempt offers it
 * DISABLED, and the label is the explanation, rather than an empty ghost
 * sitting on the start line pretending to be a rider.
 */
function GhostControl(props: {
  readonly route: RidableRoute;
  readonly withGhost: boolean;
  readonly onGhost: (value: boolean) => void;
}): JSX.Element {
  return (
    <div className="oyl-game__ghost tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
      <label>
        <input
          type="checkbox"
          role="switch"
          // #940's review: the box is for the CHOSEN route, so a tick made on a
          // route with an attempt does not show on one without — checked and
          // disabled would read as "the ghost is on" beside "ride it once
          // first". `onStart` already ignores it there (`attempts > 0`).
          checked={props.withGhost && props.route.attempts > 0}
          disabled={props.route.attempts === 0}
          onChange={(event) => {
            props.onGhost(event.target.checked);
          }}
        />
        {props.route.attempts === 0
          ? 'Race your best — ride it once first'
          : 'Race your own best attempt'}
      </label>
    </div>
  );
}

/**
 * The rider-facing words of #331's choice, for the owner's approval.
 *
 * The label says what is asked for and whose consent it rests on; the hint
 * says the two things a rider needs before choosing it — that it replaces
 * their own best (one ghost at a time), and that it is fetched from their
 * instance, so it needs one.
 */
export const RIDER_GHOST_TEXT = {
  label: 'Race another rider’s ghost',
  hint:
    'One rider who agreed to be raced on this route, fetched from your instance when you ' +
    'press Ride. It replaces your own best: one ghost at a time.',
} as const;

const RIDER_GHOST_HINT_ID = 'oyl-game-rider-ghost-hint';

const RIDER_GHOST_PROBLEM_ID = 'oyl-game-rider-ghost-problem';

/**
 * Whether to race ONE other rider's consented attempt on the chosen route
 * instead of the rider's own — #331, ADR 0039. Drawn only on a device that
 * can ask its instance; turning it on turns the rider's own ghost off, which
 * `GameView` does, so the two switches never both read "on".
 */
function RiderGhostControl(props: {
  readonly withRiderGhost: boolean;
  readonly onRiderGhost: (value: boolean) => void;
  readonly problem: string | undefined;
}): JSX.Element {
  return (
    <div className="oyl-game__ghost tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={props.withRiderGhost}
          // The refusal travels with the switch that caused it, as #255's do.
          aria-describedby={
            props.problem === undefined
              ? RIDER_GHOST_HINT_ID
              : `${RIDER_GHOST_HINT_ID} ${RIDER_GHOST_PROBLEM_ID}`
          }
          onChange={(event) => {
            props.onRiderGhost(event.target.checked);
          }}
        />
        {RIDER_GHOST_TEXT.label}
      </label>
      <p id={RIDER_GHOST_HINT_ID} className="tw:m-0">
        {RIDER_GHOST_TEXT.hint}
      </p>
      {props.problem === undefined ? null : (
        <p className="oyl-game__problem tw:m-0" id={RIDER_GHOST_PROBLEM_ID} role="alert">
          {props.problem}
        </p>
      )}
    </div>
  );
}

/**
 * The rider-facing words of #1818's choice, for the owner's approval: the
 * project's own (DL1), naming no other game.
 *
 * The label says what is switched on; the hint says what a round is, that
 * nothing in it reaches the trainer (DL5, true in every trainer state, a
 * workout's included), and what happens where the route cannot hold one,
 * because the chooser cannot tell beforehand.
 */
export const DELIVERY_CHOICE_TEXT = {
  label: 'Ride a Delivery round',
  hint:
    'Throw parcels to the doorsteps of the houses on the round as you ride through a town. ' +
    'Nothing in the round changes what your trainer is sent. A route with fewer mapped houses ' +
    `than the round rides a shorter one, and one with fewer than ${String(FEWEST_DELIVERY_HOUSES)} ` +
    'is an ordinary ride.',
  /**
   * #2362, round 3, for the owner's approval: on a built-in level, whose
   * round is its own houses, so the sentence about a short route does not hold.
   */
  levelHint:
    'Throw parcels to the doorsteps of the houses on the round as you ride through the town. ' +
    'Nothing in the round changes what your trainer is sent.',
} as const;

/**
 * The week's progress, in words: *"Day 2 of 7 · up to 8 houses on the round"*
 * (#1818, #1878).
 *
 * ⚠️ **"Up to", because the line is the day's count and the ride's round can
 * be shorter.** The chooser cannot read the route's mapped houses (the houses
 * are planned from the corridor at the press, and `stage-chooser-imports.test.ts`
 * keeps the map out of this file), and a route with fewer reachable houses than
 * the day's count rides a round of the houses it has. A line that stated the
 * day's count flat read "8 houses" over a HUD that then showed 3. The count is
 * the ceiling the ride will not exceed, so "up to" is true on every route.
 */
export function deliveryWeekText(week: Pick<WeekProgress, 'day' | 'houses'>): string {
  const houses = week.houses === 1 ? '1 house' : `${String(week.houses)} houses`;
  return `Day ${String(week.day)} of ${String(DAYS_IN_WEEK)} · up to ${houses} on the round`;
}

/** One route's line about a Delivery round — #2294: its words, and whether it holds one. */
interface CourseLine {
  readonly text: string;
  /** `false` greys the card; `undefined` while it is still being counted. */
  readonly holds: boolean | undefined;
}

/**
 * The words of #2294's course lines, for the owner's approval: the project's
 * own, naming no other game and no place. Each reason says what the rider can
 * change where there is something to change (Settings, a network).
 */
export const DELIVERY_COURSE_TEXT = {
  counting: 'Delivery: counting the mapped houses…',
  noRound: 'No Delivery round on this route',
  noHouse: 'no mapped house is in reach of the road',
  failed: 'its houses could not be counted',
  allCounting: 'Counting the mapped houses on your routes for a Delivery round…',
  chosenNoRound: 'Ridden with the round on, it is an ordinary ride.',
} as const;

/** Why a route's corridor gave no houses to count, in words. */
function unreadReason(state: Exclude<CorridorState, { kind: 'ready' }>): string | undefined {
  switch (state.kind) {
    case 'reading':
      return undefined;
    case 'unavailable':
      switch (state.why) {
        case 'offline':
          // #5059: nothing came from the host, which may be limiting this
          // visitor. `corridor.ts` §`corridorStateText` says it the same way.
          return 'its map could not be loaded';
        case 'outside-coverage':
          return 'there is no map data for it';
        case 'refused':
        case 'partial':
          return 'its map could not be read';
      }
      break;
    case 'off':
      switch (state.why) {
        case 'map-tiles-off':
          return 'map tiles are off in Settings';
        case 'stylised-world':
          return 'the standard world is chosen in Settings';
        case 'no-archive':
          return 'this build has no map archive';
        case 'wrong-schema':
          return 'this build’s map archive is not one this reads';
      }
  }
}

/** `n` houses, in words. */
function housesText(n: number): string {
  return n === 1 ? '1 house' : `${String(n)} houses`;
}

/**
 * What a route holds for today's round — #2294. A round is ridden where the
 * pick finds the day's whole count, or at least `FEWEST_DELIVERY_HOUSES`
 * (`ride-round.ts` §`startDeliveryRide`), so a route holds one where its
 * count reaches the smaller of the two; the round is never longer than the
 * day's count or the route's, so the line says "up to" the smaller (#1878).
 * `undefined` is a route still being counted.
 */
export function deliveryCourseLine(
  course: DeliveryCourse | undefined,
  week: Pick<WeekProgress, 'houses'>,
): CourseLine {
  const counting = { text: DELIVERY_COURSE_TEXT.counting, holds: undefined };
  if (course === undefined) return counting;
  const no = (reason: string): CourseLine => ({
    text: `${DELIVERY_COURSE_TEXT.noRound}: ${reason}`,
    holds: false,
  });
  switch (course.kind) {
    case 'failed':
      return no(DELIVERY_COURSE_TEXT.failed);
    case 'unread': {
      const reason = unreadReason(course.state);
      return reason === undefined ? counting : no(reason);
    }
    case 'counted': {
      const needs = Math.min(week.houses, FEWEST_DELIVERY_HOUSES);
      if (course.houses >= needs) {
        const most = Math.min(course.houses, week.houses);
        return { text: `Delivery: up to ${housesText(most)} on the round`, holds: true };
      }
      if (course.houses === 0) return no(DELIVERY_COURSE_TEXT.noHouse);
      const mapped =
        course.houses === 1 ? '1 mapped house' : `${String(course.houses)} mapped houses`;
      return no(`${mapped} in reach, and a round needs ${String(needs)}`);
    }
  }
}

/**
 * The cards' summary, under *Choose a route* — #2294: how many of the
 * rider's routes can hold today's round, once every one is counted.
 */
export function deliveryCoursesText(
  routes: readonly RidableRoute[],
  courses: ReadonlyMap<string, DeliveryCourse>,
  week: Pick<WeekProgress, 'houses'>,
): string {
  const lines = routes.map((route) => deliveryCourseLine(courses.get(route.id), week));
  if (lines.some((line) => line.holds === undefined)) return DELIVERY_COURSE_TEXT.allCounting;
  const holding = lines.filter((line) => line.holds === true).length;
  if (routes.length === 1) {
    return holding === 1
      ? 'Your route can hold today’s Delivery round.'
      : 'Your route cannot hold today’s Delivery round: its card says why.';
  }
  return holding === 0
    ? 'None of your routes can hold today’s Delivery round: each card says why.'
    : `${String(holding)} of your ${String(routes.length)} routes can hold today’s Delivery round.`;
}

/**
 * The summary line — #2294. ⚠️ Announced politely, once, when every route is
 * counted (`CorridorLine`'s pattern): the counting words are drawn for the
 * eye and hidden from assistive technology, so a screen reader is not read
 * a line that changes with every route.
 */
function CoursesLine(props: {
  readonly routes: readonly RidableRoute[];
  readonly courses: ReadonlyMap<string, DeliveryCourse>;
  readonly week: Pick<WeekProgress, 'houses'>;
}): JSX.Element {
  const text = deliveryCoursesText(props.routes, props.courses, props.week);
  const settled = text !== DELIVERY_COURSE_TEXT.allCounting;
  return (
    <p className="oyl-chooser__courses tw:mt-0">
      <span role="status">{settled ? text : ''}</span>
      <span aria-hidden="true">{settled ? '' : text}</span>
    </p>
  );
}

const DELIVERY_WEEK_ID = 'oyl-game-delivery-week';
const DELIVERY_HINT_ID = 'oyl-game-delivery-hint';
const DELIVERY_COURSE_ID = 'oyl-game-delivery-course';

/**
 * Whether this ride runs a Delivery round — #1818. A switch, as the ghost,
 * the pacer and the wind beside it are, described by the week's progress and
 * by what a round is. Last in the loadout: it is the one choice that is about
 * the game rather than the ride's company or its air.
 *
 * Since #2294, where the chosen route cannot hold today's round, the switch
 * says so beside it, before the press: the rider who has just switched the
 * round on is told here, not only on the card above.
 */
function DeliveryControl(props: {
  readonly offer: DeliveryOffer;
  /** #2294: the chosen route's line, with the round chosen and counted. */
  readonly chosenCourse?: CourseLine | undefined;
  /** #2362: the chosen card is a built-in level, whose round is its own houses. */
  readonly onLevel?: boolean;
  /** #2970: and that level's houses, said in place of the week's day. */
  readonly level?: Pick<LevelOffer, 'houses' | 'noDelivery'> | undefined;
}): JSX.Element {
  const noRound = props.chosenCourse?.holds === false ? props.chosenCourse : undefined;
  return (
    <div className="oyl-game__delivery tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={props.offer.chosen}
          aria-describedby={
            noRound === undefined
              ? `${DELIVERY_WEEK_ID} ${DELIVERY_HINT_ID}`
              : `${DELIVERY_COURSE_ID} ${DELIVERY_WEEK_ID} ${DELIVERY_HINT_ID}`
          }
          onChange={(event) => {
            props.offer.onChoose(event.target.checked);
          }}
        />
        {DELIVERY_CHOICE_TEXT.label}
      </label>
      {noRound === undefined ? null : (
        <p id={DELIVERY_COURSE_ID} className="oyl-game__problem tw:m-0">
          {`${noRound.text}. ${DELIVERY_COURSE_TEXT.chosenNoRound}`}
        </p>
      )}
      <p id={DELIVERY_WEEK_ID} className="tw:m-0">
        {/* #2970: a level's round is not the week's: its houses, with no day of the week. */}
        {props.level === undefined
          ? deliveryWeekText(props.offer.week)
          : levelHousesText(props.level)}
      </p>
      <p id={DELIVERY_HINT_ID} className="tw:m-0">
        {props.onLevel === true ? DELIVERY_CHOICE_TEXT.levelHint : DELIVERY_CHOICE_TEXT.hint}
      </p>
    </div>
  );
}

/**
 * The weather a level's round rides in — #2578: four options, so chips, as
 * the lap race's bot tiers are, not a segmented control (`theme.css`
 * §`.oyl-segmented` stops at three), the level's own first and chosen unless
 * the rider picks another. A drawing and the markers' reveal only; the hint says the
 * trainer is not touched (`delivery/levels/level-weather.ts`).
 */
function LevelWeatherControl(props: { readonly offer: LevelWeatherOffer }): JSX.Element {
  const label = (choice: LevelWeatherChoice): string =>
    choice === 'level' ? LEVEL_WEATHER_TEXT.level(props.offer.own) : LEVEL_WEATHER_TEXT[choice];
  return (
    <div className="oyl-game__weather tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
      <fieldset className="oyl-chips tw:mb-0">
        <legend>{LEVEL_WEATHER_TEXT.legend}</legend>
        <div className="oyl-chips__options">
          {LEVEL_WEATHER_CHOICES.map((choice) => (
            <label key={choice} htmlFor={`oyl-level-weather-${choice}`}>
              <input
                type="radio"
                id={`oyl-level-weather-${choice}`}
                name="oyl-level-weather"
                value={choice}
                checked={props.offer.chosen === choice}
                aria-describedby={LEVEL_WEATHER_HINT_ID}
                onChange={() => {
                  props.offer.onChoose(choice);
                }}
              />
              {label(choice)}
            </label>
          ))}
        </div>
      </fieldset>
      <p id={LEVEL_WEATHER_HINT_ID} className="tw:m-0">
        {LEVEL_WEATHER_TEXT.hint}
      </p>
    </div>
  );
}

/**
 * Why the open-world card offers no ghost, pacer, group, round or race — #2990, for
 * the owner's approval. An open-world ride has no saved route for a ghost or a
 * preview, no road ahead fixed for a pacer's course, no town's houses for a
 * round, and no loop for a race (`GameView` §`start`, #2982).
 */
export const OPEN_WORLD_ALONE_TEXT =
  'An open-world ride is ridden alone, on streets no route has fixed: there is no ghost, pacer, group, Delivery round or lap race to ride with, and no preview.';

/**
 * The rider-facing words of #1907's choice, for the owner's approval: the
 * project's own, naming no other game (ADR 0060 D-1.5). "Lap race" is the
 * mode's name (the owner, 2026-10-31); the tiers' names are #1904's.
 */
export const LAP_RACE_CHOICE_TEXT = {
  label: 'Ride a lap race',
  hint:
    'Race laps of this loop against bots, picking up items round the lap. ' +
    'Nothing in the race changes what your trainer is sent.',
  notALoop:
    'No lap race on this route: a lap race needs a loop, a route that ends where it starts.',
  onCircuit:
    'A built-in circuit is always a lap race against bots, picking up items round the lap. ' +
    'Nothing in the race changes what your trainer is sent.',
  laps: 'Laps',
  bots: 'Bots',
  tier: 'How fast the bots ride',
  tierHint: (): string =>
    `${BOT_TIERS.map(
      (tier) => `${BOT_TIER_TEXT[tier]} ${BOT_TIER_WATTS_PER_KILOGRAM[tier].toFixed(1)}`,
    ).join(
      ', ',
    )} watts per kilogram: what each bot can hold for a whole race, at or a little under it.`,
  /**
   * Why a bot's figure in the race is not its tier's (#2329): since #2458 a
   * tier is what a bot can hold, its CP, and the race plan spends a W′ above
   * it on climbs and in the sprint, eases under it downhill, and holds a bot
   * that has spent its W′ at it until it recovers (ADR 0067 D-1, D-2). The
   * standings show the tick's figure. Since #2455 each bot also has its own
   * pace (`@onyourleft/domain` §`pace.ts`), which its name in the standings
   * says. Since #2463 a bot's tactics read the race (ADR 0067 D-0): on a
   * wheel it sits in under its figure, and it rides over it to close a gap,
   * so "holds it on the flat" is true only of a bot riding on its own (#2541).
   * ⚠️ Draft wording for the owner's approval (#2455, #2458, #2541).
   * `lap-race/bot-figure.test.ts` holds each clause to what the HUD shows.
   */
  tierLive:
    'The figure beside a bot in the race moves around that. Riding on its own, a bot holds it ' +
    'on the flat, eases downhill and goes harder on climbs. On a wheel it sits in and rides ' +
    'easier; it goes harder to close a gap to the racer ahead, and in the final sprint. One ' +
    'that goes too hard for too long fades back to it until it recovers. Each bot paces the ' +
    'race its own way, and its name says how.',
  items: 'Race with items',
  assistedOn: 'Your assisted race setting is on.',
  assistedOff: 'An assisted race setting can make a race easier.',
  assistedLink: 'Change in Settings',
} as const;

/**
 * Whether this ride runs a lap race, and which — #1907. A switch, as the
 * Delivery round's above it, described by what a race is; once on, its laps
 * and field (native `<select>`s: more than three options each, `theme.css`
 * §`.oyl-segmented`), its tier (chips, four options) and its items (a switch),
 * each labelled, and a line saying how the assisted setting stands with the
 * way to Settings. On a route that is not a loop, none of it: the reason, in
 * words.
 */
function LapRaceControl(props: {
  readonly offer: LapRaceOffer;
  readonly route: RidableRoute;
  /**
   * #2293: the route is a built-in circuit, which is always raced (ADR 0064
   * D-8.1): no switch, the reason in words, and the race's choices shown.
   */
  readonly builtIn: boolean;
  readonly idPrefix: string;
}): JSX.Element {
  const { offer } = props;
  const id = (part: string): string => `${props.idPrefix}-lap-race-${part}`;
  const change = (next: Partial<LapRaceChoice>): void => {
    offer.onChoice({ ...offer.choice, ...next });
  };
  if (!props.route.profile.loop) {
    return (
      <div className="oyl-game__lap-race tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
        <p className="tw:m-0">{LAP_RACE_CHOICE_TEXT.notALoop}</p>
      </div>
    );
  }
  const counts = (most: number): number[] => Array.from({ length: most }, (_, index) => index + 1);
  return (
    <div className="oyl-game__lap-race tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
      {props.builtIn ? (
        <p id={id('hint')} className="tw:m-0">
          {LAP_RACE_CHOICE_TEXT.onCircuit}
        </p>
      ) : (
        <>
          <label>
            <input
              type="checkbox"
              role="switch"
              checked={offer.chosen}
              aria-describedby={id('hint')}
              onChange={(event) => {
                offer.onChoose(event.target.checked);
              }}
            />
            {LAP_RACE_CHOICE_TEXT.label}
          </label>
          <p id={id('hint')} className="tw:m-0">
            {LAP_RACE_CHOICE_TEXT.hint}
          </p>
        </>
      )}
      {offer.chosen || props.builtIn ? (
        <>
          <label htmlFor={id('laps')}>{LAP_RACE_CHOICE_TEXT.laps}</label>
          <select
            id={id('laps')}
            className="oyl-input"
            value={String(offer.choice.laps)}
            onChange={(event) => {
              change({ laps: Number(event.target.value) });
            }}
          >
            {counts(LAP_RACE_MOST_LAPS).map((count) => (
              <option key={count} value={String(count)}>
                {String(count)}
              </option>
            ))}
          </select>
          <label htmlFor={id('bots')}>{LAP_RACE_CHOICE_TEXT.bots}</label>
          <select
            id={id('bots')}
            className="oyl-input"
            value={String(offer.choice.bots)}
            onChange={(event) => {
              change({ bots: Number(event.target.value) });
            }}
          >
            {counts(LAP_RACE_MOST_BOTS).map((count) => (
              <option key={count} value={String(count)}>
                {String(count)}
              </option>
            ))}
          </select>
          <fieldset className="oyl-chips tw:mb-0">
            <legend>{LAP_RACE_CHOICE_TEXT.tier}</legend>
            <div className="oyl-chips__options">
              {BOT_TIERS.map((tier: BotTier) => (
                <label key={tier} htmlFor={id(`tier-${tier}`)}>
                  <input
                    type="radio"
                    id={id(`tier-${tier}`)}
                    name={id('tier')}
                    value={tier}
                    checked={offer.choice.tier === tier}
                    aria-describedby={id('tiers')}
                    onChange={() => {
                      change({ tier });
                    }}
                  />
                  {BOT_TIER_TEXT[tier]}
                </label>
              ))}
            </div>
          </fieldset>
          <p id={id('tiers')} className="tw:m-0">
            {LAP_RACE_CHOICE_TEXT.tierHint()}
          </p>
          <label>
            <input
              type="checkbox"
              role="switch"
              checked={offer.choice.itemsOn}
              onChange={(event) => {
                change({ itemsOn: event.target.checked });
              }}
            />
            {LAP_RACE_CHOICE_TEXT.items}
          </label>
          {offer.ai === undefined ? null : (
            <AiBotsControl
              ai={offer.ai}
              chosen={offer.choice.aiBots === true}
              onChoose={(aiBots) => {
                change({ aiBots });
              }}
              id={id}
            />
          )}
          <p className="tw:m-0">
            {offer.assisted ? LAP_RACE_CHOICE_TEXT.assistedOn : LAP_RACE_CHOICE_TEXT.assistedOff}{' '}
            <a href={hrefForSettingsGroup('games-and-world')}>
              {LAP_RACE_CHOICE_TEXT.assistedLink}
            </a>
          </p>
        </>
      ) : null}
    </div>
  );
}

/** The kinds of card a group ride is not offered on; on the first two, nor is a pacer (#5057). */
type CompanyMissing = 'circuit' | 'open-world' | 'level';

/** The game this ride is, where it is one: it and a group turn each other off. */
type CompanyGame = 'lap-race' | 'round';

/** What a press turned on in another's place, and the sentence that says so (#5057). */
interface Replacement {
  readonly by: 'pacer' | 'group' | CompanyGame;
  readonly said: string;
  /** The road it was pressed on. The sentence is about a ride of that road and no other. */
  readonly route: string;
}

/**
 * The words round the pacer's and the group's switches — #5057. Approved by
 * the maintainer, 2026-12-29: a changed or new sentence here needs their word.
 */
export const COMPANY_TEXT = {
  name: 'Who you ride with',
  either: 'Both are simulated. Turning one on turns the other off.',
  replaced: {
    pacer: 'The pacer has replaced the group on this ride.',
    group: 'The group has replaced the pacer on this ride.',
  },
  /** A game the group turned off, on its own or with a pacer that was on beside it. */
  groupReplacedGame: {
    'lap-race': 'The group has replaced the lap race on this ride.',
    round: 'The group has replaced the Delivery round on this ride.',
  } satisfies Readonly<Record<CompanyGame, string>>,
  groupReplacedBoth: {
    'lap-race': 'The group has replaced the pacer and the lap race.',
    round: 'The group has replaced the pacer and the Delivery round.',
  } satisfies Readonly<Record<CompanyGame, string>>,
  /** The other way round: a game that turned the group off. */
  gameReplacedGroup: {
    'lap-race': 'The lap race has replaced the group on this ride.',
    round: 'The Delivery round has replaced the group on this ride.',
  } satisfies Readonly<Record<CompanyGame, string>>,
  // #1971: a race's own bots are the field. The switch is the rider's kept choice, so it stays.
  pacerNotInRace: 'No pacer in a lap race. It stays on for your other rides.',
  missing: {
    // ADR 0064 D-8.1: a circuit is raced alone against bots, and only that.
    circuit: 'No pacer or group ride on a built-in circuit: it is always a lap race against bots.',
    // A group's plan is solved over the whole road, and a pacer's course is built once.
    'open-world':
      'No pacer or group ride in the open world: both need a route that is fixed before you start.',
    // ADR 0065 D-8.1: a level is a Delivery round, and a ride is one or the other.
    level: 'No group ride on a Delivery level: it is always a Delivery round.',
  } satisfies Readonly<Record<CompanyMissing, string>>,
  draftSetting: 'Turn the draft on in Settings',
  pacerSettings: 'Set the pacer’s intensity',
  groupSettings: 'Set up the group',
} as const;

/** The id of the walkthrough's offer, which names its group of buttons (#3425). */
const GROUP_WALKTHROUGH_ID = 'oyl-game-group-walkthrough';

/** The group ride's words on the chooser — #3303; drafts for the owner's approval (ADR 0101 Q16). */
const GROUP_RIDE_CHOICE_TEXT = {
  label: 'Ride with a group',
  settings: 'The group',
  /**
   * What the group does, by the kind of ride chosen (#3420). Since #5057 it
   * says its riders are simulated.
   */
  hint: {
    'no-drop':
      'A line of simulated riders takes turns on the front and shelters you. Nobody is left behind: the group waits for you.',
    drop: 'A line of simulated riders takes turns on the front and shelters you. The group holds its pace: leave the draft and, after one warning, it rides on without you.',
    'soft-drop':
      'A line of simulated riders takes turns on the front and shelters you. The group waits for you on the flat, rides its own pace up a climb, and waits for you over the top.',
  } satisfies Readonly<Record<GroupRideKind, string>>,
  speed: (unit: string): string => `Group average speed, ${unit}`,
  size: 'Riders in the group, besides you',
  // #3700: the rider's pull, as the ride's own control shows a length (`pullLengthText`).
  pull: 'Your pull on the front',
  // The second sentence is said only where the ride draws its pull-length control (the owner's
  // ruling of 2026-12-09): theme.css hides it under the media query that hides that control.
  pullHint: 'How long each of your turns on the front lasts.',
  pullHintRide: 'You can change it while you ride.',
  kind: 'Kind of group ride',
  kinds: {
    'no-drop': 'No drop: the group waits for you',
    drop: 'Drop: the group rides on',
    'soft-drop': 'Soft drop: the group waits at the top of a climb',
  } satisfies Readonly<Record<GroupRideKind, string>>,
  // #3422: the coaching levels and the fade.
  coaching: 'Coaching',
  levels: {
    learn: 'Learn: every cue, with corrections',
    remind: 'Remind: only the cues that matter most',
    quiet: 'Quiet: no cue line, the strip shows your role',
  } satisfies Readonly<Record<CueLevel, string>>,
  fade: 'Fade the coaching',
  fadeHint: `After ${String(CUE_FADE_CLEAN_ROTATIONS)} clean turns in the line, Learn becomes Remind.`,
  suggested: 'A little below your own pace on your recent solo rides.',
  use: (speed: string, unit: string): string => `Use ${speed} ${unit}`,
} as const;

/**
 * Who the rider rides with — #5057: *Ride against a pacer* and *Ride with a
 * group*, the first thing on the chooser but a trainer that was not released.
 * Each switch's settings are in *Your ride* ({@link PacerSettings},
 * {@link GroupRideSettings}).
 *
 * One or the other (`GameView` §`choosePacer`, §`chooseGroup`), and the line
 * under them says so: before a press as a rule, and after one that turned the
 * other off, as what it did. It is a live region that is there from the start,
 * so the change is announced, and it describes both switches. ⚠️ The one
 * region is drawn on EVERY card, with words or without, so that choosing a
 * card that takes the switches away is announced too.
 *
 * It also says what else a press changed: a lap race or a Delivery round that
 * the group turned off, or that turned the group off, and that a lap race is
 * ridden without the pacer whose switch is still on. Both are the rider's kept
 * choices, so one race or round changes neither for the next visit. Another
 * road forgets the press (`RoutePicker`).
 *
 * ⚠️ **Where one is not offered, the line says so and why.** On a built-in
 * circuit and in the open world neither is, so there is a sentence and no
 * switch. On a level there is no group. Beside a workout, or with the draft
 * off, the group's switch stands disabled and is described by the reason
 * (#255), with the way to the draft's setting beside it.
 */
function CompanyControl(props: {
  readonly missing: CompanyMissing | undefined;
  readonly pacerOn: boolean;
  readonly onPacer: (value: boolean, groupOffered: boolean) => void;
  /** The group on offer, or `undefined` where there is none. */
  readonly group: GroupRideOffer | undefined;
  /** The game this ride is as the setup stands, or `undefined` for a ride with none. */
  readonly game: CompanyGame | undefined;
  /**
   * What the last press on this road replaced, whichever switch it was on. The
   * press that turns that switch off again clears it.
   */
  readonly replacement: Replacement | undefined;
  readonly onReplace: (by: 'pacer' | 'group', said: string | undefined) => void;
}): JSX.Element {
  const { missing, group, pacerOn, game, replacement } = props;
  const neither = missing === 'circuit' || missing === 'open-world';
  const groupOffered = group !== undefined && group.unavailable === undefined;
  const groupOn = groupOffered && group.chosen;
  const noPacerInRace = pacerOn && game === 'lap-race' ? COMPANY_TEXT.pacerNotInRace : undefined;
  /** Why there is no group here, where there is a reason to give. */
  const noGroup =
    missing !== undefined
      ? COMPANY_TEXT.missing[missing]
      : group?.unavailable === undefined
        ? undefined
        : GROUP_RIDE_UNAVAILABLE_TEXT[group.unavailable];
  const line =
    [noPacerInRace, noGroup].filter((each) => each !== undefined).join(' ') ||
    (group === undefined ? undefined : (replacement?.said ?? COMPANY_TEXT.either));
  const describedBy = line === undefined ? undefined : COMPANY_LINE_ID;
  /** What the group's switch says it replaced, or `undefined` where that is nothing. */
  const groupReplaces = (): string | undefined => {
    if (game !== undefined) {
      return pacerOn ? COMPANY_TEXT.groupReplacedBoth[game] : COMPANY_TEXT.groupReplacedGame[game];
    }
    return pacerOn ? COMPANY_TEXT.replaced.group : undefined;
  };
  return (
    <div
      className="oyl-chooser__company"
      {...(neither ? {} : { role: 'group', 'aria-label': COMPANY_TEXT.name })}
    >
      {neither ? null : (
        <div className="oyl-chooser__company-switches">
          <label>
            <input
              type="checkbox"
              role="switch"
              checked={pacerOn}
              // The reason a group is not offered is not about the pacer.
              aria-describedby={
                groupOffered || noPacerInRace !== undefined ? describedBy : undefined
              }
              onChange={(event) => {
                props.onReplace(
                  'pacer',
                  event.target.checked && groupOn ? COMPANY_TEXT.replaced.pacer : undefined,
                );
                props.onPacer(event.target.checked, groupOffered);
              }}
            />
            Ride against a pacer
          </label>
          {group === undefined ? null : (
            <label>
              <input
                type="checkbox"
                role="switch"
                checked={groupOn}
                disabled={!groupOffered}
                aria-describedby={describedBy}
                onChange={(event) => {
                  props.onReplace('group', event.target.checked ? groupReplaces() : undefined);
                  group.onChoose(event.target.checked);
                }}
              />
              {GROUP_RIDE_CHOICE_TEXT.label}
            </label>
          )}
        </div>
      )}
      <p className="oyl-chooser__company-line">
        <span id={COMPANY_LINE_ID} role="status">
          {line}
        </span>
        {group?.unavailable === 'draft-off' ? (
          <>
            {' '}
            <a href={hrefForSettingsGroup('games-and-world')}>{COMPANY_TEXT.draftSetting}</a>
          </>
        ) : null}
      </p>
    </div>
  );
}

/**
 * The group's average speed, size, kind and coaching — #3303, ADR 0101 D-1,
 * D-2.1 and D-3.4 — while its switch is on ({@link CompanyControl}).
 *
 * The refusal is the pacer's shape: `role="alert"`, and the speed box is
 * `aria-invalid` and described by it.
 */
function GroupRideSettings(props: {
  readonly settingsRef: Ref<HTMLDivElement>;
  readonly offer: GroupRideOffer;
  /** Whether *Ride* is unavailable now: a box refuses, or the trainer is being asked. */
  readonly starting: boolean;
  /** What *Ride* is described by, which the walkthrough's start is described by too. */
  readonly describedBy: string | undefined;
  /** Start the first-ride walkthrough (#3425). */
  readonly onWalkthrough: (choice: GroupRideChoice) => void;
}): JSX.Element {
  const { offer } = props;
  const problem = offer.asked.problem;
  const suggested = offer.suggested;
  const sizes = Array.from(
    { length: GROUP_RIDE_MOST_BOTS - GROUP_RIDE_LEAST_BOTS + 1 },
    (_, index) => GROUP_RIDE_LEAST_BOTS + index,
  );
  return (
    <div
      ref={props.settingsRef}
      tabIndex={-1}
      role="group"
      aria-labelledby={GROUP_SETTINGS_ID}
      aria-describedby={GROUP_KIND_HINT_ID}
      className="oyl-game__group-ride tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm"
    >
      <h4 id={GROUP_SETTINGS_ID} className="tw:m-0">
        {GROUP_RIDE_CHOICE_TEXT.settings}
      </h4>
      <p id={GROUP_KIND_HINT_ID} className="tw:m-0">
        {GROUP_RIDE_CHOICE_TEXT.hint[offer.kind]}
      </p>
      <label htmlFor={GROUP_SPEED_ID}>{GROUP_RIDE_CHOICE_TEXT.speed(offer.speedUnit)}</label>
      <p id={GROUP_AVERAGE_ID} className="tw:m-0">
        {offer.loop ? GROUP_RIDE_AVERAGE_TEXT.loop : GROUP_RIDE_AVERAGE_TEXT.route}
      </p>
      <Stepper name="group average speed" step={1} min={1}>
        <input
          id={GROUP_SPEED_ID}
          className="oyl-input"
          type="number"
          inputMode="decimal"
          min={1}
          step={1}
          value={offer.speed}
          aria-invalid={problem === undefined ? undefined : true}
          aria-describedby={
            problem === undefined ? GROUP_AVERAGE_ID : `${GROUP_AVERAGE_ID} ${GROUP_PROBLEM_ID}`
          }
          onChange={(event) => {
            offer.onSpeed(event.target.value);
          }}
        />
      </Stepper>
      {suggested === undefined ? null : (
        <div className="tw:flex tw:flex-col tw:items-start tw:gap-xs">
          <p id={GROUP_SUGGEST_ID} className="tw:m-0">
            {GROUP_RIDE_CHOICE_TEXT.suggested}
          </p>
          {/* #3423: a press, and the only way the suggestion reaches the box. */}
          <button
            type="button"
            className="oyl-button oyl-button--secondary"
            aria-describedby={GROUP_SUGGEST_ID}
            onClick={() => {
              offer.onSpeed(suggested);
            }}
          >
            {GROUP_RIDE_CHOICE_TEXT.use(suggested, offer.speedUnit)}
          </button>
        </div>
      )}
      <label htmlFor={GROUP_SIZE_ID}>{GROUP_RIDE_CHOICE_TEXT.size}</label>
      <select
        id={GROUP_SIZE_ID}
        className="oyl-input"
        value={String(offer.bots)}
        onChange={(event) => {
          offer.onBots(Number(event.target.value));
        }}
      >
        {sizes.map((size) => (
          <option key={size} value={String(size)}>
            {String(size)}
          </option>
        ))}
      </select>
      <label htmlFor={GROUP_PULL_ID}>{GROUP_RIDE_CHOICE_TEXT.pull}</label>
      <p id={GROUP_PULL_HINT_ID} className="tw:m-0">
        {GROUP_RIDE_CHOICE_TEXT.pullHint}{' '}
        <span className="oyl-game__group-pull-ride-note">
          {GROUP_RIDE_CHOICE_TEXT.pullHintRide}
        </span>
      </p>
      <select
        id={GROUP_PULL_ID}
        className="oyl-input"
        value={String(offer.pull)}
        aria-describedby={GROUP_PULL_HINT_ID}
        onChange={(event) => {
          offer.onPull(Number(event.target.value));
        }}
      >
        {GROUP_PULL_SECONDS_CHOICES.map((seconds) => (
          <option key={seconds} value={String(seconds)}>
            {pullLengthText(seconds)}
          </option>
        ))}
      </select>
      <label htmlFor={GROUP_KIND_ID}>{GROUP_RIDE_CHOICE_TEXT.kind}</label>
      <select
        id={GROUP_KIND_ID}
        className="oyl-input"
        value={offer.kind}
        onChange={(event) => {
          const kind = event.target.value;
          if (isGroupRideKind(kind)) offer.onKind(kind);
        }}
      >
        {GROUP_RIDE_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {GROUP_RIDE_CHOICE_TEXT.kinds[kind]}
          </option>
        ))}
      </select>
      <label htmlFor={GROUP_COACHING_ID}>{GROUP_RIDE_CHOICE_TEXT.coaching}</label>
      <select
        id={GROUP_COACHING_ID}
        className="oyl-input"
        value={offer.coaching}
        onChange={(event) => {
          const chosen = CUE_LEVELS.find((level) => level === event.target.value);
          if (chosen !== undefined) offer.onCoaching(chosen);
        }}
      >
        {CUE_LEVELS.map((level) => (
          <option key={level} value={level}>
            {GROUP_RIDE_CHOICE_TEXT.levels[level]}
          </option>
        ))}
      </select>
      {offer.coaching === 'learn' ? (
        <>
          <label>
            <input
              type="checkbox"
              role="switch"
              checked={offer.fade}
              aria-describedby={GROUP_FADE_HINT_ID}
              onChange={(event) => {
                offer.onFade(event.target.checked);
              }}
            />
            {GROUP_RIDE_CHOICE_TEXT.fade}
          </label>
          <p id={GROUP_FADE_HINT_ID} className="tw:m-0">
            {GROUP_RIDE_CHOICE_TEXT.fadeHint}
          </p>
        </>
      ) : null}
      {offer.walkthrough !== undefined ? (
        <GroupWalkthroughControl
          offer={offer.walkthrough}
          starting={props.starting}
          describedBy={props.describedBy}
          onWalkthrough={props.onWalkthrough}
        />
      ) : null}
      {problem === undefined ? null : (
        <p className="oyl-game__problem tw:m-0" id={GROUP_PROBLEM_ID} role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/**
 * The first-ride walkthrough on the group ride's setup — #3425. Until it is
 * seen on this device: a sentence and two buttons, *Show me how it works* and
 * *Skip*, a named group. After: the one button, the setup's own entry, at any
 * time. Never forced: nothing here is in *Ride*'s way. The start is *Ride*'s,
 * unavailable when *Ride* is and described by what *Ride* is (#255's rule),
 * and *Skip* keeps the answer on the device.
 */
function GroupWalkthroughControl(props: {
  readonly offer: GroupWalkthroughOffer;
  readonly starting: boolean;
  readonly describedBy: string | undefined;
  readonly onWalkthrough: (choice: GroupRideChoice) => void;
}): JSX.Element {
  const { offer } = props;
  const show = (
    <Button
      variant="secondary"
      unavailable={props.starting}
      describedBy={props.describedBy}
      onClick={() => {
        if (!props.starting) props.onWalkthrough(offer.choice);
      }}
    >
      {GROUP_WALKTHROUGH_OFFER_TEXT.show}
    </Button>
  );
  if (offer.seen) return <div className="tw:flex tw:flex-wrap tw:gap-xs">{show}</div>;
  return (
    <div
      role="group"
      aria-labelledby={GROUP_WALKTHROUGH_ID}
      className="tw:flex tw:flex-col tw:items-start tw:gap-xs"
    >
      <p id={GROUP_WALKTHROUGH_ID} className="tw:m-0">
        {GROUP_WALKTHROUGH_OFFER_TEXT.prompt}
      </p>
      <div className="tw:flex tw:flex-wrap tw:gap-xs">
        {show}
        <Button variant="tertiary" onClick={offer.onSkip}>
          {GROUP_WALKTHROUGH_OFFER_TEXT.skip}
        </Button>
      </div>
    </div>
  );
}

/**
 * The words of the pacer's settings — #5057. ⚠️ **Draft wording for the
 * owner's approval.** The number is the box's own first one.
 */
export const PACER_SETTINGS_TEXT = {
  heading: 'The pacer',
  hint:
    `Not sure? Start at ${String(DEFAULT_PACER_INTENSITY)}. To ride near your own pace, divide ` +
    'the watts you usually hold by your weight in kilograms.',
} as const;

/**
 * How hard the pacer rides, while its switch is on ({@link CompanyControl}).
 *
 * In the loadout, once for the ride: a pacer belongs to the ride, where a
 * ghost belongs to a particular road — it is *your* previous attempt on
 * *that* route, which is why the ghost's box follows the chosen card.
 *
 * #2338: the box shows only while the pacer is on, the rule #2330 sets for the
 * wind boxes. What was typed survives off and on again, because the value is
 * `GameView` state, not the input's own.
 */
function PacerSettings(props: {
  readonly settingsRef: Ref<HTMLDivElement>;
  readonly intensity: string;
  readonly onIntensity: (value: string) => void;
  readonly problem: string | undefined;
  readonly aiPacer?: AiPacerControl | undefined;
}): JSX.Element {
  return (
    <div
      ref={props.settingsRef}
      tabIndex={-1}
      role="group"
      aria-labelledby={PACER_SETTINGS_ID}
      className="oyl-game__pacer tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm"
    >
      <h4 id={PACER_SETTINGS_ID} className="tw:m-0">
        {PACER_SETTINGS_TEXT.heading}
      </h4>
      <p id={PACER_HINT_ID} className="tw:m-0">
        {PACER_SETTINGS_TEXT.hint}
      </p>
      <label htmlFor={PACER_INTENSITY_ID}>Pacer intensity, watts per kilogram</label>
      <Stepper
        name="pacer intensity"
        step={0.1}
        min={MINIMUM_INTENSITY_WATTS_PER_KILOGRAM}
        max={MAXIMUM_INTENSITY_WATTS_PER_KILOGRAM}
      >
        <input
          id={PACER_INTENSITY_ID}
          className="oyl-input"
          type="number"
          // `inputMode` rather than only `type`, because this is read and typed
          // on a phone clamped to a handlebar: a decimal keypad is the
          // difference between 2.5 and 25 at the moment a rider is setting up.
          inputMode="decimal"
          min={MINIMUM_INTENSITY_WATTS_PER_KILOGRAM}
          max={MAXIMUM_INTENSITY_WATTS_PER_KILOGRAM}
          step={0.1}
          value={props.intensity}
          // ⚠️ **The two attributes that make the refusal part of the control
          // rather than text near it — #255.** A `role="alert"` is announced
          // once, when it appears. A rider who tabs *back* to this box
          // afterwards heard "Pacer intensity, watts per kilogram, 70" and
          // nothing about why nothing worked; `aria-describedby` is what makes
          // the reason travel with the field, every time it is reached, and
          // `aria-invalid` is what says the value in it is the problem.
          aria-invalid={props.problem === undefined ? undefined : true}
          // #5057: and what number to start at, for a rider who has none.
          aria-describedby={
            props.problem === undefined ? PACER_HINT_ID : `${PACER_HINT_ID} ${PACER_PROBLEM_ID}`
          }
          onChange={(event) => {
            props.onIntensity(event.target.value);
          }}
        />
      </Stepper>
      {/*
        ⚠️ `min`/`max` above are a hint to the browser and nothing more — they
        are trivially bypassed by typing, and they do not exist at all for the
        rider who pastes. The refusal that counts is `pacerChoice`'s, which is
        `botPacerPlan`'s own bounds, and it is what blocks the ride control.

        Rendered only when there is a problem, which is also what keeps the two
        `aria-describedby` references above and on *Ride* from dangling:
        the attribute and the element it names appear and disappear together,
        under the same condition.
      */}
      {props.problem === undefined ? null : (
        <p className="oyl-game__problem tw:m-0" id={PACER_PROBLEM_ID} role="alert">
          {props.problem}
        </p>
      )}
      {props.aiPacer !== undefined ? <AiPacerControls control={props.aiPacer} /> : null}
    </div>
  );
}

/** What the chooser draws the rider's *Draft* from — #2967. @see DraftControl */
interface DraftOffer {
  /** Whether the rider takes a draft: `rider-draft-preference.ts`, as this device last kept it. */
  readonly on: boolean;
  readonly onChange: (value: boolean) => void;
  /**
   * Whether this device drafts at all: ADR 0066 D-6's switch in Settings
   * (`solo-draft-preference.ts`). Off, there is no draft to decline, and the
   * chooser says so in place of the switch.
   */
  readonly onDevice: boolean;
}

/**
 * Whether the rider takes a draft on this ride — #2967, the owner's request
 * after the AI pacer ride of 2026-11-20. Beside *Ride against a pacer*, for
 * the pacer, the rider's own ghost and a lap race's bots alike, and kept on
 * this device for the next ride.
 *
 * Off, the rider is ridden at `k = 1` and the effort shown and felt is their
 * own; a lap race's bots still draft each other. The line under the switch
 * says both, and that the trainer is never sent a draft (ADR 0066 D-7). With
 * the Settings switch off there is no draft at all, so the switch is not
 * offered and one line says where the draft was turned off.
 */
function DraftControl(props: { readonly offer: DraftOffer }): JSX.Element {
  const { offer } = props;
  if (!offer.onDevice) {
    return (
      <div className="oyl-game__draft tw:mb-sm">
        <p className="tw:m-0">{DRAFT_TEXT.offOnDevice}</p>
      </div>
    );
  }
  return (
    <div className="oyl-game__draft tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={offer.on}
          onChange={(event) => {
            offer.onChange(event.target.checked);
          }}
        />
        {DRAFT_TEXT.switch}
      </label>
      {offer.on ? null : <p className="tw:m-0">{DRAFT_TEXT.off}</p>}
    </div>
  );
}

/** The *Draft* choice's words on the chooser — #2967. ⚠️ Draft wording for the owner. */
const DRAFT_TEXT = {
  switch: 'Draft behind the pacer, your best and the bots',
  off:
    'No draft for you on this ride: your speed is your own effort. Bots in a lap race still ' +
    'draft each other. Your trainer is never sent a draft.',
  offOnDevice: 'The draft is off on this device, in Settings, so you ride with none.',
} as const;

/** What the chooser draws the AI pacer from — #2712. @see AiPacerControls */
interface AiPacerControl {
  readonly on: boolean;
  readonly onChange: (value: boolean) => void;
  /** What the instance last said, `'asking'` while it is asked, `undefined` before. */
  readonly status: PacerStatus | 'asking' | undefined;
  readonly onConsent: () => void;
  readonly onWithdraw: () => void;
}

/**
 * The AI pacer's switch and its consent — #2712, ADR 0072 D-1.
 *
 * The consent names the place, as ADR 0071 D-5.2 has it: the rider's
 * instance and its local model's address, both as the instance said them.
 * It says what is sent and what is not, and that the trainer is never
 * steered by it. Until the rider agrees, the pacer rides as it always has
 * (D-1.4): the switch alone sends nothing but the status question.
 */
function AiPacerControls(props: { readonly control: AiPacerControl }): JSX.Element {
  const { control } = props;
  const status = control.status;
  return (
    <div className="oyl-game__ai-pacer tw:flex tw:flex-col tw:items-start tw:gap-xs">
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={control.on}
          onChange={(event) => {
            control.onChange(event.target.checked);
          }}
        />
        {AI_PACER_TEXT.switch}
      </label>
      {!control.on ? null : status === 'asking' || status === undefined ? (
        <p className="tw:m-0">{AI_PACER_TEXT.asking}</p>
      ) : status.kind === 'unconfirmed' ? (
        // #3983: the hosted sign-up held the consent; the pacer rides as usual.
        <p className="tw:m-0">{`${AI_PACER_TEXT.unconfirmed} ${ACCOUNT_UNCONFIRMED_TEXT}`}</p>
      ) : status.kind === 'unavailable' ? (
        <p className="tw:m-0">{AI_PACER_TEXT.unavailable}</p>
      ) : status.kind === 'not-offered' ? (
        <p className="tw:m-0">{AI_PACER_TEXT.notOffered}</p>
      ) : status.consented ? (
        <>
          <p className="tw:m-0">
            {status.hosted === true ? AI_PACER_TEXT.hostedConsented : AI_PACER_TEXT.consented}
          </p>
          <Button variant="secondary" onClick={control.onWithdraw}>
            {AI_PACER_TEXT.withdraw}
          </Button>
        </>
      ) : (
        <>
          <p className="tw:m-0">
            {(status.hosted === true ? aiPacerHostedConsentText : aiPacerConsentText)(
              status.instance,
              status.modelAddress,
            )}
          </p>
          <Button onClick={control.onConsent}>{AI_PACER_TEXT.consent}</Button>
        </>
      )}
    </div>
  );
}

/** The AI pacer's words on the chooser — #2712; the switch and the consented line are the owner's of ADR 0083 R-7. */
const AI_PACER_TEXT = {
  switch: 'Let the AI on your server coach you through the pacer',
  asking: 'Asking your instance…',
  unavailable: 'Your instance could not be reached. The pacer rides as usual.',
  notOffered: 'Your instance offers you no AI model now. The pacer rides as usual.',
  // #3983: draft, said before the hosted hold's sentence.
  unconfirmed: 'The pacer rides as usual.',
  consented:
    'The AI will coach you on this ride. Write-ups on your server wait until the ride ends.',
  /** #4004: on the project's hosted instance. Approved by the owner on 2026-12-09. */
  hostedConsented:
    'The AI will coach you on this ride, within your monthly AI minutes. When they are used, ' +
    'the pacer rides as usual.',
  consent: 'Allow the AI pacer',
  withdraw: 'Withdraw consent',
} as const;

/**
 * What the rider agrees to, naming the place: the instance and its model's
 * address, as the instance said them (ADR 0071 D-5.2, applied by ADR 0072 D-1.3).
 * #2760 widened what is sent to cadence and heart rate: draft wording, for the
 * owner to approve from screenshots.
 */
function aiPacerConsentText(instance: string, modelAddress: string): string {
  return (
    `At the start of the ride and then about once every 30 to 60 seconds, this ride sends your ` +
    `gap to the pacer, whether you are in its draft, the grade ahead, the pacer's last few ` +
    `lines and, from the sensors you have paired, your power per kilogram, cadence and heart ` +
    `rate, with how they are trending and their zones if you set thresholds, to the AI model at ${modelAddress}, run by your instance ` +
    `${instance}. No place, no name and nothing of your trainer is sent. ` +
    // #2835, ADR 0083: the AI no longer picks how the pacer rides, so the consent stops saying so.
    `The app picks how the pacer rides; the AI writes a short line for you and never sets your ` +
    `trainer. The same consent lets AI bots race you. You can withdraw it here at any time.`
  );
}

/**
 * {@link aiPacerConsentText} on the project's hosted instance (#4004): the
 * same list of what is sent, to the AI service it reaches on its own key, and
 * what the monthly minutes mean. Approved by the owner on 2026-12-09, except
 * the clause on a request the safety checks flag (#4002), which waits.
 */
function aiPacerHostedConsentText(instance: string, service: string): string {
  return (
    `At the start of the ride and then about once every 30 to 60 seconds, this ride sends your ` +
    `gap to the pacer, whether you are in its draft, the grade ahead, the pacer's last few ` +
    `lines and, from the sensors you have paired, your power per kilogram, cadence and heart ` +
    `rate, with how they are trending and their zones if you set thresholds, to your ` +
    `instance ${instance}, which asks the AI service at ${service} on its own key. That ` +
    `service is not yours and not ours, and is asked to keep none of it, but may keep a request ` +
    `its safety checks flag. No place, no name and nothing of your trainer is sent. ` +
    `The app picks how the pacer rides; the AI writes a short line for you and never sets your ` +
    `trainer. Each minute of the ride in which the pacer asks the AI a question counts against ` +
    `your monthly AI minutes; when they are used, or the instance's AI budget for the month ` +
    `is, the pacer rides as usual. ` +
    `The same consent lets AI bots race you. You can withdraw it here at any time.`
  );
}

/**
 * Where the rider's hands are — #365.
 *
 * ⚠️ **A choice of three rather than three numbers** — a `<select>` until
 * #994, a segmented radio group since, so all three are on the screen at
 * once and each is a 44 px target — and the labels name hands
 * rather than square metres: a drag area is a wind-tunnel measurement nobody
 * knows about themselves, and #365's first criterion is that the choice be
 * rider-facing. `rider.ts` §`ridingPositionDragArea` is where each one becomes
 * a `c_d · A`, and it says why they are the game's own numbers rather than
 * `packages/physics`'.
 *
 * ⚠️ **No refusal branch, unlike the pacer and the wind beside it**, because
 * there is nothing to refuse: every option is one of three this file rendered,
 * so a value that is not one of them cannot come off the control. That is what
 * `pacer-choice.ts` and `wind-choice.ts` exist for and why this has no
 * counterpart.
 */
function PositionControl(props: {
  readonly position: RidingPosition;
  readonly onPosition: (value: RidingPosition) => void;
}): JSX.Element {
  return (
    <div className="oyl-game__position tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
      {/* #4007: a stack, one full-width option to a row — the labels are
          sentences, and three of them in a row fell one-then-two on a phone. */}
      <fieldset className="oyl-segmented oyl-segmented--stacked tw:mb-0 tw:self-stretch">
        <legend>How you are riding</legend>
        <div className="oyl-segmented__options">
          {RIDING_POSITION_ORDER.map((id) => (
            <label key={id} htmlFor={`oyl-position-${id}`}>
              <input
                type="radio"
                id={`oyl-position-${id}`}
                name="oyl-riding-position"
                value={id}
                checked={props.position === id}
                onChange={() => {
                  props.onPosition(id);
                }}
              />
              {RIDING_POSITIONS[id].label}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/**
 * The ride's light and weather — #3281: five options, so chips, as the lap
 * race's bot tiers are (`theme.css` §`.oyl-segmented` stops at three). The
 * hint says what it does not do.
 */
function RideSkyControl(props: { readonly offer: RideSkyOffer }): JSX.Element {
  return (
    <div className="oyl-game__sky tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
      <fieldset className="oyl-chips tw:mb-0">
        <legend>{RIDE_SKY_TEXT.legend}</legend>
        <div className="oyl-chips__options">
          {RIDE_SKY_CHOICES.map((choice) => (
            <label key={choice} htmlFor={`oyl-ride-sky-${choice}`}>
              <input
                type="radio"
                id={`oyl-ride-sky-${choice}`}
                name="oyl-ride-sky"
                value={choice}
                checked={props.offer.chosen === choice}
                aria-describedby={RIDE_SKY_HINT_ID}
                onChange={() => {
                  props.offer.onChoose(choice);
                }}
              />
              {RIDE_SKY_TEXT[choice]}
            </label>
          ))}
        </div>
      </fieldset>
      <p id={RIDE_SKY_HINT_ID} className="tw:m-0">
        {RIDE_SKY_TEXT.hint}
      </p>
    </div>
  );
}

/**
 * Whether there is a wind, how strong, and where from — #326.
 *
 * In the loadout, beside {@link PacerSettings} and for its reason: a wind
 * belongs to the ride rather than to a route.
 *
 * ⚠️ **The speed's unit label arrives as a prop and is not written here.**
 * #238's fifth criterion and `units/no-inline-units.ts`: this client has
 * exactly one place a number becomes a unit, and a `km/h` typed into a label
 * on this screen is the defect that rule was written after finding in the HUD.
 *
 * ⚠️ **The direction is a bearing in degrees rather than a compass point.**
 * A "north-west" picker would need a name-to-bearing table that nothing else
 * in this program has, and the game screen is not where a new vocabulary
 * should be introduced; a number box maps one-for-one onto `DegreesBearing`
 * and onto what a forecast quotes.
 */
function WindControls(props: {
  readonly withWind: boolean;
  readonly onWind: (value: boolean) => void;
  readonly speed: string;
  readonly onSpeed: (value: string) => void;
  readonly fromBearing: string;
  readonly onFromBearing: (value: string) => void;
  readonly speedUnit: string;
  readonly problem: string | undefined;
  /** Which box {@link problem} is about. @see markedFor */
  readonly field: WindProblemField | undefined;
}): JSX.Element {
  /**
   * The validity attributes for one box: set on the box the refusal is
   * **about**, and on no other.
   *
   * ⚠️ Marking both boxes was the first version of this, and it is wrong in a
   * way only a screen reader hears: a rider who left the speed blank was told
   * their perfectly good direction was invalid too, and following its
   * `aria-describedby` took them to a sentence about the speed. #255's pattern
   * is one refusal and one box, so it carries no answer for a second box; this
   * is that answer.
   */
  const markedFor = (
    field: WindProblemField,
  ): {
    readonly 'aria-invalid': true | undefined;
    readonly 'aria-describedby': string | undefined;
  } =>
    props.field === field
      ? { 'aria-invalid': true, 'aria-describedby': WIND_PROBLEM_ID }
      : { 'aria-invalid': undefined, 'aria-describedby': undefined };
  return (
    <div className="oyl-game__wind tw:flex tw:flex-col tw:items-start tw:gap-xs tw:mb-sm">
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={props.withWind}
          onChange={(event) => {
            props.onWind(event.target.checked);
          }}
        />
        Ride in a wind
      </label>
      {/*
        #2330: the two boxes are shown only while the switch is on. Off, the
        speed box sat empty under it and read as a value the rider still owed;
        `windChoice` reads neither box while no wind is asked for, so there is
        nothing to show. What was typed survives a switch off and on again,
        because the values live in `GameView`, not in these inputs.
      */}
      {props.withWind ? (
        <>
          <div className="tw:flex tw:flex-col tw:items-start tw:gap-xs">
            <label htmlFor={WIND_SPEED_ID}>{`Wind speed, ${props.speedUnit}`}</label>
            <Stepper name="wind speed" step={1} min={0}>
              <input
                id={WIND_SPEED_ID}
                className="oyl-input"
                type="number"
                inputMode="decimal"
                min={0}
                step={0.1}
                value={props.speed}
                {...markedFor('speed')}
                onChange={(event) => {
                  props.onSpeed(event.target.value);
                }}
              />
            </Stepper>
          </div>
          <div className="tw:flex tw:flex-col tw:items-start tw:gap-xs">
            <label htmlFor={WIND_BEARING_ID}>Wind direction, degrees it blows from</label>
            <Stepper name="wind direction" step={15} min={0} max={MAXIMUM_BEARING_DEGREES}>
              <input
                id={WIND_BEARING_ID}
                className="oyl-input"
                type="number"
                inputMode="numeric"
                min={0}
                max={MAXIMUM_BEARING_DEGREES}
                step={1}
                value={props.fromBearing}
                {...markedFor('fromBearing')}
                onChange={(event) => {
                  props.onFromBearing(event.target.value);
                }}
              />
            </Stepper>
          </div>
        </>
      ) : null}
      {/*
        Rendered only when there is a problem, which is what keeps every
        `aria-describedby` naming {@link WIND_PROBLEM_ID} — here and on
        *Ride* — from dangling: the attribute and the element it names
        appear and disappear together, under one condition.
      */}
      {props.problem === undefined ? null : (
        <p className="oyl-game__problem tw:m-0" id={WIND_PROBLEM_ID} role="alert">
          {props.problem}
        </p>
      )}
    </div>
  );
}
