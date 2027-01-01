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
 *
 * ## Since #3642, a list of groups
 *
 * The screen had grown to eight cards, 24 sections and 127 controls — 6,357 px
 * at 1280×800 on an empty device, 7.9 screens. It is now a list of the groups
 * in `settings/groups.ts` beside the chosen one, and each group's sections are
 * in their own file under `settings/`, moved there unchanged. This file is the
 * composition, the props every group is handed, and the exports other modules
 * have always read from here.
 */

import type { JSX, ReactNode } from 'react';

import type { Kilograms } from '@onyourleft/domain';
import type { BicyclePaint, KitColour, RiderBody, UnitSystem } from '@onyourleft/store';

import type { AthleteBicyclePaintPort } from '../athlete/bicycle-paint-port';
import type { AthleteKitColourPort } from '../athlete/kit-colour-port';
import type { AthleteRiderBodyPort } from '../athlete/rider-body-port';
import type { MaskedWordsPort } from '../athlete/masked-words-port';
import type { CalorieInputsPort } from '../athlete/calorie-inputs-port';
import type { WorkoutGoalsPort } from '../workout-goals/workout-goals-port';
import type { RiderTextPort } from '../rider-text/rider-text-port';
import type { AthleteMassPort } from '../athlete/store-port';
import type { InstancePort } from '../instance/instance-port';
// The parts' own files, not the kit's index: the index names every part, and
// a part these cards do not draw is not this screen's to pull into a bundle.
import { Hills } from '../design/illustration/Hills';
import { RoadRibbon } from '../design/illustration/RoadRibbon';
import { Sky } from '../design/illustration/Sky';
import type { ThemeStorage } from '../design/theme-selection';
import type { StorageManagerLike } from '../support/persistent-storage';
import { ListDetail, SELECTED_HEADING_ID, useTwoPanes } from '../shell/ListDetail';
import { useOffered } from '../shell/offered';
import { hrefFor, hrefForSettingsGroup, routeById } from '../shell/routes';
import type { PreferenceStorage } from '../game/hud/announce-preference';
import type { CueOutput } from '../game/audio-port';
import type { UnitsPort } from '../units/store-port';
import type { BasemapConfig } from '../map/basemap';
import type { RoutingGraphConfig } from '../routing/browser-graph';
import type { TerrainConfig } from '../terrain/config';

import { AiAnalysisGroup } from './settings/AiAnalysisGroup';
import { GamesAndWorldGroup } from './settings/GamesAndWorldGroup';
import {
  SETTINGS_GROUPS,
  settingsGroup,
  settingsGroups,
  type SettingsGroupId,
} from './settings/groups';
import { LookAndSoundGroup } from './settings/LookAndSoundGroup';
import { MapsGroup } from './settings/MapsGroup';
import { RideScreenGroup } from './settings/RideScreenGroup';
import { ServerAndStorageGroup } from './settings/ServerAndStorageGroup';
import { WorkoutGoalsGroup } from './settings/WorkoutGoalsGroup';
import { YouGroup } from './settings/YouGroup';

// Every export other modules have read from this file, kept here (#3642).
export * from './settings/YouGroup';
export * from './settings/LookAndSoundGroup';
export * from './settings/RideScreenGroup';
export * from './settings/GamesAndWorldGroup';
export * from './settings/MapsGroup';
export * from './settings/ServerAndStorageGroup';
export { ANNOUNCEMENTS_NOT_KEPT, ANNOUNCEMENTS_SAVED } from './settings/shared';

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
  /** The bicycle's paint: its write (#5046). `undefined` where this browser has no local store. */
  readonly bicycle?: AthleteBicyclePaintPort | undefined;
  /** The paint chosen, or `undefined` where the rider never chose — shown as the default, which is what they ride. */
  readonly bicyclePaint?: BicyclePaint | undefined;
  /** Told when the choice should be ridden: only after the store has answered with a written row. */
  readonly onBicyclePaintChange?: ((paint: BicyclePaint | undefined) => void) | undefined;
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
   * The routing graph this build routes a drawn route on (#2734), so the
   * map-tiles panel can say what the tile host's record of it shows (#4843).
   * `undefined` for a build that routes nothing in the app.
   */
  readonly routingGraph?: RoutingGraphConfig | undefined;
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
   * Whether a ride is being recorded or is paused, asked when Settings → You
   * opens: a browser downloads no picture of the rider during one (#5305).
   */
  readonly rideInProgress?: (() => boolean) | undefined;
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
  /**
   * The chosen group's id, from the address (`#/settings/selected/<id>`), or
   * `undefined` on `#/settings` — #3642. Any string: one that names no group
   * here says so ({@link NO_SETTINGS_GROUP_TEXT}).
   */
  readonly selection?: string | undefined;
}

/**
 * What the detail pane says at an address that names no group — an unknown
 * one, or AI analysis where an instance is not offered (#3642). ⚠️ Not
 * `NOT_ON_IOS_YET_TEXT`: App Review must not meet a "coming later" line
 * (#3627's reasoning). Draft wording for the owner.
 */
export const NO_SETTINGS_GROUP_TEXT = 'There is no settings group at this address.';

/** The heading over {@link NO_SETTINGS_GROUP_TEXT}, which focus moves to. Draft wording. */
export const NO_SETTINGS_GROUP_HEADING = 'Settings group not found';

/** What the list's back link says, and the not-found page's way back. */
export const ALL_SETTINGS_TEXT = 'All settings';

/** The list pane's heading, and so its region's name. */
export const SETTINGS_GROUPS_LABEL = 'Settings groups';

/**
 * The sentences on this screen that are never tucked behind a section's ⓘ
 * disclosure — #666: the union of every group's (`settings/groups.ts`
 * §`keptVisible`), kept under its old name for the modules that read it.
 * `a11y/kept-visible.a11y.test.tsx` holds each group's own list in that group.
 */
export const SETTINGS_KEPT_VISIBLE: readonly string[] = SETTINGS_GROUPS.flatMap(
  (group) => group.keptVisible,
);

/** Each group's picture beside its `h2`: the kit's parts the old cards drew (#942). */
const GROUP_PICTURES: Readonly<Record<SettingsGroupId, ReactNode>> = {
  you: (
    <>
      <Sky />
      <RoadRibbon />
    </>
  ),
  'look-and-sound': <Sky />,
  'ride-screen': (
    <>
      <Sky clouds={false} />
      <Hills />
      <RoadRibbon />
    </>
  ),
  'games-and-world': (
    <>
      <Sky sun={false} />
      <Hills seed={1} />
    </>
  ),
  maps: (
    <>
      <Sky clouds={false} />
      <Hills seed={3} />
      <RoadRibbon />
    </>
  ),
  'ai-analysis': (
    <>
      <Sky sun={false} clouds={false} />
      <Hills seed={4} />
    </>
  ),
  'workout-goals': (
    <>
      <Sky sun={false} />
      <Hills seed={5} />
      <RoadRibbon />
    </>
  ),
  'server-and-storage': (
    <>
      <Sky clouds={false} />
      <Hills seed={2} />
    </>
  ),
};

/**
 * Settings — a list of groups beside the chosen one (#3642), on the list–detail
 * layout (`shell/ListDetail.tsx`, #670).
 *
 * - **One pane** (a phone, an upright tablet): `#/settings` is the list alone,
 *   and choosing a row replaces it with that group and an *All settings* link
 *   back. No group is rendered at all until one is chosen, so the list is the
 *   page and holds no form control.
 * - **Two panes** (a landscape tablet): `#/settings` shows the list with **You**
 *   beside it and the You row `aria-current`, without rewriting the address —
 *   a reload and Back behave as they do on Activities.
 */
export function SettingsView(props: SettingsViewProps): JSX.Element {
  const { selection } = props;
  const offered = useOffered();
  const two = useTwoPanes();
  const route = routeById('settings');
  const groups = settingsGroups(offered);
  // At two panes with nothing chosen, the first group is beside the list.
  const shownId = selection ?? (two ? groups[0]?.id : undefined);
  const shown = shownId === undefined ? undefined : settingsGroup(shownId, offered);

  const list = (
    <ul className="oyl-pane-list oyl-settings-groups">
      {groups.map((group) => (
        <li key={group.id} className="oyl-pane-list__item">
          <a
            href={hrefForSettingsGroup(group.id)}
            data-oyl-select={group.id}
            aria-current={group.id === shown?.id ? 'true' : undefined}
            aria-describedby={`oyl-settings-group-${group.id}`}
          >
            {group.label(offered)}
          </a>
          <p id={`oyl-settings-group-${group.id}`} className="oyl-muted tw:mb-0">
            {group.line(offered)}
          </p>
        </li>
      ))}
    </ul>
  );

  const detail =
    shownId === undefined ? null : shown === undefined ? (
      // The shape of every list–detail route's "not found" (a ride, a route,
      // a workout): a heading that ends "not found", then what it means.
      <div className="oyl-selected">
        <h2 id={SELECTED_HEADING_ID} tabIndex={-1}>
          {NO_SETTINGS_GROUP_HEADING}
        </h2>
        <p>
          {NO_SETTINGS_GROUP_TEXT}
          {/* At one pane the layout's own back link above the heading says the
              same words and goes to the same place, so it is not said twice. */}
          {two ? (
            <>
              {' '}
              <a href={hrefFor(route)}>{ALL_SETTINGS_TEXT}</a>
            </>
          ) : null}
        </p>
      </div>
    ) : (
      <SettingsCard title={shown.label(offered)} picture={GROUP_PICTURES[shown.id]}>
        <SettingsGroupSections id={shown.id} {...props} />
      </SettingsCard>
    );

  return (
    <ListDetail
      route={route}
      selection={selection}
      listLabel={SETTINGS_GROUPS_LABEL}
      detailLabel={shown?.label(offered) ?? 'Settings group'}
      backLabel={ALL_SETTINGS_TEXT}
      detailWithoutSelection={false}
      list={list}
      detail={detail}
    />
  );
}

/** One group's sections, handed the ports and values they read. */
function SettingsGroupSections({
  id,
  ...props
}: SettingsViewProps & { readonly id: SettingsGroupId }): JSX.Element {
  switch (id) {
    case 'you':
      return <YouGroup {...props} />;
    case 'look-and-sound':
      return <LookAndSoundGroup {...props} />;
    case 'ride-screen':
      return <RideScreenGroup {...props} />;
    case 'games-and-world':
      return <GamesAndWorldGroup {...props} />;
    case 'maps':
      return <MapsGroup {...props} />;
    case 'ai-analysis':
      return <AiAnalysisGroup {...props} />;
    case 'workout-goals':
      return <WorkoutGoalsGroup {...props} />;
    case 'server-and-storage':
      return <ServerAndStorageGroup {...props} />;
  }
}

/**
 * The chosen group's card — #942's titled card, epic #935, which since #3642
 * holds one group rather than a run of a long page.
 *
 * The title is the group's `h2`, carrying {@link SELECTED_HEADING_ID} so that
 * choosing a group moves focus to it (`ListDetail`), and each section inside
 * it an `h3`. The picture is the illustration kit's, `aria-hidden` by the
 * kit's own rule, and sits BESIDE the title rather than around anything: no
 * sentence is inside an illustration's wrapper (`a11y/kept-visible.a11y.test.tsx`
 * fails one that is). The card's box is token utilities over `surface`, the
 * surface every section already sat on, so no new contrast pair; `theme.css`
 * §`.oyl-settings-card` takes each section's own panel chrome off inside it
 * and rules a line between them.
 */
function SettingsCard({
  title,
  picture,
  children,
}: {
  readonly title: string;
  readonly picture: ReactNode;
  readonly children: ReactNode;
}): JSX.Element {
  // The title stands ABOVE the card, at the head of the pane, so it is level
  // with the list's heading beside it (#730, `list-detail.browser.spec.ts`):
  // inside the card’s padding it sat 27 px lower, and centred on the picture
  // 3 px lower, so the two start at the top. And a `div`, not a named
  // `section`: the detail pane is already the region named for the group
  // (`ListDetail`'s `detailLabel`), and a second landmark of the same name is
  // one `a11y/audit.ts` refuses.
  return (
    <>
      <div className="tw:flex tw:items-start tw:gap-sm tw:mb-md">
        <span className="oyl-settings-card__picture">{picture}</span>
        <h2 id={SELECTED_HEADING_ID} tabIndex={-1} className="tw:mt-0 tw:mb-0">
          {title}
        </h2>
      </div>
      <div className="oyl-settings-card tw:bg-surface-raised tw:rounded-card">{children}</div>
    </>
  );
}
