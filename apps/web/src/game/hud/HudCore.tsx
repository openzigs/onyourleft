// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ride HUD that every ride shows — the readings, the elevation strip, the
 * route's second figure, *Pause* and *End ride*, the announcer's region, the
 * notices and the map credit — split out of `HudPanel.tsx` by #1650.
 *
 * `HudPanel.tsx`'s header is this component's: what the use context forces,
 * the four opaque panels and their order, and why it is DOM over the canvas.
 * Read it there; nothing it says changed.
 *
 * ## Why it is its own module — #1650
 *
 * The demo (epic #1643) shows its scripted riders' numbers through the real
 * ride HUD, never a copy. But `HudPanel` renders a room's report and
 * standings, which import `net/`, a workout's strip, and the units context,
 * which imports `@onyourleft/store`: none of which the demo build may carry
 * (`tools/demo/forbidden-modules.ts`, `demo/no-recorded-data.test.ts`). So
 * the part of the HUD that every ride shows lives here and imports none of
 * them, `HudPanel` renders it with the ride's own extras in its three slots
 * ({@link HudCoreProps.routeFigure}, {@link HudCoreProps.moreActions},
 * {@link HudCoreProps.afterActions}), and the demo renders it with none.
 * `demo/hud-overlay.test.tsx` holds both halves: the demo imports this, and
 * `HudPanel` renders it.
 */

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';

import { POWER_ZONE_NAMES } from '@onyourleft/domain';
import type { UnitSystem } from '@onyourleft/store';

import { RIDE_SIZE_CLASS } from '../../design/Button';
import { TOUCH_LOCK_EXEMPT, useTouchLock } from '../../design/touch-lock';
import { TouchLockButton } from '../../design/TouchLockButton';
import { VisuallyHidden } from '../../design/VisuallyHidden';

import {
  CALORIES_KEY,
  CLOCK_KEY,
  GRADIENT_KEY,
  ELAPSED_TIME_KEY,
  EMPTY_GAP_KEY,
  MOVING_TIME_KEY,
  givesWayToTheRoom,
  PACER_POWER_KEY,
  SOLO_DRAFT_KEY,
  hudReadings,
  isDeliveryReading,
  isEffortReading,
  isRideTotalReading,
  isRoomReading,
  profileReading,
  readingTier,
  trainerLine,
  type HudInput,
  type HudReading,
  type ProfileReading,
  type ReadingTier,
} from './fields';
import type { HudPanelProps } from './HudPanel';
import { isGroupRideReading } from './group-ride-hud';
import { isLapRaceReading, riderFinished, riderHolds } from './lap-race-hud';
import {
  GRADE_BANDS,
  LOOK_AHEAD_METRES,
  LOOK_AHEAD_RISE_METRES,
  LOOK_AHEAD_WORDS,
  calloutClimb,
  gradeBand,
  lookAhead,
  lookAheadTitle,
  nextClimbLabel,
  nextClimbText,
  routeBands,
  type GradeBand,
  type GradeBandKey,
  type LookAhead,
} from './look-ahead';
import { ClimbCallout } from './ClimbCallout';
import { ControllerIntents } from './ControllerIntents';
import { GamepadIntents } from './GamepadIntents';
import { GroupRideControls, pullOffPadPorts } from './GroupRideControls';
import { ItemControl } from './ItemControl';
import { JunctionChoicePrompt, JunctionUTurn } from './JunctionChoicePrompt';
import { RecentGraph } from './RecentGraph';
import { focusReadings, inFocusReadout } from './focus-readout';
import {
  DEFAULT_HUD_LAYOUT,
  climbCalloutChosen,
  compactRoute,
  deliveryGame,
  focusArrangement,
  panelShown,
  totalsStripChosen,
} from './hud-layout-preference';
import { HIDES_ATTRIBUTE, useControlsReveal } from './controls-reveal';
import { panelTapped, placeTuck, useTabletStage } from './panel-tabs';
import type { CollapsiblePanel } from './ride-chrome-preference';
import { SteerKeys } from './SteerKeys';
import { ThrowControl } from './ThrowControl';
import { totalsStripReadings } from './totals-strip';

/**
 * The smallest a mid-ride control may be, in CSS pixels.
 *
 * WCAG 2.2 SC 2.5.8 asks for 24×24 and SC 2.5.5 (AAA) for 44×44. This is larger
 * than both, because both are written for someone sitting still with a dry
 * finger — #94's context is a gloved, sweating rider at threshold on a moving
 * bike, and a target that is merely conformant is not a target they can hit.
 */
export const CONTROL_MINIMUM_PIXELS = 72;

/** The props of {@link HudPanel} that every ride has. They are documented there. */
type SharedProps = Omit<
  HudPanelProps,
  | 'workout'
  | 'sound'
  | 'sideCamera'
  | 'ghostStop'
  | 'onFollowNext'
  | 'report'
  | 'keepPlan'
  | 'onReplansOff'
  | 'standings'
>;

/** What {@link HudCore} draws. */
export interface HudCoreProps extends SharedProps {
  /**
   * The rider's units. `HudPanel` reads them from `units/context.tsx`, which
   * this module may not import (the header says why); the demo passes metric.
   */
  readonly units: UnitSystem;
  /**
   * The time of day — #2072, `fields.ts` §`HudInput.timeOfDay`. `HudPanel`
   * reads it from the device; the demo passes none, and has no clock.
   */
  readonly timeOfDay?: Date | undefined;
  /**
   * Whether the HUD offers #1482's touch lock: a rider's every ride does; the
   * demo, which nobody rides with wet gloves, does not.
   */
  readonly touchLock: boolean;
  /** What the two controls say. `HudPanel`'s are *Resume* and *End ride*. */
  readonly labels: { readonly resume: string; readonly end: string };
  /**
   * The route panel's second figure, under the elevation strip: the route's
   * plan (`PlanTrace`), or a workout's strip in its place (#1307).
   */
  readonly routeFigure: ReactNode;
  /**
   * That {@link routeFigure} is the route's map — `PlanTrace` or `StreetMap`
   * — which #2385's compact route panel draws alone, as a tile with the
   * gradient on it, when the rider chose it (`hud-layout-preference.ts`
   * §"The route panel"). `HudPanel` says so on every ride but one a workout
   * runs, whose strip is in that place; absent (the demo), the panel is full.
   */
  readonly routeTile?: boolean;
  /**
   * The actions panel's rows under *Pause* and *End ride*, in their order —
   * or a function of whether the focus readout (#2383) is drawn, for a row
   * that says something only the full HUD's fields make true.
   */
  readonly moreActions?: ReactNode | ((focus: boolean) => ReactNode);
  /** After the actions panel in the document: a race's standings (#1347). */
  readonly afterActions?: ReactNode;
  /**
   * Leaves out the dashed *Pacer* field a ride with nobody to chase shows.
   * The demo's (owner ruling of 2026-10-25, #1650): the demo has no pacer, so
   * *Pacer —* would name a field it can never fill. A rider's ride keeps it,
   * because there a pacer is one choice away. A chased rider's gap still shows.
   */
  readonly withoutPacer?: boolean;
  /**
   * Leaves out the second control, *End ride* (*Stop* on the demo), and keeps
   * *Pause*. The demo's `?controls=0` (#1654, owner ruling of 2026-10-30): an
   * embedding site may drop *Stop*, but *Pause* and *Play* always stay, so the
   * demo meets WCAG 2.2 SC 2.2.2 on its own. A rider's ride never passes it.
   */
  readonly withoutEnd?: boolean;
  /**
   * Leaves out *Elapsed* (#2072). The demo's: its clock stops while it is
   * paused, so it has no elapsed time apart from the moving time it shows,
   * and the same figure under two labels would say it had never paused. A
   * rider's ride keeps it.
   */
  readonly withoutElapsed?: boolean;
  /**
   * Leaves out *Distance*, *Climbed* and *Avg power* (#2076), and the totals
   * strip (#2387). The demo's: it records nothing, so they would be dashes
   * for as long as it plays. A rider's ride keeps them.
   */
  readonly withoutTotals?: boolean;
  /**
   * #2600: the controls that hide until touched, and the panels a rider
   * collapses to a tab — `ride-chrome-preference.ts`. `HudPanel` hands it on
   * every ride, from this device; absent (the demo), the controls are always
   * drawn and nothing collapses, so the demo's *Pause* and *Play* stay in
   * view for WCAG 2.2 SC 2.2.2 as {@link withoutEnd} requires.
   */
  readonly chrome?:
    | {
        readonly autoHide: boolean;
        readonly collapsed: readonly CollapsiblePanel[];
        readonly onToggle: (panel: CollapsiblePanel) => void;
      }
    | undefined;
  /**
   * #2600: the word on the tab of what {@link afterActions} draws — a race's
   * standings or a loop's lap splits, which share that place.
   */
  readonly afterActionsTab?: string | undefined;
}

/**
 * #2600: each collapsible panel's word — drawn on its tab when it is tucked
 * away, and the start of its control's name, which goes on to say which way
 * it stands ({@link panelToggleName}; SC 2.5.3: the name begins with what is
 * seen). `standings` takes its word from `HudCoreProps.afterActionsTab`.
 */
export const PANEL_TAB_WORDS: Readonly<Record<Exclude<CollapsiblePanel, 'standings'>, string>> = {
  primary: 'Power',
  secondary: 'Readings',
  route: 'Route',
  trainer: 'Trainer',
};

/** The custom property `theme.css` clips a hidden actions panel to. @see HudCore */
const ACTIONS_KEPT_PROPERTY = '--oyl-hud-actions-kept';

/** What follows every panel's word in its control's name. */
export const PANEL_TAB_SUFFIX = ' panel';

/**
 * A panel's control's name, which says whether the panel is shown or tucked
 * away — the owner's ruling of 2026-11-16: *"each panel stays reachable as
 * one focusable control with an accessible name that says shown or hidden"*.
 */
export function panelToggleName(word: string, open: boolean): string {
  return `${word}${PANEL_TAB_SUFFIX}, ${open ? 'shown' : 'hidden'}`;
}

/** The id the notice toggle's `aria-controls` names. One HUD per page. */
export const STANDING_NOTICE_ID = 'oyl-hud-standing-notice';

/**
 * Each readings panel's accessible name — #1650, so a screen reader that
 * walks the HUD hears what each list is, as a sighted rider knows it by its
 * corner. The route panel needs none of its own: its elevation strip is a
 * named image and its plan says where the rider is (`PlanTrace.tsx`).
 */
export const PANEL_NAMES: Readonly<Record<ReadingTier, string>> = {
  primary: 'Power, cadence, heart rate and gradient',
  secondary: 'Ride readings',
};

/**
 * The focus readout's two lists' accessible names — #2383, as
 * {@link PANEL_NAMES} names each tier.
 */
export const FOCUS_NAMES = {
  main: 'Power, cadence and heart rate',
  more: 'Speed, average power, distance and ride time',
  // #3495: a group ride's row (`focus-readout.ts` §"A group ride's row").
  group: 'Group ride',
} as const;

/** The totals strip's accessible name — #2387, as {@link PANEL_NAMES} names each tier. */
export const TOTALS_STRIP_NAME = 'Ride totals';

/**
 * Whether a reading is a mode's own — a room's, a Delivery round's, a lap
 * race's, a group ride's — which is the ride itself rather than a reading of
 * it, and so is kept when the rider turns *Ride readings* off.
 */
function isModeReading(reading: HudReading): boolean {
  return (
    holdsTheFullArrangement(reading) ||
    // #3305: a group ride's role strip, a mode's readings as a race's are.
    isGroupRideReading(reading)
  );
}

/**
 * Whether a reading is that of a mode the full arrangement is held for — a
 * room's, a Delivery round's, a lap race's.
 *
 * #2383: **a ride with any keeps the full arrangement**, whatever the rider
 * chose. Every one of those layouts — a race's standings, the room's row, a
 * round's houses and its map credit — is fitted around the two tiers' own
 * heights at each viewport, and the focus readout in their place put a panel
 * over the leaning rider on an upright phone and the standings over the
 * controls on the 4:3 tablet (`ride-hud-layout.browser.spec.ts` §"#2383",
 * measured). A mode is chosen before the ride and held for it, so the
 * arrangement never changes under a rider mid-ride. The same holds the
 * totals strip (#2387) off those rides.
 *
 * ⚠️ **Not a group ride's** — #3495, the owner's ruling of 2026-11-29: *a
 * group ride keeps the rider's chosen arrangement*. It adds two fields and no
 * panel, and the focus readout draws them in a row of its own
 * (`focus-readout.ts` §"A group ride's row"); `ride-hud-group.browser.spec.ts`
 * §"#3495" lays a group ride out in both arrangements, with the totals strip.
 */
function holdsTheFullArrangement(reading: HudReading): boolean {
  return isRoomReading(reading) || isDeliveryReading(reading) || isLapRaceReading(reading);
}

/**
 * What stays of the secondary tier when a rider turns its readings off —
 * #2079: the ride's three times (drawn beside the controls and in the primary
 * panel's clock row on most layouts) and whatever the ride's mode is about —
 * a room's, a Delivery round's, a lap race's — which are the ride itself
 * rather than a reading of it.
 */
function keptWithReadingsHidden(reading: HudReading): boolean {
  return (
    reading.key === MOVING_TIME_KEY ||
    reading.key === ELAPSED_TIME_KEY ||
    reading.key === CLOCK_KEY ||
    isModeReading(reading)
  );
}

/**
 * The readings a Delivery round's game strip draws — #2514: power and speed,
 * and the round's own (`isDeliveryReading`). Everything else a ride reads is
 * left out of the strip, and comes back with *Everything* in Settings.
 */
const DELIVERY_STRIP_KEYS: ReadonlySet<string> = new Set(['power', 'speed']);

/** The HUD every ride shows. @see HudCoreProps */
export function HudCore(props: HudCoreProps): JSX.Element {
  const all = hudReadings(props);
  // #2079: the rider's own choice of panels and text size, as the ride began.
  const layout = props.layout ?? DEFAULT_HUD_LAYOUT;
  // #2383: the focus readout in place of the two tiers, on a ride with no
  // mode of its own — a group ride's aside (#3495). @see holdsTheFullArrangement
  const focus = focusArrangement(layout) && !all.some(holdsTheFullArrangement);
  // #2387: the totals strip, where the rider chose it, on a ride with no mode
  // of its own for the same reason, and never on the demo (`withoutTotals`).
  const totals =
    totalsStripChosen(layout) && !all.some(holdsTheFullArrangement) && props.withoutTotals !== true;
  // #2385: the route panel as a tile, where the rider chose it and the
  // figure is the route's map. @see HudCoreProps.routeTile
  const compact = compactRoute(layout) && props.routeTile === true;
  // #2514: a Delivery round's game strip. @see deliveryGame
  const game = deliveryGame(layout, props.delivery);
  const readings = all.filter(
    (reading) =>
      !(game && !isDeliveryReading(reading) && !DELIVERY_STRIP_KEYS.has(reading.key)) &&
      !(props.withoutPacer === true && reading.key === EMPTY_GAP_KEY) &&
      !(props.withoutElapsed === true && reading.key === ELAPSED_TIME_KEY) &&
      !(props.withoutTotals === true && isRideTotalReading(reading)) &&
      !(
        !panelShown(layout, 'readings') &&
        readingTier(reading) === 'secondary' &&
        !keptWithReadingsHidden(reading) &&
        // The focus readout names its own readings (speed, average power,
        // distance, and a group ride's draft): turning "Ride readings" off
        // must not empty it silently.
        !(focus && inFocusReadout(reading.key))
      ),
  );
  // #1312: the lap's time joins the lap's number in the strip's sentence.
  // #3056: and no share of the view on an open-ended ride.
  const elevation = profileReading(props.state, props.profile, props.lapSeconds, props.openEnded);
  // #1312: a lap gives way to every other notice. @see HudPanelProps.lapNotice
  const noticeShown = hasContent(props.notices) || props.standingNotice?.expanded === true;
  const lap = noticeShown ? undefined : props.lapNotice;
  // #1482: the touch lock — declared here so the ride notice can read it.
  const [touchLocked, setTouchLocked] = useState(false);
  // #2388: a ride notice gives way to every notice and to a lap, and is held
  // back while *Lock* is on. @see HudPanelProps.rideNotice
  const ride = noticeShown || hasContent(lap) || touchLocked ? undefined : props.rideNotice;
  // #2593: the climb callout, in the notice cell only when nothing else is in
  // it — it gives way to every notice and to the lap — and never on a
  // Delivery round, whose roadsides are the throws'. @see ClimbCallout.tsx
  const climb =
    noticeShown ||
    hasContent(lap) ||
    hasContent(ride) ||
    props.delivery !== undefined ||
    !climbCalloutChosen(layout)
      ? undefined
      : calloutClimb(props.profile, props.state.ride.distance);
  // #1482: the touch lock, over the whole HUD. The HUD's own state rather than
  // the ride controller's: a game ride need not be recording, and the
  // controller refuses the lock with no recording in progress. This component
  // is mounted for exactly one game ride, so a lock never outlives the ride.
  const hud = useRef<HTMLElement>(null);
  // #2514: whether a gamepad is in use, which the throw buttons give way to.
  const [padInUse, setPadInUse] = useState(false);
  // #2514: a controller is handed in whether or not one is paired, so the
  // buttons go only while it says it is (a port that says nothing: not paired).
  const controllerPaired = useSyncExternalStore(
    (onChange) => props.controller?.subscribe?.(onChange) ?? (() => undefined),
    () => props.controller?.paired === true,
  );
  useTouchLock(hud, touchLocked);
  // #2349: while the end-of-ride question is open it stands where Pause and
  // End ride do, and when it closes with the ride still on (Keep riding),
  // focus goes back to End ride — the control that opened it (SC 2.4.3).
  const asking = props.endQuestion !== undefined;
  // #3307: a group ride's pull-off as the ports a pad reaches. @see pullOffPadPorts
  const groupPad =
    props.groupRideInput === undefined ? undefined : pullOffPadPorts(props.groupRideInput);
  const endButton = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !asking) {
      endButton.current?.focus();
    }
    wasAsking.current = asking;
  }, [asking]);
  // #2600: the controls fade after a few seconds with no input, unless one of
  // `controlsHeld`'s reasons holds them. @see controlsHeld
  const { chrome } = props;
  const throwButtons = props.throwing !== undefined && !(padInUse || controllerPaired);
  const { hidden, returned, reveal, revealingTap } = useControlsReveal(
    hud,
    !controlsHeld(props, asking) && !throwButtons,
  );
  // Hidden, the controls fade and then the actions panel is clipped to the
  // trainer's line at its top (`theme.css` §"#2600"): how far down that line
  // ends, measured as it hides and again while it is hidden if the line
  // changes size.
  const actions = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = actions.current;
    if (!hidden || panel === null) return undefined;
    const keep = (): void => {
      const line = panel.querySelector(':scope > .oyl-hud__trainer');
      const top = panel.getBoundingClientRect().top;
      const below = line === null ? 0 : line.getBoundingClientRect().bottom - top;
      const padding = line === null ? 0 : parseFloat(getComputedStyle(panel).paddingTop) || 0;
      const height = panel.getBoundingClientRect().height;
      const kept = Math.min(height, Math.max(0, below + padding));
      panel.style.setProperty(ACTIONS_KEPT_PROPERTY, `${String(kept)}px`);
    };
    keep();
    const line = panel.querySelector(':scope > .oyl-hud__trainer');
    if (line === null || typeof ResizeObserver === 'undefined') return undefined;
    const sizes = new ResizeObserver(keep);
    sizes.observe(line);
    return () => {
      sizes.disconnect();
    };
  }, [hidden, props.trainer === undefined]);
  // #2600: the panels a rider collapsed, on a tablet only (`panel-tabs.ts`).
  const tablet = useTabletStage();
  const collapsible = chrome !== undefined && tablet;
  const collapsed = (panel: CollapsiblePanel): boolean =>
    collapsible && chrome.collapsed.includes(panel);
  const routeDrawn =
    !game &&
    (panelShown(layout, 'route') || (props.recent !== undefined && panelShown(layout, 'graph')));
  const tabbed: readonly CollapsiblePanel[] = collapsible
    ? [
        'primary' as const,
        ...(focus ? [] : ['secondary' as const]),
        ...(routeDrawn ? ['route' as const] : []),
        ...(hasContent(props.afterActions) ? ['standings' as const] : []),
        ...(props.trainer === undefined ? [] : ['trainer' as const]),
      ]
    : [];
  const open = tabbed.filter((panel) => !collapsed(panel));
  const layer = useRef<HTMLDivElement>(null);
  // A press on a panel's control unmounts it — an open panel's is on the
  // layer, a tucked panel's tab in the panel's place — so focus follows to the
  // control that took its place rather than falling to the page. A tap on the
  // panel itself moves no focus: nothing was focused to follow.
  const toggled = useRef<CollapsiblePanel | undefined>(undefined);
  useEffect(() => {
    const panel = toggled.current;
    if (panel === undefined) return;
    toggled.current = undefined;
    hud.current?.querySelector<HTMLElement>(`[data-oyl-tab="${panel}"]`)?.focus();
  }, [chrome?.collapsed]);
  const word = (panel: CollapsiblePanel): string =>
    panel === 'standings' ? (props.afterActionsTab ?? 'Race') : PANEL_TAB_WORDS[panel];
  const press = (panel: CollapsiblePanel): void => {
    toggled.current = panel;
    chrome?.onToggle(panel);
  };
  // #2600 "tap out": a tap on an open panel tucks it away (`panel-tabs.ts`).
  // Not a key's click, which only a control receives, and not the tap that
  // only brought the hidden ride controls back.
  const tapOut = (event: ReactMouseEvent<HTMLElement>): void => {
    if (chrome === undefined || event.detail === 0 || revealingTap(event.nativeEvent)) return;
    const panel = panelTapped(event.target, event.currentTarget, open);
    if (panel !== undefined) chrome.onToggle(panel);
  };
  const tab = (panel: CollapsiblePanel): JSX.Element => (
    <PanelTab
      panel={panel}
      word={word(panel)}
      onToggle={() => {
        press(panel);
      }}
    />
  );

  return (
    <section
      ref={hud}
      onClick={collapsible ? tapOut : undefined}
      className={[
        'oyl-hud',
        ...(layout.textSize === 'normal' ? [] : [`oyl-hud--text-${layout.textSize}`]),
        ...(focus ? ['oyl-hud--focus'] : []),
        // A test hook (#2514): no stylesheet rule reads it.
        ...(game ? ['oyl-hud--delivery-game'] : []),
      ].join(' ')}
      aria-label="Ride metrics"
      // #4362's review: under the realistic world's loading screen. @see HudPanelProps.inert
      inert={props.inert === true}
      // #2600: whether the ride controls are faded out (`theme.css` §"#2600").
      data-oyl-controls={chrome === undefined ? undefined : hidden ? 'hidden' : 'shown'}
      // Drawn again after a fade, so they fade back in: never on a ride's first
      // frame, where a fade would paint the controls over a lifted reading.
      data-oyl-controls-returned={chrome !== undefined && returned ? '' : undefined}
      data-oyl-hud-text={layout.textSize}
      data-oyl-hud-arrangement={focus ? 'focus' : 'full'}
      data-oyl-hud-totals={totals ? 'strip' : undefined}
      // #3495: an AI group ride, whatever panel is collapsed: the group's fields
      // leave the DOM with the panel holding them, its actions panel (pull off,
      // sit in) does not, and `theme.css` §"THE TOTALS STRIP ON A TABLET HELD
      // UPRIGHT" keys on this, not on a field.
      data-oyl-group-ride={props.groupRideInput === undefined ? undefined : ''}
    >
      {/*
        A description list, because that is what these are: a label and its
        value, seven times. It was an `ol` of `span`s first, which needed
        `aria-labelledby` to associate the two — and the audit rejected it,
        correctly: ARIA prohibits naming an element with no role, so the
        association was decorative and a screen reader would have read seven
        orphaned numbers. `dt`/`dd` carries the same association in HTML, with
        no ARIA at all.

        ⚠️ **Two lists since #423, in the order there was one.** The primary
        three were already first, so splitting the list at the tier boundary
        moves nothing: a screen reader meets the same readings in the same
        order, and a sighted rider finds each where `fields.ts` §`ReadingTier`
        says it is.
      */}
      {collapsed('primary') ? (
        // #2600: a collapsed panel is its tab, in the panel's own place.
        <CollapsedPanel className={focus ? 'oyl-hud__focus' : 'oyl-hud__fields--primary'}>
          {tab('primary')}
        </CollapsedPanel>
      ) : focus ? (
        // #2383: one compact readout in place of the two tiers.
        <FocusReadout readings={readings} />
      ) : (
        <FieldList tier="primary" readings={readings} />
      )}
      {focus ? null : collapsed('secondary') ? (
        <CollapsedPanel className="oyl-hud__fields--secondary">{tab('secondary')}</CollapsedPanel>
      ) : (
        <FieldList tier="secondary" readings={readings} />
      )}

      {/*
        #2079: the route panel holds the strip and the plan, and the recent
        graph; each may be turned off, and with both off there is no panel.
      */}
      {!routeDrawn ? null : collapsed('route') ? (
        <CollapsedPanel className="oyl-hud__route">{tab('route')}</CollapsedPanel>
      ) : (
        <div
          className={`oyl-hud__panel oyl-hud__route${compact ? ' oyl-hud__route--compact' : ''}`}
          data-oyl-route-view={compact ? 'compact' : 'full'}
        >
          {!panelShown(layout, 'route') ? null : compact ? (
            <RouteTile
              figure={props.routeFigure}
              gradient={readings.find((reading) => reading.key === GRADIENT_KEY)}
              // The focus readout has no gradient field, so there the tile's is
              // the one a screen reader meets; in the full HUD it is heard in
              // the primary list, and the tile's would say it twice.
              heard={focus}
            />
          ) : (
            <>
              <ElevationStrip
                reading={elevation}
                profile={props.profile}
                distance={props.state.ride.distance}
                units={props.units}
              />

              {props.routeFigure}
            </>
          )}

          {/* #2078: the last ten minutes of power and heart rate. */}
          {props.recent === undefined || !panelShown(layout, 'graph') ? null : (
            <RecentGraph
              samples={props.recent.samples}
              written={props.recent.written}
              threshold={props.thresholdPower}
            />
          )}
        </div>
      )}

      <div
        ref={actions}
        // #2600: with no trainer's line to keep, the whole panel fades with
        // its controls (`theme.css` §"#2600").
        className={`oyl-hud__panel oyl-hud__actions${props.trainer === undefined ? ' oyl-hud__actions--unlined' : ''}`}
      >
        {/*
          ⚠️ **Inside a panel, and above the controls** — #373. It used to be a
          `<p className="oyl-muted">` that `GameView` rendered *after* this
          component, on the page background, and in landscape it fell outside
          the viewport with nothing to say it was there. `fields.ts`
          §{@link TrainerLine} argues the placement.

          ⚠️ **#373 did not make it visible in landscape, and a reviewer who
          remembers this comment saying it did is reading the old file.** It
          moved the line into a panel that was itself 572 px tall in a 390 px
          viewport, so the line went from lost below the panel to lost at the
          bottom of it — confirmed on a tablet on 2026-09-20 (#422). What makes
          it visible is #423: it shares a panel with *Pause* and *End ride*,
          that panel is pinned to a corner of the stage, and
          `browser/ride.browser.spec.ts` measures all three inside the viewport
          with no scrolling at a phone and a landscape-tablet viewport.

          Above the controls rather than below them so that a rider who can see
          *Pause* can see this line — which makes its reachability a consequence
          of something that must already be true, rather than a second rule.
        */}
        {props.trainer === undefined ? null : collapsed('trainer') ? (
          // #2600: the line collapsed to its tab, where the line stands.
          <p className="oyl-hud__trainer oyl-hud__trainer--collapsed">{tab('trainer')}</p>
        ) : (
          <p className="oyl-hud__trainer">{trainerLine(props.trainer)}</p>
        )}

        {props.endQuestion === undefined ? null : props.endQuestion}
        {props.endQuestion !== undefined ? null : (
          // #2600: Pause, End ride, the lock and the notice toggle hide until touched.
          <div className="oyl-hud__controls" {...{ [HIDES_ATTRIBUTE]: '' }}>
            <button
              type="button"
              className={`oyl-hud__control ${RIDE_SIZE_CLASS}`}
              onClick={props.onPause}
              style={{ minWidth: CONTROL_MINIMUM_PIXELS, minHeight: CONTROL_MINIMUM_PIXELS }}
            >
              {props.paused ? props.labels.resume : 'Pause'}
            </button>
            {props.withoutEnd === true ? null : (
              <button
                ref={endButton}
                type="button"
                className={`oyl-hud__control ${RIDE_SIZE_CLASS}`}
                onClick={props.onEnd}
                style={{ minWidth: CONTROL_MINIMUM_PIXELS, minHeight: CONTROL_MINIMUM_PIXELS }}
                // #1482: never stopped by the touch lock. It ends the game's
                // gradient session — what the app asks of the trainer — and a
                // rider who wants that gone must not first have to unlock, the
                // rule `End ERG` and `End workout` follow on the Ride screen. It
                // does not end the recording (`GameView.tsx` §`teardown`).
                {...{ [TOUCH_LOCK_EXEMPT]: '' }}
              >
                {props.labels.end}
              </button>
            )}
            {props.touchLock ? (
              <TouchLockButton
                locked={touchLocked}
                onLock={() => {
                  setTouchLocked(true);
                  props.onTouchLock?.(true);
                }}
                onUnlock={() => {
                  setTouchLocked(false);
                  props.onTouchLock?.(false);
                }}
                className="oyl-hud__lock"
              />
            ) : null}
            {/*
            #437. A constant name and `aria-expanded`, rather than a label that
            flips between "Show" and "Hide": a screen reader then says what the
            control is and which way it stands, and a speech-control user has
            one thing to say. Last, so Pause and End ride keep their places.
          */}
            {props.standingNotice === undefined ? null : (
              <button
                type="button"
                className="oyl-hud__control oyl-hud__notice-toggle"
                aria-expanded={props.standingNotice.expanded}
                aria-controls={STANDING_NOTICE_ID}
                onClick={props.standingNotice.onToggle}
                style={{ minWidth: CONTROL_MINIMUM_PIXELS, minHeight: CONTROL_MINIMUM_PIXELS }}
              >
                Trainer notice
              </button>
            )}
          </div>
        )}
        {/*
          #1810: a Delivery round's throws, under the controls a rider presses
          every ride so those keep their places. Inside this region, so the
          touch lock refuses a tap on them as on Pause: none is exempt
          (ADR 0059 D-5). What the lock does to them is why it is handed in.
        */}
        {/*
          #2514: its buttons not drawn while a pad or a paired controller
          throws for the rider, so the corner gives the road its room back;
          Pause and End ride stay, and a key still throws.
        */}
        {props.throwing === undefined || asking ? null : (
          <ThrowControl
            port={props.throwing}
            touchLocked={touchLocked}
            buttonless={padInUse || controllerPaired}
          />
        )}
        {/*
          #1901: a lap race's item use, where the throws stand on a round.
          Inside this region, so the lock refuses a tap on it as on Pause: it
          is not exempt (ADR 0060 D-13), and a key or a pad still uses the item.
        */}
        {props.items === undefined || asking ? null : (
          <ItemControl
            port={props.items}
            touchLocked={touchLocked}
            // #1968: unavailable while the race says nothing is held. A HUD
            // handed an item port and no race cannot know, and refuses nothing.
            held={props.lapRace === undefined || riderHolds(props.lapRace)}
          />
        )}
        {/*
          #2898: an open-world ride's U-turn, where the throws stand on a
          round, and the turn keys. Inside this region, so the lock refuses a
          tap on it as on Pause: it is not exempt (ADR 0088 D-3.1.3), and a key
          or a pad still turns. #3053: the junction's ways are the pop-up
          below, out of this panel, which fades.
        */}
        {props.junction === undefined || asking ? null : (
          <JunctionUTurn junction={props.junction} touchLocked={touchLocked} />
        )}
        {/*
          #3307: a group ride's pull-off press and sit-in choice, where the
          item stands in a race, and the pull-off key. Inside this region, so
          the lock refuses a tap on either as on Pause: neither is exempt, and
          the key or a pad still pulls off.
        */}
        {props.groupRideInput === undefined || asking ? null : (
          <GroupRideControls input={props.groupRideInput} touchLocked={touchLocked} />
        )}
        {/* #1820: a Delivery round's or a lap race's lane keys. Nothing drawn, so nothing the lock refuses. */}
        {props.steering === undefined ? null : <SteerKeys port={props.steering} />}
        {/* #1821: a gamepad's throws, items and lane changes, to the same ports. Nothing drawn. */}
        {/* #2898: and an open-world ride's turns, to the junction's press. */}
        {/* #3307: and a group ride's pull-off, on the lane change and the buttons a race reads. */}
        {props.throwing === undefined &&
        props.steering === undefined &&
        props.items === undefined &&
        props.junction === undefined &&
        groupPad === undefined ? null : (
          <GamepadIntents
            throwing={props.throwing}
            steering={props.steering ?? groupPad?.steering}
            items={props.items ?? groupPad?.items}
            turning={props.junction?.press}
            // #3631: and a group ride's pull length, on the buttons nothing else reads.
            pullLength={props.groupRideInput?.pullLength}
            onPadInUse={setPadInUse}
            // #2600: a pad's press brings the hidden controls back.
            onPress={reveal}
          />
        )}
        {/* #1827: a paired steering controller's lane changes, lanes and throws, to a round's ports. Nothing drawn. */}
        {props.controller === undefined ||
        (props.throwing === undefined && props.steering === undefined) ? null : (
          <ControllerIntents
            controller={props.controller}
            throwing={props.throwing}
            steering={props.steering}
            lanes={props.lanes}
            // #2600: and so does a paired controller's.
            onPress={reveal}
          />
        )}
        {asking
          ? null
          : typeof props.moreActions === 'function'
            ? props.moreActions(focus)
            : props.moreActions}
      </div>

      {/*
        #3053, the owner's ruling of 2026-11-22 (ADR 0088's amendment of that
        date): an open-world ride's next junction, as a pop-up in the upper
        middle of the view (`theme.css` §"#3053"). The HUD's own child, never
        the actions panel's, so the controls' fade never reaches it and its
        first tap is a way's; inside this region, so the touch lock refuses a
        tap on a way as on Pause (ADR 0088 D-3.1.3). After the controls in
        the document, so a keyboard meets Pause and End ride first, as before.
      */}
      {props.junction === undefined || asking ? null : (
        <JunctionChoicePrompt
          junction={props.junction}
          touchLocked={touchLocked}
          units={props.units}
        />
      )}

      {hasContent(props.afterActions) && collapsed('standings') ? (
        // In the class of what it stands for, so it is drawn where that is.
        <CollapsedPanel
          className={props.afterActionsTab === 'Laps' ? 'oyl-hud__laps' : 'oyl-hud__standings'}
        >
          {tab('standings')}
        </CollapsedPanel>
      ) : (
        props.afterActions
      )}

      {/*
        #2600: each open panel's keyboard control, on a layer of its own over
        the stage, drawn only while focused (`panel-tabs.ts` §"A keyboard and
        a screen reader"). After the panels in the document, so a screen
        reader meets every panel first.
      */}
      {open.length === 0 ? null : (
        <div ref={layer} className="oyl-hud__tabs">
          {open.map((panel) => (
            <button
              key={panel}
              type="button"
              className="oyl-hud__tuck"
              data-oyl-tab={panel}
              onFocus={(event) => {
                if (hud.current !== null && layer.current !== null) {
                  placeTuck(event.currentTarget, hud.current, layer.current, panel);
                }
              }}
              onClick={() => {
                press(panel);
              }}
            >
              {panelToggleName(word(panel), true)}
            </button>
          ))}
        </div>
      )}

      {/*
        #2387: the whole ride's totals, after the controls in the document —
        they are read now and then, as a race's standings are — and drawn
        along the bottom of the road by `theme.css` §"THE TOTALS STRIP". From
        every reading the HUD has, not only those the rider shows, so turning
        *Ride readings* off does not empty it.
      */}
      {totals ? <TotalsStrip readings={totalsStripReadings(props, all)} /> : null}

      {/*
        Last in the document and placed by the grid, not by this position: a
        notice is an exception, and an exception read out after the instruments
        is the order the screen had before #423 too.

        ⚠️ **The wrapper is rendered only when there is something in it.** An
        empty grid item is still a grid item, and this one would sit across the
        middle of the stage — the part of the screen the whole layout exists to
        keep clear — catching pointer events over nothing.
      */}
      {/*
        #397: the ONE region the announcer writes into. Visually hidden by CLIP
        (`oyl-visually-hidden`) — never `display: none`, `hidden` or
        `aria-hidden`, because no live region announces while hidden — and
        rendered from the first frame, EMPTY, so that the first sentence is a
        change to it rather than the region's arrival.

        ⚠️ **The notices below are NOT live regions since #445**, and a
        reviewer who remembers "event messages of their own (#394)" here is
        reading the old file: each was a second voice beside this one, and the
        HUD carried three while a notice stood. `GameView` feeds both into the
        announcer as rank-1 events, so this is the only thing on the stage that
        speaks by itself — save two conditional voices that are live only
        while this region does NOT say the same thing, so nothing is said
        twice: the lap notice (#1312) and the climb callout's sentence (#2593,
        `climbsSpoken`).

        ⚠️ **It sets its text IN PLACE, unlike the Ride screen's region since
        #655**, which inserts a node per sentence (`RideAnnouncer.tsx` §"said
        twice", held by `ride-announcer.a11y.test.tsx` §"#740"). So the same
        sentence twice in a row is set to the text it already holds and is
        not heard the second time here. Recorded as a known difference
        (#740), not claimed by any test of this region.
      */}
      <p className="oyl-visually-hidden" role="status" data-oyl-announcer="hud">
        {props.announcement}
      </p>

      {hasContent(props.notices) ||
      props.standingNotice !== undefined ||
      hasContent(lap) ||
      hasContent(ride) ||
      climb !== undefined ? (
        <div
          className={
            noticeShown || hasContent(lap) || hasContent(ride)
              ? 'oyl-hud__notices'
              : // The callout alone: `theme.css` draws it only where the cell
                // is not the route panel's, so a phone keeps its strip (#2593).
                climb !== undefined
                ? 'oyl-hud__notices oyl-hud__notices--climb'
                : 'oyl-hud__notices oyl-hud__notices--collapsed'
          }
        >
          {props.standingNotice === undefined ? null : (
            <div
              id={STANDING_NOTICE_ID}
              className={props.standingNotice.expanded ? undefined : 'oyl-visually-hidden'}
            >
              {props.standingNotice.content}
            </div>
          )}
          {props.notices}
          {lap}
          {ride}
          {climb === undefined ? null : (
            <ClimbCallout
              climb={climb}
              units={props.units}
              live={props.climbCalloutLive === true}
            />
          )}
        </div>
      ) : null}

      {/*
        #1552 — the map data's credit, OUT of every panel since the owner's
        ruling on #1572 (ADR 0054 D-3.6, D-8 Q3: "a small line in a corner of
        the game view, clear of the HUD"). A child of the HUD itself, so that
        on the stage `theme.css` §`.oyl-hud__attribution` can set it in the
        bottom-start corner of the open road on its own opaque backing, and
        last in the document because it is read once, if at all. Plain text:
        never a live region.
      */}
      {props.attribution === undefined ? null : (
        <p className="oyl-hud__attribution">{props.attribution}</p>
      )}
    </section>
  );
}

/**
 * Whether a slot was handed anything React will render.
 *
 * `GameView` builds its notices as an array of *conditionals*, so "nothing to
 * say" arrives as `[undefined, undefined]` rather than as `undefined` — and
 * both have to mean the wrapper is not rendered.
 */
function hasContent(node: ReactNode): boolean {
  if (Array.isArray(node)) {
    return (node as readonly ReactNode[]).some(hasContent);
  }
  return node !== undefined && node !== null && node !== false && node !== '';
}

/**
 * Whether the ride controls stay drawn whatever the time since the last
 * input — #2600's safety ruling, the maintainer's (open to the owner): a way
 * to stop is never a reveal away while the ride has something to say.
 *
 * - **No `chrome`** (the demo), or the rider turned the auto-hide off.
 * - **Paused**: *Resume* and *End ride* are what a paused rider reaches for.
 * - **The end-of-ride question is open** (#2349): its answers are the ride's
 *   next step. They are never faded in any case — only the controls are.
 * - **A notice stands** — a refused gradient, a lost trainer link, a stall
 *   rescue, a lost side camera (`HudPanelProps.notices`) — or **the road is
 *   not reaching the trainer** (`HudPanelProps.standingNotice`): the trainer
 *   link is what dropped, and the rider may want out at once.
 *   **Any** notice holds them, an informational one too (the room notice, a
 *   voice invite, the not-recorded and standard-world notices): the list
 *   arrives without a severity, so the hold cannot tell them apart. A ride
 *   where one stays up the whole time keeps the controls drawn all of it.
 * - **The rider has finished a lap race**: what is left is to end the ride.
 * - **The rider holds an item in a lap race** and *Use item* is drawn: the
 *   owner's report of 2026-11-17 from the tablet (*"the pause menu fading
 *   away that has the use item for lap race"*), read by the maintainer as
 *   *Use item* staying shown while an item is held, so that no first touch is
 *   ever spent bringing it back. It is held with the panel it is drawn in —
 *   *Pause* and *End ride* stay too — because hidden, that panel is clipped
 *   to the trainer's line, and a *Use item* left drawn below the line would
 *   be clipped away with it. With nothing held they hide as on any ride.
 * - **The rider is on the front of a group ride** (#3307) and *Pull off* is
 *   live: the same reading, so the press that ends a pull is never spent on
 *   bringing the button back. Off the front they hide as on any ride.
 *
 * A junction ahead on an open-world ride does not hold them since #3053: its
 * ways are a pop-up of their own, which no fade reaches (`JunctionChoicePrompt.tsx`),
 * where until then they were drawn in the actions panel and held it drawn
 * while the prompt was up, moving *Pause* and *End ride* as it came and went.
 *
 * A lap's notice does not hold them: it is nothing to act on. Nor does it
 * decide the two `HudCore` and `HudPanel` add beside it: a Delivery round's
 * throw buttons drawn in the actions panel (the round's play — a first press
 * lost to a reveal is a house missed), and a line in that panel that is read
 * rather than pressed (`HudPanel`'s `autoHide`).
 */
function controlsHeld(props: HudCoreProps, asking: boolean): boolean {
  return (
    props.chrome === undefined ||
    !props.chrome.autoHide ||
    props.paused ||
    asking ||
    hasContent(props.notices) ||
    props.standingNotice !== undefined ||
    (props.lapRace !== undefined && riderFinished(props.lapRace)) ||
    (props.items !== undefined && props.lapRace !== undefined && riderHolds(props.lapRace)) ||
    props.groupRideInput?.onFront === true
  );
}

/**
 * #2600: a collapsed panel — its tab, in the panel's own place in the grid,
 * under the panel's own class so the grid puts it where the panel was.
 */
function CollapsedPanel(props: {
  readonly className: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <div className={`oyl-hud__panel ${props.className} oyl-hud__panel--collapsed`}>
      {props.children}
    </div>
  );
}

/**
 * #2600: a tucked panel's tab, in the panel's own place: the panel's word,
 * and a name that says it is hidden. One tap brings the panel back.
 */
function PanelTab(props: {
  readonly panel: CollapsiblePanel;
  readonly word: string;
  readonly onToggle: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className="oyl-hud__tab"
      data-oyl-tab={props.panel}
      aria-label={panelToggleName(props.word, false)}
      onClick={props.onToggle}
    >
      {props.word}
    </button>
  );
}

/**
 * A field's classes. `oyl-hud__field--moving` is #1111's: on an upright phone
 * `theme.css` §"THE MOVING TIME ON AN UPRIGHT PHONE" lifts that one field out
 * of the secondary grid and sets it beside *Pause* and *End ride*, because a
 * seventh secondary reading is a third row the column layout has no height
 * for. It stays in this list in the document, where a screen reader and
 * #94's order meet it.
 */
function fieldClass(reading: HudReading): string {
  return [
    'oyl-hud__field',
    ...(reading.stale ? ['oyl-hud__field--stale'] : []),
    ...(reading.key === MOVING_TIME_KEY ? ['oyl-hud__field--moving'] : []),
    // #2071: the gradient, which an upright phone with no room for a fourth
    // primary track draws in the secondary panel (`theme.css`
    // §"THE GRADIENT, PRIMARY").
    ...(reading.key === GRADIENT_KEY ? ['oyl-hud__field--gradient'] : []),
    // #2291: the gradient's digits and glyph in its band's colour (`theme.css`
    // §"THE GRADIENT IN ITS BAND'S COLOUR").
    ...(reading.grade === undefined ? [] : [`oyl-hud__field--grade-${bandOf(reading)}`]),
    // #2072: the clock row's two (`theme.css` §"THE CLOCK ROW").
    ...(reading.key === ELAPSED_TIME_KEY ? ['oyl-hud__field--elapsed'] : []),
    ...(reading.key === CLOCK_KEY ? ['oyl-hud__field--clock'] : []),
    // #1356: on a phone a room's readings take the places of these.
    ...(isRoomReading(reading) ? ['oyl-hud__field--room'] : []),
    // #1812: and a Delivery round's, the same way (`theme.css` §"A ROOM RIDE ON A PHONE").
    ...(isDeliveryReading(reading) ? ['oyl-hud__field--delivery'] : []),
    // #1904: and a lap race's, the same way; and a field warning of a hit
    // coming is outlined (`theme.css` §"A LAP RACE ON THE HUD").
    ...(isLapRaceReading(reading) ? ['oyl-hud__field--lap-race'] : []),
    // #3305: a group ride's role strip takes a lap race's two places, under
    // its class, so every layout measured for a race holds for it; a ride
    // runs one mode (`group-ride-hud.ts` §"The role strip").
    ...(isGroupRideReading(reading)
      ? ['oyl-hud__field--lap-race', 'oyl-hud__field--group-ride']
      : []),
    ...(reading.alert === true ? ['oyl-hud__field--alert'] : []),
    // #2426: in the draft, a heavier SOLID outline (`theme.css` §"IN THE
    // DRAFT"): a shape, beside the shelter mark and the words.
    ...(reading.sheltered === true ? ['oyl-hud__field--sheltered'] : []),
    ...(givesWayToTheRoom(reading) ? ['oyl-hud__field--gives-way'] : []),
    // #2076: the ride so far (`theme.css` §"THE RIDE SO FAR").
    ...(isRideTotalReading(reading) ? ['oyl-hud__field--total'] : []),
    // #2077: and the rider's own effort, drawn where the ride so far is.
    ...(isEffortReading(reading) ? ['oyl-hud__field--effort'] : []),
    // #2213 with #2076: the 4:3 tablet sets *Avg power* in its narrowest
    // track (`theme.css` §"THE RIDE SO FAR AT ARM'S LENGTH").
    ...(reading.key === 'averagePower' ? ['oyl-hud__field--average-power'] : []),
    // And the distance and the climb by name, which it sets in the second
    // row's wide tracks there (the same section).
    ...(reading.key === 'distance' ? ['oyl-hud__field--distance'] : []),
    ...(reading.key === 'climbed' ? ['oyl-hud__field--climbed'] : []),
    // #2434: and the calorie estimate, which `theme.css` places by name
    // (§"THE CALORIE ESTIMATE IN THE RIDE SO FAR").
    ...(reading.key === CALORIES_KEY ? ['oyl-hud__field--calories'] : []),
    // #2080: a room's draft by name, which gives way to a race's standings
    // with the swap in them at large text (`theme.css` §"A LOOP'S LAP SPLITS").
    ...(reading.key === 'room-draft' ? ['oyl-hud__field--draft'] : []),
    // #2425: a solo ride's draft, drawn on a tablet only (`theme.css`
    // §"A SOLO RIDE'S DRAFT, ON A TABLET ONLY").
    ...(reading.key === SOLO_DRAFT_KEY ? ['oyl-hud__field--solo-draft'] : []),
    // #2864: the AI pacer's power, drawn on a tablet only, as the solo draft
    // is (`theme.css` §"THE AI PACER'S POWER, ON A TABLET ONLY").
    ...(reading.key === PACER_POWER_KEY ? ['oyl-hud__field--pacer-power'] : []),
    // And the wind by name, which gives way to it on a tablet when the pacer
    // and the ghost are drawn too (the same section).
    ...(reading.key === 'wind' ? ['oyl-hud__field--wind'] : []),
  ].join(' ');
}

/**
 * One reading: its label and its value, as the description list `HudPanel`
 * explains. Shared by the two tiers and by #2383's focus readout, so a reading
 * is drawn the same way wherever it is.
 */
function Field(props: { readonly reading: HudReading }): JSX.Element {
  const { reading } = props;
  return (
    <div
      className={fieldClass(reading)}
      data-grade-band={reading.grade === undefined ? undefined : bandOf(reading)}
    >
      <dt className="oyl-hud__label">
        {reading.label}
        {reading.qualifier === undefined ? null : (
          // #2420: the power field's view, in the term and out of its capitals.
          <span className="oyl-hud__label-qualifier"> ({reading.qualifier})</span>
        )}
        {reading.sheltered === true ? <ShelterMark /> : null}
      </dt>
      <dd
        className={
          // #259. A word does not fit the slot a number fits — the class
          // is what sets it smaller, and `fields.ts` §`HudReading.word`
          // is the measurement behind it.
          reading.word === true ? 'oyl-hud__value oyl-hud__value--word' : 'oyl-hud__value'
        }
      >
        <Value reading={reading} />
        {reading.unit === '' ? null : (
          <span className="oyl-hud__unit">
            {' '}
            {reading.unit}
            {reading.unitSaid === undefined ? null : (
              // #2472: heard, not drawn — `fields.ts` §`HudReading.unitSaid`.
              <VisuallyHidden> {reading.unitSaid}</VisuallyHidden>
            )}
            {reading.slope === undefined ? null : (
              <SlopeGlyph
                slope={reading.slope}
                band={reading.grade === undefined ? undefined : bandOf(reading)}
              />
            )}
          </span>
        )}
        {reading.detail === undefined ? null : (
          // ⚠️ Inside the `dd`, not beside it. A screen reader announces
          // one definition per term, so a phrase in a sibling element
          // would be read as loose text after the reading rather than as
          // part of it — and #255's first defect is precisely that the
          // number and the words describing it were heard as one thing
          // while meaning another. `fields.ts` §`HudReading.detail` says
          // why the phrase is not folded into the value instead.
          // #3655: where the phrase is drawn in symbols, it is heard in words
          // (`fields.ts` §`HudReading.detailSaid`), still inside this `dd`.
          <>
            <span
              className="oyl-hud__detail"
              aria-hidden={reading.detailSaid === undefined ? undefined : true}
            >
              {' '}
              {reading.detail}
            </span>
            {reading.detailSaid === undefined ? null : (
              <VisuallyHidden> {reading.detailSaid}</VisuallyHidden>
            )}
          </>
        )}
        {reading.said === undefined ? null : <VisuallyHidden> {reading.said}</VisuallyHidden>}
        {reading.gauge === undefined ? null : <Gauge fraction={reading.gauge} />}
        {reading.zone === undefined ? null : <ZoneBar shares={reading.zone.shares} />}
        {reading.stale ? (
          // ⚠️ Words, not only a tint. #94's second criterion is that a
          // dropped sensor be distinguishable from a zero — and a rider
          // who cannot see the tint, or is looking at a screen washed out
          // by sunlight, gets the distinction from this line and from the
          // dash beside it. The colour is the third signal, not the only
          // one.
          <span className="oyl-hud__stale"> Sensor lost</span>
        ) : null}
      </dd>
    </div>
  );
}

/** One tier's readings, as the description list `HudPanel` explains. */
function FieldList(props: {
  readonly tier: ReadingTier;
  readonly readings: readonly HudReading[];
}): JSX.Element {
  const mine = props.readings.filter((reading) => readingTier(reading) === props.tier);
  return (
    <dl
      className={`oyl-hud__panel oyl-hud__fields oyl-hud__fields--${props.tier}`}
      aria-label={PANEL_NAMES[props.tier]}
    >
      {mine.map((reading) => (
        <Field key={reading.key} reading={reading} />
      ))}
    </dl>
  );
}

/**
 * #2383's focus readout: one panel, two description lists — the three large
 * readings, and the four smaller ones under them (`focus-readout.ts`). Two
 * lists rather than one so each row is named, as each tier is, and a screen
 * reader meets them in the order a sighted rider reads them.
 */
function FocusReadout(props: { readonly readings: readonly HudReading[] }): JSX.Element {
  const { main, more, group } = focusReadings(props.readings);
  return (
    <div className="oyl-hud__panel oyl-hud__focus">
      <dl className="oyl-hud__fields oyl-hud__focus-main" aria-label={FOCUS_NAMES.main}>
        {main.map((reading) => (
          <Field key={reading.key} reading={reading} />
        ))}
      </dl>
      <dl className="oyl-hud__fields oyl-hud__focus-more" aria-label={FOCUS_NAMES.more}>
        {more.map((reading) => (
          <Field key={reading.key} reading={reading} />
        ))}
      </dl>
      {/* #3495: a group ride's row, after the ride's own, as the strip is after every other. */}
      {group.length === 0 ? null : (
        <dl className="oyl-hud__fields oyl-hud__focus-group" aria-label={FOCUS_NAMES.group}>
          {group.map((reading) => (
            <Field key={reading.key} reading={reading} />
          ))}
        </dl>
      )}
    </div>
  );
}

/**
 * #2387's totals strip: one description list, one row of small readings, each
 * drawn as every other reading is ({@link Field}), so a value, a unit and a
 * dash read as they do in the tiers. Named, as each tier is.
 */
function TotalsStrip(props: { readonly readings: readonly HudReading[] }): JSX.Element {
  return (
    <dl className="oyl-hud__panel oyl-hud__fields oyl-hud__totals" aria-label={TOTALS_STRIP_NAME}>
      {props.readings.map((reading) => (
        <Field key={reading.key} reading={reading} />
      ))}
    </dl>
  );
}

/** The gap between two of the zone strip's segments, in its 100-wide box — #2384. */
const ZONE_STRIP_GAP = 2;

/**
 * The zone strip — #2384: every power zone of the rider's threshold as a row
 * of equal segments, in zone order, each dimmed onto the panel in its zone's
 * colour, and the zone the rider is in now LIT: its full colour, the strip's
 * full height where the others are less than half of it, and outlined in the
 * HUD's ink. So the zone is read by where the tall segment stands, never by
 * its colour alone (SC 1.4.1), and every segment's outline is a declared 3:1
 * on the panel (SC 1.4.11, `theme.css` §"THE ZONE STRIP").
 *
 * Lit from the zone indicator's own `current`, so it cannot say a zone the
 * number beside it does not; none lit with no live power. Drawn beside that
 * number ({@link Value}), so not at all with no threshold set. An image NAMED
 * with the zone in words, for a screen reader, and no text of its own: the
 * field's number and name stay the reading.
 */
function ZoneStrip(props: { readonly current: number | undefined }): JSX.Element {
  const count = POWER_ZONE_NAMES.length;
  const width = (100 - ZONE_STRIP_GAP * (count - 1)) / count;
  const name = props.current === undefined ? undefined : POWER_ZONE_NAMES[props.current - 1];
  const label =
    props.current === undefined || name === undefined
      ? 'No zone: no power reading'
      : `Zone ${String(props.current)} of ${String(count)}: ${name}`;
  return (
    <svg
      className="oyl-hud__zone-strip"
      viewBox="0 0 100 10"
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      focusable="false"
      data-oyl-zone-lit={props.current === undefined ? '' : String(props.current)}
    >
      {POWER_ZONE_NAMES.map((_, index) => {
        const zone = index + 1;
        const lit = zone === props.current;
        return (
          <rect
            key={zone}
            className={[
              'oyl-hud__zone-strip-segment',
              `oyl-hud__zone-strip-segment--${String(zone)}`,
              ...(lit ? ['oyl-hud__zone-strip-segment--lit'] : []),
            ].join(' ')}
            x={index * (width + ZONE_STRIP_GAP)}
            y={lit ? 0 : 3}
            width={width}
            height={lit ? 10 : 4}
          />
        );
      })}
    </svg>
  );
}

/**
 * #2385's compact route panel: the route's map alone, as a small tile, with
 * the current gradient printed in its top corner.
 *
 * ⚠️ **The gradient is the gradient FIELD's reading**, the one
 * `fields.ts` §`gradientReading` makes from the ride state for the primary
 * list, drawn by the same {@link Value} and {@link SlopeGlyph} in the same
 * band's colour: the same digits, the same sign, the same `%`, and so the
 * same units whatever the rider chose, changing on the render the field
 * changes on. There is no second figure for it to drift from.
 *
 * ⚠️ **Over the map and not in it.** The label is a sibling of the map's box
 * (`StreetMap.tsx` §"A box, a sheet that moves in it"), on its own opaque
 * backing, so a new gradient repaints the label and never the sheet of map
 * under it — #2380's lesson. `street-map.browser.spec.ts` §"#2385" counts the
 * map's paints while the label changes.
 *
 * `heard`: whether a screen reader meets the label. The full HUD's primary
 * list says the gradient already; the focus readout does not (#2383).
 */
function RouteTile(props: {
  readonly figure: ReactNode;
  readonly gradient: HudReading | undefined;
  readonly heard: boolean;
}): JSX.Element {
  const { gradient } = props;
  return (
    <div className="oyl-hud__tile">
      {props.figure}
      {gradient === undefined ? null : (
        <p
          className={`oyl-hud__tile-grade oyl-hud__tile-grade--${bandOf(gradient)}`}
          aria-hidden={props.heard ? undefined : true}
          data-oyl-tile-grade={gradient.value}
        >
          <span className="oyl-visually-hidden">{gradient.label} </span>
          <Value reading={gradient} />
          <span className="oyl-hud__tile-unit">
            {' '}
            {gradient.unit}
            {gradient.slope === undefined ? null : (
              <SlopeGlyph slope={gradient.slope} band={bandOf(gradient)} />
            )}
          </span>
        </p>
      )}
    </div>
  );
}

/**
 * This ride's time in each power zone — #2077: one thin bar, each zone's share
 * a segment in its colour, in zone order. `aria-hidden`, and never the only
 * carrier: the zone indicator's number and name say where the rider is now,
 * and the Analysis screen's zone chart says the whole ride in words. Its
 * outline alone with nothing recorded.
 */
function ZoneBar(props: { readonly shares: readonly number[] }): JSX.Element {
  let from = 0;
  return (
    <svg
      className="oyl-hud__zone-bar"
      viewBox="0 0 100 10"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      data-oyl-zone-shares={props.shares.map((share) => share.toFixed(3)).join(',')}
    >
      {props.shares.map((share, index) => {
        const width = share * 100;
        const x = from;
        from += width;
        return width > 0 ? (
          <rect
            key={index}
            className={`oyl-hud__zone-bar-part oyl-hud__zone-bar-part--${String(index + 1)}`}
            x={x}
            y={0}
            width={width}
            height={10}
          />
        ) : null;
      })}
      <rect className="oyl-hud__zone-bar-scale" x="0" y="0" width="100" height="10" />
    </svg>
  );
}

/**
 * A reading's value — and, for a signed one (#2071, the gradient's), its sign
 * in a span of its own: `theme.css` §"THE GRADIENT, PRIMARY" sets the sign
 * smaller than the digits, which is what lets `+12.5` fit a primary track on
 * a phone on its side. The text is the value's own, so a reader of the `dd`
 * reads `+4.5` exactly as `fields.ts` formatted it.
 *
 * #2291: the gradient's DIGITS are a span of their own too, which `theme.css`
 * colours by the band, and the sign is not in it. The digits are never under
 * 24 px, so a band's colour is a large-text pair (3:1, declared in
 * `tokens.ts`); the sign is half their size, small text, and keeps the ink.
 */
function Value(props: { readonly reading: HudReading }): JSX.Element {
  const { value, slope, grade, zone } = props.reading;
  // #2077: the zone's number beside a swatch of the zone's own colour. The
  // swatch is `aria-hidden`: the number IS the reading, and the name under it
  // says the same in words, so the colour is never the only carrier.
  // #2384: and the zone strip after the number, in the same row, so the strip
  // takes the width beside the number rather than a row of its own (a row more
  // pushed a lap race's standings into the actions panel on a tablet).
  if (zone !== undefined) {
    return (
      <span className="oyl-hud__zone-now">
        {zone.current === undefined ? null : (
          <svg
            className={`oyl-hud__zone-swatch oyl-hud__zone-swatch--${String(zone.current)}`}
            viewBox="0 0 10 10"
            aria-hidden="true"
            focusable="false"
          >
            <rect x="0" y="0" width="10" height="10" rx="2" />
          </svg>
        )}
        {value}
        <ZoneStrip current={zone.current} />
      </span>
    );
  }
  const sign = value.charAt(0);
  const signed = slope !== undefined && (sign === '+' || sign === '-');
  const digits = signed ? value.slice(1) : value;
  const drawn = grade === undefined ? digits : <span className="oyl-hud__digits">{digits}</span>;
  if (!signed) return <>{drawn}</>;
  return (
    <>
      <span className="oyl-hud__sign">{sign}</span>
      {drawn}
    </>
  );
}

/** The band of the grade a reading shows — #2291. @see HudReading.grade */
function bandOf(reading: HudReading): GradeBandKey {
  return gradeBand(reading.grade ?? 0).key;
}

/**
 * The gradient's slope glyph — #2071: a short stroke beside its unit, rising
 * for a climb, falling for a descent, flat for level road, so the sign is
 * read as a shape as well as a character (`fields.ts`
 * §`HudReading.slope`). ⚠️ `aria-hidden`: the signed value says it in text.
 *
 * #2291: STEEPER for a steeper band ({@link SLOPE_RISE}), and in the band's
 * colour, so the band the digits are coloured by is a shape as well — colour
 * is never the only thing that says it.
 */
function SlopeGlyph(props: {
  readonly slope: 'up' | 'down' | 'level';
  readonly band: GradeBandKey | undefined;
}): JSX.Element {
  const rise = props.slope === 'level' ? 0 : SLOPE_RISE[props.band ?? 'wall'];
  const half = rise / 2;
  // Top-down in its 16 × 12 box: a rising stroke ends higher than it starts.
  const [from, to] = props.slope === 'up' ? [6 + half, 6 - half] : [6 - half, 6 + half];
  return (
    <svg
      className="oyl-hud__slope"
      viewBox="0 0 16 12"
      aria-hidden="true"
      focusable="false"
      data-oyl-slope={props.slope}
    >
      <line x1="1" y1={from} x2="15" y2={to} />
    </svg>
  );
}

/**
 * How far the slope glyph's stroke climbs or falls across its box, by band —
 * #2291. A flat stretch that is not level is a slight tilt, and each band up
 * is a steeper one; a descent (every grade at or below −3 %) falls as a steep
 * climb rises. 10 is the box's whole usable height, #2071's one angle.
 */
const SLOPE_RISE: Readonly<Record<GradeBandKey, number>> = {
  descent: 8,
  flat: 3,
  climb: 6,
  steep: 8,
  wall: 10,
};

/**
 * The shelter mark — #2426: the Draft field's sign that the rider is IN the
 * draft. A low arch, the rider ahead, over a solid filled pocket, the
 * sheltered air the rider sits in: a closed, filled shape drawn here and taken
 * from no icon set, which reads at HUD size with no colour at all. Drawn
 * beside the field's label rather than its number, so it can never push the
 * unit off the number's line (#2130) or add a line to the field.
 *
 * ⚠️ `aria-hidden`: the words under the number say it (`fields.ts`
 * §`HudReading.sheltered`). No motion: it is there or it is not.
 */
function ShelterMark(): JSX.Element {
  return (
    <svg
      className="oyl-hud__shelter"
      viewBox="0 0 16 12"
      aria-hidden="true"
      focusable="false"
      data-oyl-shelter=""
    >
      <path className="oyl-hud__shelter-arch" d="M1 9 Q8 -1 15 9" />
      <path className="oyl-hud__shelter-pocket" d="M4 11 Q8 4 12 11 Z" />
    </svg>
  );
}

/**
 * A field's gauge — #787, the draft's (#327's indicator criteria): a bar
 * filled to `fraction` inside an outline that IS the full scale, with the
 * full-scale end drawn heavier, so "I am getting all there is" is legible.
 *
 * ⚠️ `aria-hidden`: the value and the phrase under it say the same thing in
 * words (`fields.ts` §`HudReading.gauge`). An SVG, as the elevation strip is,
 * so the fill is an attribute and no inline style is needed.
 */
function Gauge(props: { readonly fraction: number }): JSX.Element {
  const filled = Math.max(0, Math.min(1, props.fraction)) * 100;
  return (
    <svg
      className="oyl-hud__gauge"
      viewBox="0 0 100 10"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      data-oyl-gauge={filled.toFixed(1)}
    >
      <rect className="oyl-hud__gauge-fill" x="0" y="0" width={filled} height="10" />
      <rect className="oyl-hud__gauge-scale" x="0" y="0" width="100" height="10" />
      <line className="oyl-hud__gauge-full" x1="100" y1="0" x2="100" y2="10" />
    </svg>
  );
}

/**
 * The elevation profile with "you are here", and the road ahead beside it.
 *
 * #94 calls this *"the single most motivating element — it shows what is coming
 * and what is done"*. It is an SVG rather than a canvas for the same reason the
 * rest of the HUD is DOM, and it is drawn from the profile's own grid so the
 * shape a rider sees is the shape the trainer is about to make them ride.
 *
 * ⚠️ The marker's position, the sentence and the accessible name all come from
 * one {@link profileReading}, which reads the ride state's distance and nothing
 * else. #94's third criterion asks for exactly that — *"a test asserts the
 * marker tracks the physics position rather than a separately-computed value
 * that can drift"* — and the way to satisfy it is to leave no second value in
 * existence to drift from. This component therefore computes no percentage of
 * its own; it is handed one and renders it three ways.
 *
 * ⚠️ **The picture is unchanged on a loop and that is deliberate — #287.** The
 * elevation profile genuinely ends, so there is no more road to draw; what a
 * second lap changes is where the marker is on it, which now sweeps the strip
 * again rather than sitting on the right-hand edge for the rest of the ride.
 *
 * ## Filled, and the road ahead beside it — #2075
 *
 * The whole route is a FILLED shape since #2075 (in `hudBorder` until
 * #2291), with the marker in `hudInk` over a wider stroke of the panel's
 * surface, so it reads against the fill and the empty sky alike. Beside it,
 * {@link LookAheadStrip} draws the road ahead (2 km since #2291) at a fixed
 * scale, and the next climb is written under it.
 *
 * ## Shaded by steepness — #2291
 *
 * The whole route's fill is its grade bands since #2291 ({@link routeBands}),
 * where it was one grey: each band's run a column of its colour and pattern,
 * as on the road ahead, CLIPPED to the route's filled shape so the shape is
 * the route's and the shading says how steep each part of it is. The patterns
 * are the road ahead's, sized for this strip's 100 × 24 box ({@link
 * ROUTE_PATTERN}), so a band is not told by colour alone here either. The
 * marker is drawn over the bands as before, its surface-coloured edge what
 * separates it from each band's colour (each a declared 3:1 on the surface).
 */
function ElevationStrip(props: {
  readonly reading: ProfileReading;
  readonly profile: HudInput['profile'];
  readonly distance: number;
  readonly units: UnitSystem;
}): JSX.Element {
  // React's ids carry punctuation a `url(#…)` reference need not survive.
  const id = `oyl-route-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const { profile } = props;
  // Once per route: the HUD renders many times a second, the route never changes.
  const fill = useMemo(() => {
    const points = strip(profile.elevations);
    if (points === '') return null;
    return (
      <>
        <defs>
          <clipPath id={`${id}-shape`}>
            <polygon className="oyl-hud__profile-shape" points={`0,24 ${points} 100,24`} />
          </clipPath>
          {GRADE_BANDS.map((band) => (
            <BandPattern key={band.key} id={`${id}-${band.key}`} band={band} {...ROUTE_PATTERN} />
          ))}
        </defs>
        <g className="oyl-hud__profile-fill" clipPath={`url(#${id}-shape)`}>
          {routeBands(profile).map((run) => (
            <rect
              key={`${run.band}-${String(run.from)}`}
              className={`oyl-hud__profile-run oyl-hud__profile-run--${run.band}`}
              x={run.from * 100}
              y={0}
              width={(run.to - run.from) * 100}
              height={24}
              fill={`url(#${id}-${run.band})`}
              data-band={run.band}
            />
          ))}
        </g>
      </>
    );
  }, [id, profile]);
  const percent = props.reading.position * 100;
  const ahead = lookAhead(profile, props.distance);
  const climb = nextClimbText(ahead.climb, props.units);
  return (
    <div className="oyl-hud__profile">
      <div className="oyl-hud__strips">
        {/*
          #2419: the whole route's artwork and the rider's marker are TWO
          layers in one box. The artwork never changes on a ride, and on its
          own compositor layer (`theme.css` §"THE ROUTE PANEL'S LAYERS") a
          change anywhere else in the HUD — a field's value, the zone bar, the
          recent graph, the trainer's line — no longer pulls its clip path and
          patterns into a raster: on the owner's tablet that held a real ride
          at 166 ms a frame. The marker is the box's size and moved by a
          `transform` alone, so moving it paints nothing either.
        */}
        <div className="oyl-hud__profile-box">
          <svg
            className="oyl-hud__profile-svg"
            viewBox="0 0 100 24"
            preserveAspectRatio="none"
            role="img"
            aria-label={props.reading.label}
          >
            {fill}
          </svg>
          <svg
            className="oyl-hud__profile-marker"
            viewBox="0 0 100 24"
            preserveAspectRatio="none"
            aria-hidden="true"
            // The fraction along the strip, as a percentage of the marker's
            // own width, which is the strip's: the place it was drawn at with
            // `x1` before #2419, and the number the sentence below is rounded
            // from.
            style={{ transform: `translateX(${String(percent)}%)` }}
          >
            <line className="oyl-hud__profile-here-edge" x1={0} y1={0} x2={0} y2={24} />
            <line
              className="oyl-hud__profile-here"
              x1={0}
              y1={0}
              x2={0}
              y2={24}
              data-testid="oyl-hud-position"
              // ⚠️ **The contract this attribute carries changed in #287**: it is
              // the fraction along the profile, WRAPPED on a `loop: true` route and
              // clamped on any other, rather than always clamped. It is the same
              // number the marker's place is drawn from and the same one the
              // sentence below is rounded from, so a test reading it is reading
              // what the rider sees. `HudPanel.a11y.test.tsx` asserts both halves.
              data-position={String(props.reading.position)}
            />
          </svg>
        </div>
        <LookAheadStrip
          ahead={ahead}
          label={nextClimbLabel(ahead.climb, props.units)}
          title={lookAheadTitle(props.units)}
        />
      </div>
      {/*
        The non-visual equivalent, which the rest of this app provides for every
        chart (#77's, #50's). A profile is a picture of a number, and the number
        is available. The next climb is its own line beside it (#2075), so a
        sentence other features read whole stays the sentence it was; since
        #2291 it names the top of the climb the rider is on.
      */}
      <div className="oyl-hud__profile-captions">
        <p className="oyl-hud__profile-text">{props.reading.text}</p>
        {climb === undefined ? null : (
          <p className="oyl-hud__ahead-text" data-testid="oyl-hud-next-climb">
            {climb}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The road ahead — #2075, `look-ahead.ts`; 2 km of it since #2291.
 *
 * The viewBox is the window itself: {@link LOOK_AHEAD_METRES} across and
 * {@link LOOK_AHEAD_RISE_METRES} of height up, so a metre of climb is the same
 * height on every route and a steeper road is a steeper line. The rider is the
 * left edge. Each run of one grade band is a column of the strip's full
 * height filled with its band's PATTERN — the band's colour under hatching or
 * dots in the panel's own surface — so a band is never told by colour alone
 * (SC 1.4.1), and a descent is as tall as a climb (the owner's review of
 * 2026-11-05). The road is a line over the bands; the caption under the
 * strips says the next climb in words.
 *
 * `role="img"` with the next climb as its name, as the whole route's strip is
 * named by its sentence.
 *
 * #2291: the top of the climb the rider is on, or of the next one, is a
 * dashed ink line across the strip where the climb ends, when the window
 * reaches it — a SHAPE, unlike the rider's solid edge. On a climb the caption
 * says how far it is; before one, the strip's name does, and the caption
 * keeps #2075's phrase (`look-ahead.ts` §`nextClimbText` says why).
 *
 * #2593: a TITLE, `Next 2 km` in the rider's units (`look-ahead.ts`
 * §`lookAheadTitle`), so the strip reads as the road ahead and not as a second
 * whole-route strip — the owner had not noticed it was one. ⚠️ **Over the
 * strip's top end corner, on the panel's own surface, and not a row of its
 * own**: the route panel's height is measured to the pixel against the leaning
 * rider and a Delivery ride's map credit on a phone (`theme.css` §"THE ROAD
 * AHEAD", §"COLUMN"), and a line over the far end of the window takes none of
 * it. The far top corner is where the road least often is: a climb ahead
 * rises from the floor, and only one gaining most of
 * `LOOK_AHEAD_RISE_METRES` inside the window reaches it. `aria-hidden`: the
 * strip's own name already begins with the window in words.
 */
function LookAheadStrip(props: {
  readonly ahead: LookAhead;
  readonly label: string;
  readonly title: string;
}): JSX.Element {
  // React's ids carry punctuation a `url(#…)` reference need not survive.
  const id = `oyl-ahead-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const { ahead } = props;
  const yOf = (height: number): number =>
    LOOK_AHEAD_RISE_METRES - Math.min(LOOK_AHEAD_RISE_METRES, Math.max(0, height));
  const road = ahead.points
    .map((point) => `${String(point.ahead)},${String(yOf(point.height))}`)
    .join(' ');
  // The climb's top, where the window reaches it.
  const top =
    ahead.climb !== undefined && ahead.climb.topIn <= ahead.length ? ahead.climb.topIn : undefined;
  return (
    <div className="oyl-hud__ahead-box">
      <svg
        className="oyl-hud__ahead-svg"
        viewBox={`0 0 ${String(LOOK_AHEAD_METRES)} ${String(LOOK_AHEAD_RISE_METRES)}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`The ${LOOK_AHEAD_WORDS}: ${props.label}`}
        data-testid="oyl-hud-look-ahead"
      >
        <defs>
          {GRADE_BANDS.map((band) => (
            <BandPattern key={band.key} id={`${id}-${band.key}`} band={band} {...AHEAD_PATTERN} />
          ))}
        </defs>
        {ahead.runs.map((run) => (
          // The owner's review of 2026-11-05: each band at the strip's FULL
          // height, not under the road's line. At the fixed scale a descent or
          // a flat ends at the window's floor and was a sliver a pixel or two
          // tall; a band's height now says nothing, so every band is as
          // readable as a climb's, and the road's shape is the line below.
          <rect
            key={`${run.band}-${String(run.start)}`}
            className={`oyl-hud__ahead-run oyl-hud__ahead-run--${run.band}`}
            x={run.start}
            y={0}
            width={run.end - run.start}
            height={LOOK_AHEAD_RISE_METRES}
            fill={`url(#${id}-${run.band})`}
            data-band={run.band}
            data-start={String(run.start)}
            data-end={String(run.end)}
          />
        ))}
        {/*
        The road itself, at the fixed scale, over the bands: the ink line on a
        wider stroke of the panel's surface, as the whole route's marker is
        drawn, so it reads on every band's colour and pattern alike.
      */}
        <polyline className="oyl-hud__ahead-road-edge" points={road} />
        <polyline className="oyl-hud__ahead-road" points={road} data-testid="oyl-hud-road-ahead" />
        {top === undefined ? null : (
          <>
            <line
              className="oyl-hud__ahead-top-edge"
              x1={top}
              y1={0}
              x2={top}
              y2={LOOK_AHEAD_RISE_METRES}
            />
            <line
              className="oyl-hud__ahead-top"
              x1={top}
              y1={0}
              x2={top}
              y2={LOOK_AHEAD_RISE_METRES}
              data-testid="oyl-hud-climb-top"
              data-ahead={String(top)}
            />
          </>
        )}
        <line
          className="oyl-hud__ahead-here"
          x1={0}
          y1={0}
          x2={0}
          y2={LOOK_AHEAD_RISE_METRES}
          data-height={String(ahead.riderHeight)}
        />
      </svg>
      <span className="oyl-hud__ahead-title" aria-hidden="true" data-testid="oyl-hud-ahead-title">
        {props.title}
      </span>
    </div>
  );
}

/**
 * One pattern cell, in its strip's own units — #2291, so the road ahead and
 * the whole route draw the same patterns at about the same size on screen.
 */
interface PatternCell {
  readonly width: number;
  readonly height: number;
}

/**
 * The road ahead's cell, in metres across and metres up: about 11 by 10 px on
 * a 270 px strip 3.5 rem tall, as it was at 1 km (40 by 20 then).
 */
const AHEAD_PATTERN: PatternCell = {
  width: LOOK_AHEAD_METRES / 25,
  height: LOOK_AHEAD_RISE_METRES / 5,
};

/** The whole route's, in its 100 × 24 box: about 11 by 10 px on a 270 px strip 2.5 rem tall. */
const ROUTE_PATTERN: PatternCell = { width: 4, height: 6 };

/** One band's fill: its colour, and the marks that tell it apart without colour. */
function BandPattern(
  props: { readonly id: string; readonly band: GradeBand } & PatternCell,
): JSX.Element {
  const { width, height } = props;
  const { pattern } = props.band;
  return (
    <pattern
      id={props.id}
      className={`oyl-hud__band oyl-hud__band--${props.band.key}`}
      patternUnits="userSpaceOnUse"
      width={width}
      height={height}
      data-pattern={pattern}
    >
      <rect className="oyl-hud__band-fill" x={0} y={0} width={width} height={height} />
      {pattern === 'dots' ? (
        <ellipse
          className="oyl-hud__band-dot"
          cx={width / 2}
          cy={height / 2}
          rx={width * 0.15}
          ry={height * 0.15}
        />
      ) : null}
      {pattern === 'hatch' || pattern === 'dense-hatch' || pattern === 'cross-hatch' ? (
        <line className="oyl-hud__band-mark" x1={0} y1={height} x2={width} y2={0} />
      ) : null}
      {pattern === 'dense-hatch' ? (
        <line className="oyl-hud__band-mark" x1={-width / 2} y1={height} x2={width / 2} y2={0} />
      ) : null}
      {pattern === 'dense-hatch' ? (
        <line className="oyl-hud__band-mark" x1={width / 2} y1={height} x2={width * 1.5} y2={0} />
      ) : null}
      {pattern === 'cross-hatch' ? (
        <line className="oyl-hud__band-mark" x1={0} y1={0} x2={width} y2={height} />
      ) : null}
    </pattern>
  );
}

/** The profile as SVG polyline points, normalised into the 100×24 viewBox. */
function strip(elevations: readonly number[]): string {
  if (elevations.length === 0) {
    return '';
  }
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  for (const elevation of elevations) {
    lowest = Math.min(lowest, elevation);
    highest = Math.max(highest, elevation);
  }
  // A flat route has no range to normalise against; drawing it down the middle
  // is honest and dividing by zero is not.
  const range = highest - lowest;
  const step = elevations.length > 1 ? 100 / (elevations.length - 1) : 0;
  const parts: string[] = [];
  for (let index = 0; index < elevations.length; index += 1) {
    const height = range > 0 ? ((elevations[index] as number) - lowest) / range : 0.5;
    parts.push(`${(index * step).toFixed(2)},${(24 - height * 24).toFixed(2)}`);
  }
  return parts.join(' ');
}
