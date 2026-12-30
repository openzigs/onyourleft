// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The page the ride-layout half of the browser gate drives — #373, and since
 * #423 the stage.
 *
 * It renders the **real** `shell/AppShell.tsx` at the **real** game route,
 * hands it a game port with one route on it, and then **rides**: it ticks the
 * picker's own checkboxes, types a wind speed and presses the picker's own
 * *Ride* button. What is on the page after that is what a rider has — the real
 * `GameView` on the real stage, the real `HudPanel` over it, the shell with its
 * chrome absent because `GameView` told it so — under the **real**
 * `design/theme.css`. Nothing about the geometry is this file's.
 *
 * ## ⚠️ A reviewer who remembers this file rendering `<HudPanel>` by hand is
 * reading the old one, and the difference is the point of #423
 *
 * Until #423 this page hid the shell's view and mounted a **copy of
 * `GameView`'s markup** beside it — a `section.oyl-game` with a canvas and a
 * panel, typed out here. That was honest about the box model and blind to
 * everything #423 is: whether the stage class is on the element, whether the
 * shell stops rendering its header when a ride starts, whether the notices are
 * inside the HUD's grid. A harness that re-types the product's markup measures
 * its own typing (#236 is what that costs). So the ride is now started the way
 * a rider starts it, and a `GameView` that stopped putting `oyl-game--riding`
 * on its root, or a shell that stopped listening, fails here rather than
 * passing over a fixture that still does both.
 *
 * ## What it exists to catch, and why no other gate could
 *
 * Measured on a Pixel Tablet, landscape, on 2026-09-20 (#422): canvas, HUD
 * fields, elevation strip and plan view visible; **Pause, End ride and the
 * trainer line below the fold**; about 53 % of the display blank. #419 had
 * already measured the same thing in this harness at four viewports. Every
 * gate was green, because `test:a11y` renders into jsdom, which performs no
 * layout (docs/agents/accessibility.md §4e); `shell.browser.spec.ts` measures chrome at 320×256
 * and never renders a HUD; `hud.browser.spec.ts` measures grid tracks and never
 * asks where the panel is on the page; and **nothing measured any ride screen
 * at a landscape-tablet viewport at all**.
 *
 * ## The fixture is the WIDEST ride the picker can start
 *
 * A pacer **and** a ghost **and** a wind, so the secondary tier carries six
 * fields rather than four, and a trainer that accepts gradients, so the trainer
 * line is there. A HUD that fits with four fields and clips with six is the
 * failure this would otherwise miss, and every one of those is a checkbox a
 * rider can tick.
 *
 * ## The control, and why a green run would otherwise mean nothing
 *
 * ⚠️ `window.__oylRide.unstage()` takes `oyl-game--riding` **off the live
 * element** — the same DOM, the same stylesheet, the same viewport, without the
 * one class #423 added. The spec requires *Pause* to be **below the fold**
 * again at a landscape phone, which is #419's own measurement. Without it a
 * stylesheet that failed to load, a ride that never started and a HUD that
 * rendered nothing would all report "every control is on screen".
 *
 * React does not put the class back: `className` is a constant string in
 * `GameView`, so no later render has a changed prop to write.
 *
 * ## What this page does NOT prove
 *
 * That the ride screen **looks right** — there is no reference image and ADR
 * 0009 forbids deriving one from another product. It renders **no WebGL**
 * (but for `?corridor=late`): no
 * renderer is handed to the shell, so the canvas is the shipping element with
 * the shipping box and nothing drawn in it; `game.html` owns the scene. And it
 * says nothing about a real tablet: 1280×800 in a headless Chromium has no
 * status bar, no gesture bar and no thumb.
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

import {
  altitudeMetres,
  beatsPerMinute,
  buildGhostTrack,
  degreesLatitude,
  degreesLongitude,
  expandWorkout,
  geographicPosition,
  joules,
  kilocalories,
  kilograms,
  metres,
  routeProfile,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
  type RoutePoint,
  type RouteProfile,
  type TimeInZones,
  type WorkoutRescue,
} from '@onyourleft/domain';

import { scriptedSidePairing } from '../src/camera/testing';
import { roomPortOver } from '../src/net/room-port';
import { frameRider, lapFrameRider, ScriptedRoom, standingsRider } from '../src/net/testing';
import { FLAG_COASTING, FLAG_PLAUSIBILITY, FRAME_INTERVAL_MS } from '@onyourleft/protocol';
import type { GamePort } from '../src/game/GameView';
import type { ModelTacticsPort, TacticsStatus } from '../src/game/lap-race/model-tactics-port';
import type { PacerPort, PacerStatus } from '../src/instance/pacer-port';
import type { GameRenderer } from '../src/game/port';
import { loadBuiltInCircuits } from '../src/game/circuits/circuits';
import type { GameNotRecordedReason, GameTrainerPort } from '../src/game/trainer-port';
import type { LapFigures } from '../src/recording/laps';
import type { RideTotals } from '../src/recording/totals';
import { CUES_STORAGE_KEY, DEFAULT_CUES, writeCuePreference } from '../src/game/cue-preference';
import {
  HUD_LAYOUT_STORAGE_KEY,
  HUD_PANELS,
  HUD_TEXT_SIZES,
  writeHudLayout,
} from '../src/game/hud/hud-layout-preference';
import { COLLAPSIBLE_PANELS, writeRideChrome } from '../src/game/hud/ride-chrome-preference';
import { writeRealisticWorldChoice } from '../src/game/world-preference';
import { longestReplanSentence } from './replan-longest';
import { RELEASE_INCOMPLETE } from '../src/workout/session';
import { withTraceSample, type WorkoutGraphInput } from '../src/workout/workout-graph';
import { MAXIMUM_ROUTE_NAME_LENGTH } from '../src/routes/save';
import { AppShell } from '../src/shell/AppShell';
import { viewGroupsLoaded } from './views-loaded';
import { corridorRide, corridorRideKind } from './ride-corridor';
import { writeDeliveryAssist } from '../src/game/delivery/assist-preference';
import {
  DEFAULT_GROUP_RIDE,
  GROUP_RIDE_MOST_BOTS,
  GROUP_RIDE_STORAGE_KEY,
  writeGroupRideKept,
} from '../src/game/group-ride/choice';
import { writeDeliveryProgress } from '../src/game/delivery/delivery-progress';
import { PACER_STORAGE_KEY } from '../src/game/pacer-preference';
import { RIDER_DRAFT_STORAGE_KEY, writeRiderDraftChoice } from '../src/game/rider-draft-preference';
import { deliveryTown } from '../src/game/delivery/delivery-town-testing';
import type { CapabilityProbe } from '../src/support/bluetooth-support';
import { AI_PACER_LINE } from './ai-pacer-line';

// The shipping stylesheet, which is the whole point — see this file's header.
import '../src/design/theme.css';
import '../src/design/tailwind.css';

/** A browser with no Bluetooth, which is what a headless Chromium is. */
const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

/** The class #423 added, and the one thing the control removes. */
const STAGE_CLASS = 'oyl-game--riding';

/** How long the harness waits for the product to get somewhere, in milliseconds. */
const PATIENCE_MS = 10_000;

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/** One thing a rider has to be able to see or press. */
export interface StageItem {
  /** What it is, for a failure message a person can act on. */
  readonly name: string;
  readonly box: Box;
  /**
   * Whether the element is the topmost thing at its own centre.
   *
   * ⚠️ Hit-tested rather than inferred from a box, which is
   * `shell.browser.spec.ts`'s posture toward the skip link: two panels can
   * each be wholly inside the viewport and one of them be underneath the
   * other, and a rectangle cannot say which.
   */
  readonly onTop: boolean;
}

export interface StageMeasurement {
  readonly viewport: { readonly width: number; readonly height: number };
  /** The stage, or `undefined` once the control has taken the class off. */
  readonly stage: Box | undefined;
  readonly world: Box | undefined;
  /** Every direct child of `.oyl-hud` — the panels, and the notice slot if any. */
  readonly panels: readonly StageItem[];
  /** Every reading, the strip, the plan view, the trainer line and both controls. */
  readonly items: readonly StageItem[];
  /**
   * #2076: the ride-so-far readings a phone's overlay hides by clip
   * (`theme.css` §"THE RIDE SO FAR") — set apart from {@link items} rather
   * than listed as readings off the stage, so every case that holds the
   * readings on the stage holds the ones that ARE drawn. Where they are drawn
   * they are {@link items} like any reading; `ride.browser.spec.ts` §"#2076"
   * holds which viewports give them way.
   */
  readonly givenWay: readonly string[];
  /** The labels of the readings, in document order, per tier. */
  readonly primary: readonly string[];
  readonly secondary: readonly string[];
  /** #2383: the focus readout's labels and values, in document order; empty in full. */
  readonly focus: readonly string[];
  readonly focusValues: readonly string[];
  /** #2387: the totals strip's labels and values, in document order; empty with none. */
  readonly totals: readonly string[];
  readonly totalsValues: readonly string[];
  /** Type sizes in CSS pixels, so "visibly larger" is read off the engine. */
  readonly primaryValuePixels: number;
  readonly secondaryValuePixels: number;
  /** Whether each piece of page chrome is in the document at all. */
  readonly chrome: {
    readonly header: boolean;
    readonly navigation: boolean;
    readonly summary: boolean;
    readonly footer: boolean;
    readonly skipLink: boolean;
  };
  /** How far anything has been scrolled. A reachable control needs all three at 0. */
  readonly scrollY: number;
  readonly stageScrollTop: number;
  /** How far the document COULD scroll: `scrollHeight − innerHeight`. */
  readonly pageOverflow: number;
  /** What `theme.css` resolved a panel's background to, as a load check. */
  readonly panelBackground: string;
  /**
   * #1111: the moving time's text against its own field — how wide the value
   * is drawn, how wide the field is, and on how many lines. Here rather than
   * read by the spec so a measurement taken without anchor positioning (#1120)
   * carries it too.
   */
  readonly moving: {
    readonly text: string;
    readonly width: number;
    readonly field: number;
    readonly lines: number;
    /**
     * #1124: how far the secondary tier's grid runs past its own panel —
     * `scrollWidth − clientWidth` of `.oyl-hud__fields--secondary`. A track
     * sized from the time's content can only take its room from the others,
     * so a layout with too little room overflows here rather than squeezing
     * the time.
     */
    readonly secondaryOverflow: number;
  };
  /**
   * #875: a race's *Join voice on Discord* button on its start line, and what
   * is beside it, or `undefined` where the HUD renders none. Here rather than
   * read by the spec so a measurement taken without anchor positioning (#1120)
   * carries it too.
   */
  readonly voice: VoiceMeasurement | undefined;
}

/** @see StageMeasurement.voice */
export interface VoiceMeasurement {
  /** The link drawn as a button, hit-tested at its centre. */
  readonly button: StageItem;
  /** Whether a point 2 px inside each of its four corners hits it too. */
  readonly cornersOnTop: boolean;
  readonly classes: string;
  /** Its text, which is its accessible name. */
  readonly text: string;
  /** How far its words run past its own box: `scrollWidth − clientWidth`. */
  readonly overflow: number;
  /** On how many lines each of its two halves is set: it breaks between them, not inside one. */
  readonly halfLines: readonly number[];
  readonly href: string;
  /** The panel it stands on, and that panel's computed background. */
  readonly panel: Box;
  readonly panelBackground: string;
  /** The button's own computed fill and label. */
  readonly fill: string;
  readonly label: string;
  /** The race's notice, *Start the race* (if offered) and the notice cell. */
  readonly notice: Box | undefined;
  readonly start: Box | undefined;
  readonly cell: Box | undefined;
}

/** @see StageMeasurement.voice */
function voiceOf(): VoiceMeasurement | undefined {
  const panel = document.querySelector('.oyl-hud__race .oyl-hud__voice');
  const link = panel?.querySelector('a');
  if (panel === null || panel === undefined || link === null || link === undefined) {
    return undefined;
  }
  const box = boxOf(link);
  const hits = (x: number, y: number): boolean => {
    const hit = document.elementFromPoint(x, y);
    return hit !== null && (hit === link || link.contains(hit));
  };
  const start = [...document.querySelectorAll('.oyl-hud__race button')].find(
    (each) => textOf(each) === 'Start the race',
  );
  const notice = document.querySelector('.oyl-hud__race > .oyl-status');
  const cell = document.querySelector('.oyl-hud__notices');
  const style = window.getComputedStyle(link);
  return {
    button: item(`voice: ${textOf(link)}`, link),
    cornersOnTop:
      box.width > 4 &&
      box.height > 4 &&
      hits(box.left + 2, box.top + 2) &&
      hits(box.right - 2, box.top + 2) &&
      hits(box.left + 2, box.bottom - 2) &&
      hits(box.right - 2, box.bottom - 2),
    classes: link.className,
    text: link.textContent ?? '',
    overflow: link.scrollWidth - link.clientWidth,
    halfLines: [...link.querySelectorAll('.oyl-hud__voice-words')].map((each) =>
      Math.round(
        each.getBoundingClientRect().height /
          Number.parseFloat(window.getComputedStyle(each).lineHeight),
      ),
    ),
    href: link.getAttribute('href') ?? '',
    panel: boxOf(panel),
    panelBackground: window.getComputedStyle(panel).backgroundColor,
    fill: style.backgroundColor,
    label: style.color,
    notice: notice === null ? undefined : boxOf(notice),
    start: start === undefined ? undefined : boxOf(start),
    cell: cell === null ? undefined : boxOf(cell),
  };
}

/** @see StageMeasurement.moving */
function secondaryOverflowOf(): number {
  const secondary = document.querySelector('.oyl-hud__fields--secondary');
  return secondary === null ? 0 : secondary.scrollWidth - secondary.clientWidth;
}

/**
 * #1120 — which `@supports not (anchor-name: …)` rules are in force when the
 * stage is laid out as an engine with no anchor positioning lays it out.
 *
 * - `'shipped'`: what such an engine applies — every `@supports (anchor-name:
 *   …)` block taken out and every `@supports not (anchor-name: …)` block put in
 *   force. The fallback a rider on a WebView older than Chrome 125 gets.
 * - `'none'`: the anchor blocks taken out and the fallback blocks taken out
 *   too — what `main` gave such an engine before #1120. The CONTROL: the same
 *   floors must FAIL over it, or the fallback is being held over a layout that
 *   never depended on it.
 */
export type AnchorFallback = 'shipped' | 'none';

/** What {@link withoutAnchors} measured, and the proof that it changed something. */
export interface WithoutAnchors {
  readonly measurement: StageMeasurement;
  /** `@supports (anchor-name: …)` blocks taken out. */
  readonly removed: number;
  /** `@supports not (anchor-name: …)` blocks put in force. */
  readonly forced: number;
  /** `@supports not (anchor-name: …)` blocks taken out (`'none'` only). */
  readonly dropped: number;
  /** Elements on the stage with an `anchor-name` or a `position-anchor`, before. */
  readonly anchoredBefore: number;
  /** The same count with the blocks taken out — zero, or nothing was taken out. */
  readonly anchoredAfter: number;
  /** Whether every rule was put back exactly: the stylesheet's text, before and after. */
  readonly restored: boolean;
}

declare global {
  interface Window {
    __oylRide?: {
      readonly ready: boolean;
      readonly errors: readonly string[];
      readonly measure: () => StageMeasurement;
      /** The control. @see this file's header */
      readonly unstage: () => void;
      /** What Capacitor's Android shell injected until #3594. @see theme.css §--oyl-safe-top */
      readonly setSafeArea: (pixels: number) => void;
      /** #439's control: the shell's old `min-height: 100vh`. @see restoreFullHeightShell */
      readonly restoreFullHeightShell: () => void;
      /** #437's control: a notice takes the route cell even collapsed. */
      readonly restoreNoticeTakesTheRoute: () => void;
      /** #1120: the stage as an engine with no anchor positioning lays it out. */
      readonly withoutAnchors: (fallback: AnchorFallback) => WithoutAnchors;
    };
  }
}

const errors: string[] = [];

/**
 * A rolling route, so the gradient field and the trainer line carry a sign:
 * 40 km, or its first `count` hundred metres.
 */
function route(count = 400): RouteProfile {
  const points: RoutePoint[] = [];
  const spacing = 100;
  for (let index = 0; index <= count; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * spacing) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(60 + 40 * Math.sin((index / 400) * 6 * Math.PI)),
    });
  }
  return routeProfile(points);
}

/**
 * `ride.html?picker=chooser&plan=short` — #3614: the chooser's first route is
 * the first **4 km** of {@link route}, the same road and so the same
 * gradients, a tenth as long. The group's plan costs what the route is long
 * (`group-ride/plan-solve.ts`): for the 40 km it is two seconds of one core on
 * a desk, and on the merge queue's runner, where three browsers share two
 * cores, it was over fifteen (run 46886737605). A case that only needs *a*
 * plan to land asks for this one, which is a tenth of that everywhere.
 */
const SHORT_PLAN = new URLSearchParams(window.location.search).get('plan') === 'short';

/**
 * `ride.html?climb=ahead` / `?climb=on` — #2593: the same 40 km as
 * {@link route}, flat at 60 m but for one 800 m climb at 6 %, 300 m from the
 * start (`ahead`, so the climb callout says how far it is) or from the start
 * itself (`on`, so it counts down to the top). The rest of the ride is the
 * widest one, as ever. With `?corridor=` the corridor's own 2 km road carries
 * the same climb (`ride-corridor.ts`), so the map credit stands beside it.
 */
const CLIMB_QUERY = new URLSearchParams(window.location.search).get('climb');
const CLIMB_AT = CLIMB_QUERY === 'ahead' ? 300 : CLIMB_QUERY === 'on' ? 0 : undefined;

function climbRoute(from: number): RouteProfile {
  const points: RoutePoint[] = [];
  const spacing = 100;
  for (let index = 0; index <= 400; index += 1) {
    const along = index * spacing;
    const climbed = Math.min(Math.max(along - from, 0), 800) * 0.06;
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + along / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(60 + climbed),
    });
  }
  return routeProfile(points);
}

/** #2593: `?callout=off`, the climb callout turned off in Settings, the control. */
const HUD_CALLOUT_OFF = new URLSearchParams(window.location.search).get('callout') === 'off';

/**
 * `ride.html?picker=chooser` — #940: the pre-ride chooser itself, with SEVEN
 * routes, and NOT ridden: the page stops once the chooser offers *Ride*, so
 * `pre-ride.browser.spec.ts` §"#940" can choose the last card and measure where
 * *Ride* is. The first route is the ridden fixture's own, so everything the
 * chooser shows above *Ride* is what the ridden page's rider saw.
 *
 * `?picker=list` is its control: the same chooser with the old picker's
 * layout put back by a stylesheet of this page's own ({@link restoreTheList})
 * — the notices, the loadout, the routes one per row, and *Ride* after them
 * rather than straight after the notices. *Ride* must then fall under the
 * tablet's floor.
 */
const PICKER = new URLSearchParams(window.location.search).get('picker');
const AT_THE_PICKER = PICKER === 'chooser' || PICKER === 'list';

/**
 * `ride.html?…&ai=offered` and `?lap=riding&ai=racing` — #2710: the rider's
 * instance offers its model for a lap race's AI bots, through a double of the
 * tactics port (`game/lap-race/model-tactics-port.ts`) that answers at once.
 *
 * - `offered`: no consent yet, so switching AI bots on in the chooser asks
 *   for it; *Agree* records it and *Withdraw consent* takes it back.
 * - `racing`: consented, and the ride is a lap race with AI bots: the
 *   harness switches *Ride a lap race* and *AI bots* on before *Ride*. Every
 *   decision the race asks for is refused, so the bots ride their own
 *   tactics; the race's start is accepted, so the HUD says they race.
 */
const AI_BOTS = new URLSearchParams(window.location.search).get('ai');
const AI_BOTS_RACING = AI_BOTS === 'racing';

function tacticsDouble(consented: boolean): ModelTacticsPort {
  let agreed = consented;
  const status = (): Promise<TacticsStatus> =>
    Promise.resolve({
      kind: 'offered',
      instance: 'https://ride.example',
      modelAddress: 'http://192.168.1.20:11434/v1',
      consented: agreed,
    });
  const setConsent = (to: boolean): Promise<TacticsStatus> => {
    agreed = to;
    return status();
  };
  return {
    tacticsStatus: status,
    recordTacticsConsent: () => setConsent(true),
    withdrawTacticsConsent: () => setConsent(false),
    startTacticsRace: () => Promise.resolve({ kind: 'answer', body: { warming: true } }),
    decideTactics: () => Promise.resolve({ kind: 'refused', code: 'harness' }),
    endTacticsRace: () => Promise.resolve(),
  };
}

const TACTICS = AI_BOTS === 'offered' || AI_BOTS_RACING ? tacticsDouble(AI_BOTS_RACING) : undefined;

/**
 * `ride.html?picker=chooser&notices=all` — #940's review (B2): the chooser with
 * the TALLEST stack of standing notices it can show above *Ride*. A release the
 * trainer did not confirm (#372), the trainer notice a running workout makes
 * (#362, the longest `trainerRoadNotice` sentence) and the realistic world
 * chosen on this device (#475), written through the product's own preference
 * module before the shell renders, as Settings would. The trainer promise
 * (#503) is the one notice it does not carry: a workout's trainer is not
 * offered the road, so the promise and the trainer notice never stand together
 * (`GameView` §`trainerReading`), and the notice is the longer of the two.
 */
const ALL_NOTICES =
  AT_THE_PICKER && new URLSearchParams(window.location.search).get('notices') === 'all';

/**
 * `ride.html?picker=chooser&world=realistic` — #3647: the realistic world
 * chosen on this device and no other notice but #503's promise, so the
 * chooser offers a Delivery round (DL6) beside a saved route, as a rider who
 * chose the realistic world in Settings sees it.
 */
const REALISTIC_ASKED =
  AT_THE_PICKER && new URLSearchParams(window.location.search).get('world') === 'realistic';

/**
 * `ride.html?picker=chooser&notices=release` — #940's second review: a READY
 * trainer whose last release was not confirmed (#372), so the chooser shows
 * the release fault AND #503's promise above *Ride*. It is the state in which
 * the pinned *Ride* hid the whole promise on every landscape phone, and the
 * reason the promise is measured under a release fault as well as alone.
 */
const RELEASE_AND_PROMISE =
  AT_THE_PICKER && new URLSearchParams(window.location.search).get('notices') === 'release';

/**
 * The longest name a route can have — `routes/save.ts`
 * §`MAXIMUM_ROUTE_NAME_LENGTH` characters, read from the constant rather than
 * counted here, so a longer bound is measured the day it ships. #940's second
 * review: the fixture's longest was 70 characters, and a 119-character name
 * wrapped the pinned *Ride* past the padding made for it.
 */
const LONGEST_ROUTE_NAME = (() => {
  const words =
    'The mill, the ridge, the reservoir, the old quarry, the ford, the farm, the beacon, the green, ' +
    'the common and every lane between them, twice over, the long way round';
  const name = words.slice(0, MAXIMUM_ROUTE_NAME_LENGTH);
  if (name.length !== MAXIMUM_ROUTE_NAME_LENGTH || name !== name.trim()) {
    throw new Error('ride harness: the longest route name is not the store’s bound');
  }
  return name;
})();

/**
 * The chooser's other routes. The LAST has the longest name a route can have
 * ({@link LONGEST_ROUTE_NAME}), so the *Ride* it names is the tallest there is.
 */
function chooserRoutes(): readonly {
  id: string;
  name: string;
  profile: RouteProfile;
  attempts: number;
}[] {
  const names = [
    'Reservoir loop',
    'The coast road',
    'Two bridges',
    'Old railway line',
    'The mill, the ridge and every lane between them the long way round',
    LONGEST_ROUTE_NAME,
  ];
  return names.map((name, index) => {
    const points: RoutePoint[] = [];
    const count = 120 + index * 40;
    for (let step = 0; step <= count; step += 1) {
      points.push({
        position: geographicPosition(
          degreesLatitude(51.5 + (step * 100) / 111_320),
          degreesLongitude(-0.12 + index * 0.05),
        ),
        elevation: altitudeMetres(
          40 + (index + 1) * 15 * Math.sin((step / count) * (index + 2) * Math.PI) ** 2,
        ),
      });
    }
    return { id: `chooser-${String(index)}`, name, profile: routeProfile(points), attempts: 0 };
  });
}

/** The old picker's layout, as the control's stylesheet. @see PICKER */
function restoreTheList(): void {
  const style = document.createElement('style');
  style.textContent = [
    '.oyl-main:has(.oyl-chooser) { max-width: var(--oyl-measure) !important; }',
    '.oyl-chooser { display: flex !important; flex-direction: column; }',
    '.oyl-chooser__lead { display: contents !important; }',
    '.oyl-chooser > h2 { order: -3; }',
    '.oyl-chooser__notices { order: -2; }',
    '.oyl-chooser__loadout { order: -1; }',
    '.oyl-chooser__cards { grid-template-columns: minmax(0, 1fr) !important; }',
    '.oyl-chooser__go { order: 1; }',
  ].join('\n');
  document.head.append(style);
}

/**
 * `ride.html?corridor=archive` / `?corridor=none` / `?corridor=late` — #1552, #4408: the ride's route
 * read through the product's corridor port, so its world has map data or has
 * none, and the ride screen credits OpenStreetMap or does not. @see ride-corridor.ts
 */
const CORRIDOR_KIND = corridorRideKind(window.location.search);
// #2593: `&climb=` puts its climb on the corridor's road too.
const CORRIDOR =
  CORRIDOR_KIND === undefined
    ? undefined
    : corridorRide(CORRIDOR_KIND, 'harness', errors, CLIMB_AT);

/**
 * `ride.html?delivery=round` — #1816: the widest ride the picker starts, with
 * a Delivery round on, started the way a developer starts one: the game's
 * developer route (`#/game?delivery=on`, `shell/routes.ts`
 * §`gameDeliveryFromHash`) and the Ride press. The week is day 7 with twelve
 * houses on the round, the largest round there is (`round.ts`
 * §`MOST_HOUSES`), and the assist is wider windows and no obstacles, each
 * written through the product's own preference module before the shell
 * renders, as a ride and Settings would. The route is a synthetic town whose
 * houses stand near the road (`delivery-town-testing.ts`), handed over as the
 * ride's corridor, so the round's houses are picked from it at the press.
 *
 * The page is ready with the round at its start, *12 left*.
 * `ride-delivery.browser.spec.ts` rides it on to *10 delivered, 2 missed*
 * itself, on Playwright's clock.
 */
const DELIVERY = new URLSearchParams(window.location.search).get('delivery') === 'round';

/**
 * `ride.html?group=ride` — #3495: the widest ride the picker starts with an
 * AI group ride on in place of the pacer, which a group switches off (one
 * mode a ride, `GameView.tsx` §`groupSetup`): the ghost, the wind and the
 * largest line there is, seven bots and the rider (`group-ride/choice.ts`
 * §`GROUP_RIDE_MOST_BOTS`), so *In line* reads "of 8". The setup is written
 * where the picker keeps it, with the first-ride walkthrough already seen so
 * *Ride* starts the group itself, and the group's own switch is then pressed
 * on the picker, as a rider would. Learn, the default level, so the cue line
 * is drawn. The page is ready with the group's strip on the HUD.
 */
const GROUP_RIDE = new URLSearchParams(window.location.search).get('group') === 'ride';

/**
 * `ride.html?group=ride&recording=paused` — #3621, the owner's ruling of
 * 2026-12-03: the group ride begun over a recording the rider paused on the
 * Ride screen (`GameTrainerPort.recordingPausedByRider`). Rider and group
 * stand, and the HUD's notices carry *Ride paused* with *Resume ride* under
 * it, which `ride-targets.browser.spec.ts` measures. This double resumes
 * nothing, so the notice stays for the page to be measured.
 */
const RECORDING_PAUSED = new URLSearchParams(window.location.search).get('recording') === 'paused';

/** #2079: `?text=large` or `?text=extra-large`, the HUD's text size. */
const HUD_TEXT_ASKED = new URLSearchParams(window.location.search).get('text');
const HUD_TEXT = HUD_TEXT_SIZES.find((size) => size === HUD_TEXT_ASKED);

/** #2383: `?arrangement=focus`, the focus readout in place of the two tiers. */
const HUD_FOCUS = new URLSearchParams(window.location.search).get('arrangement') === 'focus';

/** #2387: `?totals=strip`, the totals strip along the bottom of the road. */
const HUD_TOTALS = new URLSearchParams(window.location.search).get('totals') === 'strip';

/** #2514: `?deliveryview=everything`, a Delivery round's HUD as it was before the game strip. */
const HUD_DELIVERY_EVERYTHING =
  new URLSearchParams(window.location.search).get('deliveryview') === 'everything';

/**
 * #2386: `?nearby=on`, the riders-near-you panel drawn. Off otherwise: this
 * fixture rides with the pacer, so every ride here would carry the panel, and
 * every spec that counts the panels or the tabs measures the HUD as it was
 * before #2386. `ride-hud-panels.browser.spec.ts` §"#2386" measures it with
 * this on, and the default ride as its control.
 */
const NEARBY_SHOWN = new URLSearchParams(window.location.search).get('nearby') === 'on';

/** #2079: `?hide=readings,route`, the HUD's panels turned off — and #2386's, unless asked for. */
const HUD_HIDDEN = HUD_PANELS.filter(
  (panel) =>
    (new URLSearchParams(window.location.search).get('hide') ?? '').split(',').includes(panel) ||
    (panel === 'nearby' && !NEARBY_SHOWN),
);
const DELIVERY_TOWN = DELIVERY ? deliveryTown('harness') : undefined;

/**
 * `ride.html?picker=chooser&circuits=shipped` — #2331: the chooser with the
 * app's built-in circuits beside the rider's routes, read through the
 * product's own `loadBuiltInCircuits` as `main.tsx` hands them, so the
 * *Built-in circuits* disclosure is drawn (closed: the rider has routes).
 */
const CIRCUITS =
  AT_THE_PICKER && new URLSearchParams(window.location.search).get('circuits') === 'shipped';

/**
 * `ride.html?power=lost` — #2546: a rider whose power meter is paired and has
 * gone quiet, so the HUD's *Power* reads "— W Sensor lost". On a race's start
 * line that makes the HUD's primary panel taller at 736×360, which is the case §"#1407" in
 * `ride-room.browser.spec.ts` must survive. Until #2546 a held rider read
 * that whatever they pedalled; now they read their power.
 */
const POWER_LOST = new URLSearchParams(window.location.search).get('power') === 'lost';

/**
 * `ride.html?picker=chooser&aipacer=offered` — #2712's AI pacer on the
 * chooser, with a stand-in instance that offers a model and records consent
 * in memory (the double `ai-pacer-chooser.a11y.test.tsx` uses). No instance is
 * contacted: `pre-ride.browser.spec.ts` §"#2723" measures the switch, the
 * consent and its button as the owner's ruling on PR #2723 asks.
 */
const AI_PACER_QUERY = new URLSearchParams(window.location.search).get('aipacer');
const AI_PACER = AI_PACER_QUERY === 'offered';
/**
 * `ride.html?aipacer=saying` — #2760's review: the ride rides with the AI
 * pacer on, the consent already given, and the stand-in instance answers
 * every ask with {@link AI_PACER_LINE}, so the line is on the HUD for as long
 * as the ride runs. `ride-notices.browser.spec.ts` §"the AI pacer's line"
 * measures it.
 */
const AI_PACER_SAYING = AI_PACER_QUERY === 'saying';

function aiPacerStandIn(): PacerPort {
  let consented = AI_PACER_SAYING;
  const status = (): PacerStatus => ({
    kind: 'offered',
    instance: 'https://ride.example',
    modelAddress: 'http://192.168.1.10:11434/v1',
    consented,
  });
  return {
    offered: () => true,
    pacerStatus: () => Promise.resolve(status()),
    consentToPacer: () => {
      consented = true;
      return Promise.resolve(status());
    },
    withdrawPacerConsent: () => {
      consented = false;
      return Promise.resolve(status());
    },
    warmPacer: () => Promise.resolve(AI_PACER_SAYING),
    startPacerRide: () => Promise.resolve(AI_PACER_SAYING),
    decidePacer: () =>
      Promise.resolve(
        AI_PACER_SAYING ? { kind: 'answer', say: AI_PACER_LINE } : { kind: 'failed' },
      ),
    endPacerRide: () => Promise.resolve(),
  };
}

const GAME: GamePort = {
  ...(AI_PACER || AI_PACER_SAYING ? { aiPacer: aiPacerStandIn() } : {}),
  // #2077: a threshold of the rider's own, so the zone indicator is drawn.
  ownThresholdPower: () => Promise.resolve(watts(250)),
  // `attempts: 1`, so the picker offers the ghost — see this file's header.
  listRoutes: () =>
    Promise.resolve([
      {
        id: 'harness',
        name: 'Harness hills',
        // #1312: `?lap=riding` and `?lap=ended` ride a loop. @see LAP
        // #1552: `?corridor=` rides the corridor fixture's route.
        profile:
          DELIVERY_TOWN !== undefined
            ? DELIVERY_TOWN.profile
            : CORRIDOR !== undefined
              ? CORRIDOR.profile
              : new URLSearchParams(window.location.search).get('lap') !== null
                ? lapCircuit()
                : CLIMB_AT !== undefined
                  ? climbRoute(CLIMB_AT)
                  : route(SHORT_PLAN ? 40 : 400),
        attempts: 1,
      },
      ...(AT_THE_PICKER ? chooserRoutes() : []),
    ]),
  ...(CIRCUITS ? { listCircuits: () => loadBuiltInCircuits() } : {}),
  ...(CORRIDOR === undefined ? {} : { loadWorldCorridor: CORRIDOR.loadWorldCorridor }),
  // #1816: the Delivery town's corridor, ready at once, so the press fixes it.
  ...(DELIVERY_TOWN === undefined
    ? {}
    : {
        loadWorldCorridor: () =>
          Promise.resolve({ kind: 'ready' as const, corridor: DELIVERY_TOWN.corridor }),
      }),
  loadGhost: () =>
    Promise.resolve(
      buildGhostTrack({
        // #2755: `?dropped=on` — the same attempt at a walking pace, so the
        // rider drops it at once and the race against it is still on.
        elapsedSeconds: [0, DROPPED ? 36_000 : 3_600],
        distanceMetres: [0, 36_000],
      }),
    ),
  readSensors: () => ({
    rider: POWER_LOST
      ? { power: watts(0), live: false, paired: true }
      : { power: watts(342), live: true, paired: true },
    cadence: { value: 92, live: true, paired: true },
    heartRate: { value: 168, live: true, paired: true },
  }),
};

/**
 * `ride.html?trainer=workout` — a ride with something to SAY.
 *
 * A trainer a workout is already driving produces `GameView`'s standing
 * warning, *"The road is not reaching your trainer"*, for the whole ride — and
 * of the four sentences `trainer-port.ts` §`trainerRoadNotice` can produce it
 * is the longest, which is the one a layout has to survive. That is the HUD's fifth grid item, it is the one most likely to land
 * on the rider, and the default fixture never renders it — a trainer that
 * accepts gradients has nothing to warn about. The two are mutually exclusive
 * by construction (`GameView` §`trainerReading`), so they are two fixtures.
 */
const WITH_A_NOTICE =
  ALL_NOTICES ||
  new URLSearchParams(window.location.search).get('trainer') === 'workout' ||
  new URLSearchParams(window.location.search).get('rescue') !== null;

/**
 * `ride.html?rescue=floor` — the workout fixture above with the workout's stall
 * rescue in force (#585, PR #599's review finding B1). A rescue only exists on
 * a running workout, so this implies `?trainer=workout`.
 *
 * ⚠️ **The floor, deliberately**: of the rescue's sentences it is the longest
 * one `workout/rescue-text.ts` can build, because only the floor adds the
 * two-step way back. Until this query the double returned `undefined` from
 * `workoutRescue`, so no browser gate had ever laid out the HUD with an
 * "Eased" notice — and on a phone on its side it pushed Pause and End ride off
 * the stage with all 460 browser cases green.
 */
const RESCUE: WorkoutRescue | undefined =
  new URLSearchParams(window.location.search).get('rescue') === 'floor'
    ? {
        kind: 'floor',
        reason: 'Pedalling has stopped, so the target has been dropped to the trainer’s lowest.',
      }
    : undefined;

/**
 * `ride.html?sounds=on` — a ride with #400's mute and volume in the HUD's
 * actions panel, which makes that panel taller. Written through the product's
 * own preference module before the ride starts, exactly as Settings would.
 */
const WITH_SOUNDS = new URLSearchParams(window.location.search).get('sounds') === 'on';

/**
 * `ride.html?side=filming` and `?side=lost` — a ride with a tripod phone
 * paired (#551). `filming` puts the side camera's line and *Stop side camera*
 * in the actions panel, which makes it taller; `lost` puts the lost link in
 * the notice slot, the HUD's exception, and keeps the stop. The pairing is the
 * scripted one the unit tests use: the real link needs a second device.
 */
const SIDE = new URLSearchParams(window.location.search).get('side');
/**
 * `?side=ended` — #577's review, finding 1: a lost link that ENDED the
 * pairing. Terminal, so it is the actions panel's line and not a notice, and
 * there is nothing left to stop.
 */
const SIDE_PAIRING =
  SIDE === 'filming' || SIDE === 'lost'
    ? scriptedSidePairing({ phone: SIDE })
    : SIDE === 'ended'
      ? scriptedSidePairing({ phone: 'lost', ended: 'link-lost' })
      : undefined;

/**
 * `ride.html?keepalive=failed` — #647: the ride being recorded may stop if
 * the screen goes off, because the platform refused the recording service.
 * `GameView` reads it from the port on every frame, as it reads the rescue, and
 * puts its one sentence in the notice cell. Combines with `?trainer=workout`,
 * whose road notice stands beside it for the first minute of a ride.
 */
const MAY_STOP = new URLSearchParams(window.location.search).get('keepalive') === 'failed';

/**
 * The ride being recorded has a moving time of 9:59:59 — #1111. The HUD reads
 * it from the port on every frame (`trainer-port.ts`
 * §`GameTrainerPort.rideMovingSeconds`). The WIDEST figure a ride under ten
 * hours produces, so every overlay viewport is measured with the moving-time
 * field at its full width: `h:mm:ss` is one shape from the first second
 * (`format.ts` §`DurationHours`), and the digits are tabular, so no figure
 * under ten hours is wider than this one.
 */
const MOVING_SECONDS = 9 * 3600 + 59 * 60 + 59;

/**
 * #2076: the ride so far, at the widest figures a ride under ten hours
 * plausibly reaches — `199.9 km`, `4850 m` and a three-digit average power —
 * the same object every read, as `useSyncExternalStore` requires. #2387: and
 * the work of 425 W for ten hours, `15300 kJ`, the totals strip's widest.
 * #2434: and the calorie estimate at its widest in the ride so far, four
 * digits, `≈ 9999 kcal`, ten hours at 232 W: a fifth digit needs over
 * 8.37 MJ of work at the assumed 20 % (`theme.css` §"THE CALORIE ESTIMATE
 * IN THE RIDE SO FAR" says what one costs). Not the estimate of this
 * object's `15300 kJ`, which is the strip's widest *Energy* and would be
 * `≈ 18284`: each figure here is its own field's widest.
 */
const RIDE_TOTALS: RideTotals = {
  distance: metres(199_900),
  climbed: metres(4850),
  averagePower: watts(425),
  energy: joules(15_300_000),
  calories: { energy: kilocalories(9_999), basis: 'power' },
};

/**
 * `ride.html?calories=none` — #2434: the ride so far with no calorie estimate
 * (and no work, as a ride with no power has) on a recording with heart rate,
 * so *Calories* is a dash with the longest reason it gives for one: *set your
 * details in Settings*.
 */
const NO_CALORIES = new URLSearchParams(window.location.search).get('calories') === 'none';

/**
 * `ride.html?ghost=none` — #2472: the ride with the pacer and the wind and no
 * ghost, which a rider can start by leaving *Race your own* unticked. On a
 * tablet from 50 rem tall the wind gives way to a solo ride's draft only
 * beside BOTH the pacer and the ghost (`theme.css` §"the wind gives way to
 * it"), so this is the ride that pins that scope.
 */
const NO_GHOST = new URLSearchParams(window.location.search).get('ghost') === 'none';

/**
 * `ride.html?draft=off` — #2967: the ride with the rider's own *Draft* in
 * *Your ride* turned off, written where the picker keeps it, so the HUD's
 * Draft field reads *Off* with "Your choice" under it.
 */
const RIDER_DRAFT_OFF = new URLSearchParams(window.location.search).get('draft') === 'off';

/**
 * `ride.html?dropped=on` — #2755: a ride whose pacer and ghost the rider drops
 * behind the chase camera at once, so the markers at the world's edge
 * (`game/off-screen-marker.ts`) are laid over the real HUD. The ghost rides
 * its attempt at a tenth of the speed, the pacer at 1 W/kg, and the shell is
 * handed {@link BLANK_WORLD}: a renderer whose view
 * has a context and draws nothing, because this page measures the HUD and the
 * markers are DOM — `game.html` owns the scene.
 */
const DROPPED = new URLSearchParams(window.location.search).get('dropped') === 'on';

/** {@link DROPPED}'s renderer: a view with a context that draws nothing. */
const BLANK_WORLD: GameRenderer = {
  loadRealisticWorld: () => Promise.reject(new Error('the harness loads no realistic world')),
  create: () => ({
    hasContext: true,
    prepare: () => Promise.resolve(),
    render: () => undefined,
    setQuality: () => undefined,
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: () => undefined,
  }),
};

/**
 * `?corridor=late`'s renderer: the product's own, loaded as `main.tsx` loads
 * it — #4408. The one ride on this page that draws its world, because what it
 * holds is that renderer being handed a corridor in the middle of a ride.
 */
async function productRenderer(): Promise<GameRenderer> {
  const renderer = await import('../src/game/three-renderer');
  await Promise.all([renderer.loadSceneryModels(), renderer.loadGameWordmark()]);
  return renderer.threeGameRenderer;
}

const RIDE_TOTALS_NOW: RideTotals = NO_CALORIES
  ? {
      ...RIDE_TOTALS,
      energy: undefined,
      averagePower: undefined,
      calories: undefined,
      recordedHeartRate: true,
    }
  : RIDE_TOTALS;

/** #2077: some time in each of the seven power zones, the same object every read. */
const ZONE_TIME: TimeInZones = {
  perZone: [600, 1200, 900, 600, 300, 120, 30].map((spent) => seconds(spent)),
  covered: seconds(3750),
};

/**
 * `ride.html?gradient=refused` — a trainer that refuses every gradient, so the
 * HUD carries the *Trainer* fault in its notice cell (#693's re-review: the
 * cell stacks every notice that is never put away, and keep-the-screen-on is
 * measured beside each of them). The refusal is `control-not-permitted`,
 * whose sentence is the longest of `gradient.ts` §`faultText`'s four.
 *
 * ⚠️ The fault is cleared as each new gradient is offered and set again when
 * it is refused, so it can be absent for a frame. A measurement that needs it
 * checks for it in the same evaluation.
 */
const REFUSED = new URLSearchParams(window.location.search).get('gradient') === 'refused';

/**
 * `ride.html?paused=yes` — #710's review: the ride PAUSED, by pressing the
 * HUD's own *Pause*, so that control reads *Resume*. It is the same element
 * with a different word, and a ride-time control the owner's ruling (#669)
 * names, so `ride-targets.browser.spec.ts` measures it in this state too.
 */
const PAUSED = new URLSearchParams(window.location.search).get('paused') === 'yes';
/** #2600: `?controls=hide` — the ride controls hide until touched, as on a rider's device. */
const CONTROLS_HIDE = new URLSearchParams(window.location.search).get('controls') === 'hide';
/** #2600: `?collapsed=route,trainer` — those panels collapsed to their tabs. */
const COLLAPSED_ASKED = (new URLSearchParams(window.location.search).get('collapsed') ?? '').split(
  ',',
);

/**
 * `ride.html?end=asked` — #2349: *End ride* pressed, so the HUD holds the
 * end-of-ride question in place of *Pause* and *End ride*, with something
 * recorded under the ride so all three answers are offered.
 * `ride-targets.browser.spec.ts` measures them as ride-time controls.
 * `?end=discard` presses *Discard ride* as well, for the discard step and the
 * owner's warning, the question's tallest state. `?end=unrecorded` (#2381)
 * opens it over a ride with NOTHING recorded under it, for its one step:
 * *Keep riding* and *End ride*.
 */
const END_QUERY = new URLSearchParams(window.location.search).get('end');
const END_ASKED = END_QUERY === 'asked' || END_QUERY === 'discard' || END_QUERY === 'unrecorded';
/** #2381: something to save under the ride, on the two pages of the question that need one. */
const END_RECORDED = END_QUERY === 'asked' || END_QUERY === 'discard';

/**
 * `ride.html?record=refused` — #2381: the press of *Ride* could not start the
 * recording under the ride (`GameTrainerPort.recordGameRide` answers `false`),
 * so the HUD's notice cell says this ride is not being recorded, and why:
 * `refused` is the ride before still saving. Round 3: `?record=` any other
 * cause `GameTrainerPort.whyNotRecording` names (`not-saved`, `device-full`,
 * `checkpoint-failed`) says that one instead. Every other page's press starts
 * a recording, as a real ride controller's does.
 */
const RECORD_QUERY = new URLSearchParams(window.location.search).get('record');
const RECORD_REFUSED = RECORD_QUERY !== null;
const RECORD_CAUSE: GameNotRecordedReason | undefined =
  RECORD_QUERY === 'refused'
    ? 'still-saving'
    : RECORD_QUERY === 'not-saved' ||
        RECORD_QUERY === 'device-full' ||
        RECORD_QUERY === 'checkpoint-failed'
      ? RECORD_QUERY
      : undefined;

/**
 * `ride.html?room=race` — #785: the ride is in a private race that is waiting
 * on its start line, made by this rider, so the HUD carries the race's notice
 * and *Start the race* — the room's maker's alone since the owner's ruling of
 * 2026-09-30 — a ride-time control (#669's ruling names *Start*), measured by
 * `ride-targets.browser.spec.ts`. The room is the scripted one the unit tests
 * use (`net/testing.ts`): welcomed as a race and sent no frame, so the race
 * waits for as long as the page is open.
 */
const ROOM_QUERY = new URLSearchParams(window.location.search).get('room');
/**
 * `ride.html?room=standings` — #1347: the same race RUNNING, its room having
 * named nine riders and sent its standings and a frame a second (#3853), so the HUD carries
 * the race's standings panel at its widest: seven lines, the longest names a
 * room admits beside realistic ones, a flag and a coaster among them.
 * `ride-room.browser.spec.ts` §"#1347" measures it.
 */
/**
 * `ride.html?room=report` — #789: that running race with the rider following
 * the first rider *Follow* reaches and *Report* pressed, so the actions panel
 * carries *Follow*, *Report* and the three reasons — the room row at its
 * tallest. `?room=following` is the same with *Report* not pressed: the
 * state the reasons open from, and `ride-room.browser.spec.ts` §"#789"'s control.
 */
const REPORT_OPEN = ROOM_QUERY === 'report' || ROOM_QUERY === 'lap-race-report';
const FOLLOWING = ROOM_QUERY === 'following' || ROOM_QUERY === 'lap-race-following' || REPORT_OPEN;
/**
 * `ride.html?room=lap-race` — #1912: that running race a LAP RACE, its
 * welcome saying three laps with items, its frame giving every rider their
 * lap slots and this rider the widest item name (*Tailwind*), so the HUD
 * carries the race's *Place* and *Item* beside the room's readings, row and
 * standings. `ride-room.browser.spec.ts` §"#1912" measures it.
 * `?room=lap-race-following` is the same with *Follow* pressed, and
 * `?room=lap-race-report` with *Report* open too, as `following` and `report`
 * are above: the owner's ruling on PR #2098 asked for both.
 */
const LAP_RACE =
  ROOM_QUERY === 'lap-race' ||
  ROOM_QUERY === 'lap-race-following' ||
  ROOM_QUERY === 'lap-race-report';
const WITH_STANDINGS = ROOM_QUERY === 'standings' || FOLLOWING || LAP_RACE;
/** How fast the running race's riders go, in metres a second, frame after frame (#3853). */
const RACE_FRAME_SPEED = 10;
/**
 * `ride.html?room=race-voice` — #875: `?room=race`'s race waiting on its line,
 * its welcome carrying the room's Discord voice link, so the notice slot holds
 * the race's notice, and *Start the race* and *Join voice on Discord* on one
 * row beside each other (the owner's ruling of 2026-11-04: a button). A race
 * holds the link for as long as it waits, so it is there however long the
 * page takes to measure. `ride-room.browser.spec.ts` §"#1407" measures it,
 * with sounds on, as it does `?room=race`, and §"#875" the button itself.
 */
const RACE_VOICE = ROOM_QUERY === 'race-voice';
const IN_A_RACE = ROOM_QUERY === 'race' || RACE_VOICE || WITH_STANDINGS;
/**
 * `ride.html?room=paused` and `?room=lost` — #785, #1360's re-review (R3): a
 * group ride in a room whose notice slot carries a room sentence, measured by
 * `ride.browser.spec.ts` at every overlay viewport. `paused`: the recording
 * under the ride is paused (`GameTrainerPort.recordingPaused`), so the slot
 * says so. `lost`: the room's socket closes and no ticket comes back, so the
 * slot holds `ROOM_LOST_TEXT`, the longest sentence that slot carries.
 */
const ROOM_NOTICE = ROOM_QUERY === 'paused' || ROOM_QUERY === 'lost' ? ROOM_QUERY : undefined;
/**
 * `ride.html?room=draft` — #4591: a GROUP ride in a room that drafts, its
 * welcome saying the room's draft strength, so the actions panel carries the
 * rider's own *Draft strength* slider; the room sends a frame a second with
 * one rider near, followed, so *Follow* and *Report* stand on the room's row
 * above it — the row at its fullest on a group ride.
 * `ride-room.browser.spec.ts` §"#4591" measures it, with sounds on too.
 */
const DRAFT_RIDE = ROOM_QUERY === 'draft';
/**
 * `ride.html?picker=chooser&room=panel` — #4602, the owner's ruling of
 * 2026-12-20: the picker's room panel with a GROUP ride that drafts entered
 * by its code, so the panel carries the rider's own *Draft strength* slider —
 * the one place a phone rider sets it, since a phone's overlay draws none
 * (§`DRAFT_RIDE`). The page stops there, as every `?picker=chooser` does, and
 * the room is played on: when the spec presses *Ride in the room*, the
 * scripted room welcomes the rider onto a new seat at the room's own 100 %,
 * and every strength it is told up to the ride's first report is published
 * on the document, once (`data-oyl-room-strength-said`, in order,
 * comma-separated; empty for none).
 * `ride-room.browser.spec.ts` §"#4602" measures the slider and reads that.
 */
const PANEL_ROOM = AT_THE_PICKER && ROOM_QUERY === 'panel';
const RACE_ROOM =
  IN_A_RACE || ROOM_NOTICE !== undefined || DRAFT_RIDE || PANEL_ROOM
    ? new ScriptedRoom()
    : undefined;
const RACE_PORTS =
  RACE_ROOM === undefined
    ? {}
    : {
        room: roomPortOver(() => RACE_ROOM.link(), {}),
        // #4602: the panel's room is entered on the panel, so the shell is handed none.
        ...(PANEL_ROOM ? {} : { roomId: 'harness-race' }),
        // The owner's ruling of 2026-09-30: only its maker is offered *Start the race*.
        madeTheRoom: IN_A_RACE,
        riderMass: kilograms(72),
        rooms: {
          create: () => Promise.resolve({ kind: 'unreachable' as const }),
          join: () =>
            Promise.resolve(
              PANEL_ROOM
                ? {
                    kind: 'joined' as const,
                    room: {
                      roomId: 'harness-panel',
                      kind: 'group' as const,
                      ridingPosition: 'hoods' as const,
                      drafting: true,
                      // #4716: what an instance since #4591 answers a join to a
                      // group ride, and what the panel's slider is offered by.
                      draftStrengthPercent: 100,
                      madeIt: false,
                      profile: route(),
                      // The scripted room's own `welcome.routeRef` (`net/testing.ts`).
                      routeSha256: 'a'.repeat(64),
                    },
                  }
                : { kind: 'unreachable' as const },
            ),
          listPublic: () => Promise.resolve({ kind: 'unreachable' as const }),
          joinPublic: () => Promise.resolve({ kind: 'unreachable' as const }),
          start: () => Promise.resolve({ kind: 'started' as const }),
          results: () => Promise.resolve({ kind: 'unreachable' as const }),
          blockRider: () => Promise.resolve({ kind: 'unreachable' as const }),
          noticePage: () => undefined,
        },
      };

/**
 * `?graph=hold` and `?graph=plain`: the running workout as the HUD's strip
 * reads it (#1307). Fixed numbers, so two loads measure the same picture.
 * Paired with `?trainer=workout`, whose route panel it is drawn in.
 *
 * - `hold`: in a heart-rate hold, so the strip's one lane is heart rate
 *   against its range. `hold-silent` is the same hold with a strap gone
 *   quiet, so the strip writes "— bpm" and draws no heart-rate line.
 * - `plain`: the same plan with no hold and a target that STEPS inside the
 *   window, so the lane is power against the confirmed target. `paused` is
 *   that workout paused: the trainer holds its 50 W minimum, and the newest
 *   sample (175 W) is from before the ease. `paused-hold` is the hold
 *   paused (#1313): the trainer at its 50 W minimum, no hold on the snapshot
 *   (the controller hands over none while paused), and a trace whose newest
 *   sample still carries the range and a heart rate, so the strip's lane is
 *   the heart-rate one and must draw nothing.
 * - `replan` (#1244): the plain workout with an accepted re-plan waiting for
 *   its next block — the ramp shortened by two minutes — so the strip draws
 *   what the move replaced as a dotted outline and the HUD's actions show
 *   *Keep the plan*, which no other state of this page does — and, since
 *   #1329, *Switch re-plans off*, as a ride with a move waiting has re-plans on.
 * - `replan-on` (#1329): the plain workout with re-plans on and nothing
 *   waiting, which is most of such a workout: *Switch re-plans off* alone.
 */
const GRAPH_KIND = new URLSearchParams(window.location.search).get('graph');
const GRAPH_HOLD =
  GRAPH_KIND === 'hold' || GRAPH_KIND === 'hold-silent' || GRAPH_KIND === 'paused-hold';
/** `paused` and `paused-hold`: the workout paused — the trainer eased to its 50 W minimum. */
const GRAPH_PAUSED = GRAPH_KIND === 'paused' || GRAPH_KIND === 'paused-hold';
/** `replan`: an accepted re-plan waiting for the next block — #1244. */
const GRAPH_REPLAN = GRAPH_KIND === 'replan';
/** `replan` and `replan-on`: the workout has re-plans on — #1329. */
const GRAPH_REPLANS_ON = GRAPH_REPLAN || GRAPH_KIND === 'replan-on';
const graphPlan = (rampSeconds: number) =>
  expandWorkout({
    name: 'Hold',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.5) },
      { kind: 'steady', seconds: seconds(1200), target: thresholdShare(0.7) },
      {
        kind: 'ramp',
        seconds: seconds(rampSeconds),
        from: thresholdShare(0.7),
        to: thresholdShare(0.4),
      },
    ],
  });
/**
 * The move waiting while {@link GRAPH_REPLAN}'s page rides: what the HUD's
 * region is offered, and since #1324 what its actions show above *Keep the
 * plan* — {@link longestReplanSentence}. The plan drawn is the ramp shortened
 * by two minutes: the sentence is chosen for its length and the plan for its
 * shape, as `rideview-harness.tsx` §`REPLAN_SENTENCE` does.
 */
const REPLAN_WAITING = {
  revision: 1,
  sentence: longestReplanSentence(),
};
const GRAPH: WorkoutGraphInput | undefined =
  GRAPH_HOLD || GRAPH_KIND === 'plain' || GRAPH_PAUSED || GRAPH_REPLANS_ON
    ? {
        ...(GRAPH_PAUSED ? { status: 'paused', live: { power: 0, heartRate: undefined } } : {}),
        elapsedSeconds: 900,
        // As the controller hands it over while a move waits: the REVISED
        // plan, and what it replaced from the next block on.
        timeline: graphPlan(GRAPH_REPLAN ? 480 : 600),
        ...(GRAPH_REPLAN
          ? { replaced: graphPlan(600).segments.filter((segment) => segment.block >= 2) }
          : {}),
        // In a hold the trainer holds what the hold last asked: 167 W.
        holdingWatts: GRAPH_PAUSED ? 50 : GRAPH_HOLD ? 167 : 175,
        hold: GRAPH_HOLD && !GRAPH_PAUSED ? { reason: 'lowered', target: 167 } : undefined,
        thresholdWatts: 250,
        trace: Array.from({ length: 300 }, (_, index) =>
          GRAPH_HOLD
            ? {
                at: 601 + index,
                target: 175 - Math.floor(index / 60) * 2,
                asked: 175 - Math.floor(index / 60) * 2,
                power: 170 + Math.round(8 * Math.sin(index / 9)),
                // `hold-silent`: a strap gone quiet.
                heartRate: GRAPH_KIND === 'hold-silent' ? undefined : 128 + Math.round(index / 25),
                range: { low: 130, high: 140 },
              }
            : {
                at: 601 + index,
                // The write for the 70 % block lands a second after it starts,
                // then an ease to 140 W for a minute and back: three steps.
                target: index >= 120 && index < 180 ? 140 : 175,
                power:
                  (index >= 126 && index < 186 ? 142 : 173) + Math.round(8 * Math.sin(index / 9)),
                heartRate: undefined,
                range: undefined,
              },
        ),
      }
    : undefined;

/**
 * `&tick` with a `?graph=` — #3662: the strip's workout moves on a second
 * every second, with a sample added, as the game's capture hands it over:
 * a NEW object once a second and the same object between, so a frame that
 * renders the HUD hands the strip the same workout. What
 * `ride-workout.browser.spec.ts` §"what the HUD strip costs a frame" rides.
 *
 * #4904: that case rides with the strip and without it by turns, on this one
 * page, so `window.oylDrawWorkout(false)` takes the workout away — the HUD is
 * handed none, as on a page with no `?graph=`, and draws the route plan — and
 * `true` gives it back where it was. It does not tick while it is away.
 */
const GRAPH_TICKS = new URLSearchParams(window.location.search).has('tick');
let graphNow: WorkoutGraphInput | undefined = GRAPH;
let graphDrawn = true;
if (GRAPH_TICKS && GRAPH !== undefined) {
  (window as unknown as Partial<FrameHarness>).oylDrawWorkout = (drawn) => {
    graphDrawn = drawn;
  };
  window.setInterval(() => {
    if (!graphDrawn) return;
    const was = graphNow ?? GRAPH;
    const at = was.elapsedSeconds + 1;
    const trace = was.trace ?? [];
    const last = trace.at(-1);
    graphNow = {
      ...was,
      elapsedSeconds: at,
      trace:
        last === undefined
          ? trace
          : withTraceSample(trace, {
              ...last,
              at,
              power: 173 + Math.round(8 * Math.sin(at / 9)),
            }),
    };
  }, 1000);
}

/** What the frame case in `ride-workout.browser.spec.ts` reads off the window. */
export interface FrameHarness {
  /** Every long task since the page loaded: when it began and how long it ran, in milliseconds. */
  readonly oylLongTasks: readonly { readonly at: number; readonly ms: number }[];
  /** With `&tick` only. @see GRAPH_TICKS */
  oylDrawWorkout: (drawn: boolean) => void;
}

/**
 * #3662: every long task (over 50 ms) the page has run since it loaded, on
 * `window.oylLongTasks` — what the frame case in `ride-workout.browser.spec.ts`
 * counts. No browser spec measured this before. Since #4904 each says when it
 * began, on `performance.now()`'s clock, so a task is counted in the turn it
 * ran in and not in the one the browser reported it in.
 */
const LONG_TASKS: { at: number; ms: number }[] = [];
(window as unknown as { oylLongTasks?: FrameHarness['oylLongTasks'] }).oylLongTasks = LONG_TASKS;
if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      LONG_TASKS.push({ at: entry.startTime, ms: entry.duration });
    }
  }).observe({ type: 'longtask', buffered: true });
}

/**
 * `ride.html?lap=riding` and `?lap=ended` — #1312: the ride is on a LOOP.
 *
 * - `riding`: the recording has a lap open, so the elevation strip's sentence
 *   carries the lap's time beside the lap's number (`fields.ts`
 *   §`profileReading`) — `59:59`, the widest a lap short of an hour reads.
 *   No lap ends: the port answers no laps, as it does with nothing recorded.
 * - `ended`: the same, and the rider has just completed a lap, so the notice
 *   cell carries the finished lap. The loop is FOUR metres round, so the
 *   harness's rider is over its line within two seconds of the start and
 *   again every second after: the notice is up for ten seconds of ride after
 *   each crossing, so once the first lap is done it is always on the stage.
 *   ⚠️ That short on purpose. A forty-metre loop took eight seconds to its
 *   first line at every viewport, which is over a minute of a gate whose
 *   `chromium` run has 88 s to spare (docs/agents/ci.md §4c).
 *
 * The laps are the port's — the recording's, in the product — and the third
 * is the WIDEST notice a ride short of an hour-long lap produces: every
 * figure, a three-digit difference from the lap before, and the longest of
 * the four ways the comparison with the best lap ends — the one a recording
 * of two courses gives (`lap-text.ts` §"of this course").
 */
const LAP = new URLSearchParams(window.location.search).get('lap');
const LAP_ENDED = LAP === 'ended';

/** A level loop, two metres out and back, so its two ends meet. */
function lapCircuit(): RouteProfile {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 8; index += 1) {
    const out = index <= 4 ? index : 8 - index;
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (out * 0.5) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(60),
    });
  }
  return routeProfile(points, { loop: true });
}

/** One whole 35.99 km lap, in `moving` seconds. @see LAP_ENDED */
function harnessLap(moving: number): LapFigures {
  return {
    startedAt: unixSeconds(1_800_000_000),
    elapsedTime: seconds(moving),
    movingTime: seconds(moving),
    distance: metres(35_990),
    averagePower: watts(342),
    averageHeartRate: beatsPerMinute(168),
  };
}

/**
 * Lap 3 is the one just ended: 59:59, 124 s slower than lap 2, which is the
 * best lap of this course — and lap 1 was another course, so the notice ends
 * the longest way it can: `Best on this course: lap 2, 57:55.`
 */
const HARNESS_LAPS: readonly LapFigures[] = [
  { ...harnessLap(3_800), distance: metres(12_000) },
  harnessLap(3_475),
  harnessLap(3_599),
];

/** A trainer that accepts every gradient, so the trainer line is on the screen. */
const TRAINER: GameTrainerPort = {
  // #1312. @see LAP_ENDED
  courseLine: (event) => (LAP_ENDED && event.kind === 'lap' ? HARNESS_LAPS : undefined),
  rideLapSeconds: () => (LAP === 'ended' || LAP === 'riding' ? 59 * 60 + 59 : undefined),
  // #2263: the lap in progress's average power, as wide as the laps' own.
  rideLapAveragePower: () => (LAP === 'ended' || LAP === 'riding' ? watts(342) : undefined),
  runningWorkout: () => (graphDrawn ? graphNow : undefined),
  // #1244: a re-plan waiting, which is what puts *Keep the plan* on the HUD.
  workoutPlanChange: () => (GRAPH_REPLAN ? { waiting: REPLAN_WAITING, quiet: false } : undefined),
  keepThePlan: () => undefined,
  // #1329: re-plans on, which is what puts *Switch re-plans off* on the HUD.
  workoutReplansOn: () => GRAPH_REPLANS_ON,
  switchReplansOff: () => undefined,
  // #503: the Ride press's request for control — this double changes nothing.
  askForControlOnRide: () => Promise.resolve(),
  workoutRescue: () => RESCUE,
  recordingMayStop: () => MAY_STOP,
  // #1360's re-review (R3). @see ROOM_NOTICE
  recordingPaused: () => ROOM_NOTICE === 'paused' || RECORDING_PAUSED,
  // #3621. @see RECORDING_PAUSED
  recordingPausedByRider: () => RECORDING_PAUSED,
  gameRideEnded: () => undefined,
  // #1221, #2381: the tallest chooser has nothing recording under it, so the
  // line under *Ride* saying the press records is laid out and measured with
  // the rest. This double records nothing.
  rideMovingSeconds: () => (ALL_NOTICES ? undefined : MOVING_SECONDS),
  // #2072: the elapsed time at the same widest figure, so the clock row is
  // laid out and measured with its widest time in it.
  rideElapsedSeconds: () => (ALL_NOTICES ? undefined : MOVING_SECONDS),
  // #2076: the ride so far at its widest plausible figures, so where the
  // three are drawn they are laid out and measured at their widest.
  rideTotals: () => (ALL_NOTICES ? undefined : RIDE_TOTALS_NOW),
  // #2077: time in every one of the seven zones, so the bar is drawn whole.
  ridePowerZoneTime: () => (ALL_NOTICES ? undefined : ZONE_TIME),
  // #2381: the press records, unless the page asks for the refusal.
  recordGameRide: () => Promise.resolve(!RECORD_REFUSED),
  whyNotRecording: () => RECORD_CAUSE,
  // #2349: something to save under the ride, only on the pages that ask.
  rideRecording: () => (END_RECORDED ? { savable: true } : undefined),
  watchRide: () => () => undefined,
  readTrainer: () =>
    WITH_A_NOTICE
      ? {
          kind: 'workout',
          control: undefined,
          ...(ALL_NOTICES ? { releaseFault: RELEASE_INCOMPLETE } : {}),
        }
      : {
          kind: 'ready',
          ...(RELEASE_AND_PROMISE ? { releaseFault: RELEASE_INCOMPLETE } : {}),
          control: {
            setSimulationParameters: async () =>
              REFUSED ? Promise.reject(new Error('control-not-permitted')) : Promise.resolve(),
            letGo: async () => Promise.resolve({ kind: 'stopped' as const }),
          },
        },
};

async function until<T>(what: string, look: () => T | undefined | null): Promise<T> {
  const deadline = performance.now() + PATIENCE_MS;
  for (;;) {
    const found = look();
    if (found !== undefined && found !== null) {
      return found;
    }
    if (performance.now() > deadline) {
      throw new Error(`ride harness: gave up waiting for ${what}`);
    }
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  }
}

function labelled<T extends HTMLElement>(selector: string, text: string): T | undefined {
  return [...document.querySelectorAll<T>(selector)].find((each) =>
    // A control's own label, wrapped round it or pointing at it with `for` —
    // the picker's number boxes are labelled the second way since #994.
    (
      (each instanceof HTMLInputElement ? each.labels?.[0]?.textContent : undefined) ??
      each.closest('label')?.textContent ??
      each.textContent ??
      ''
    ).includes(text),
  );
}

/** Type into a React-controlled input the way a keyboard does. */
function type(input: HTMLInputElement, value: string): void {
  // React tracks a controlled input's value through its own setter, so
  // assigning `input.value` is invisible to it; the prototype's setter is not.
  // `testing/mount.tsx` §`typeInto` is the same move, in jsdom.
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  if (descriptor?.set === undefined) {
    throw new Error('ride harness: this browser has no HTMLInputElement value setter');
  }
  descriptor.set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function boxOf(element: Element): Box {
  const rect = element.getBoundingClientRect();
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

function item(name: string, element: Element): StageItem {
  const box = boxOf(element);
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return { name, box, onTop: hit !== null && (hit === element || element.contains(hit)) };
}

function textOf(element: Element | null): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function fontPixels(selector: string): number {
  const element = document.querySelector(selector);
  return element === null ? 0 : Number.parseFloat(window.getComputedStyle(element).fontSize);
}

/** #2425: whether the tier holding `field` draws a solo ride's draft. */
function soloDraftDrawn(field: Element): boolean {
  const draft = field.parentElement?.querySelector(':scope > .oyl-hud__field--solo-draft');
  if (draft == null) return false;
  const box = draft.getBoundingClientRect();
  return box.width * box.height > 1;
}

function measure(): StageMeasurement {
  const stage = document.querySelector(`.${STAGE_CLASS}`);
  const world = document.querySelector('.oyl-game__world');
  const items: StageItem[] = [];
  const givenWay: string[] = [];
  for (const field of document.querySelectorAll('.oyl-hud__field')) {
    // #2387: a totals strip's reading is named apart from the tier's reading
    // of the same name (*To go*, *Climbed*), and gives way with its strip.
    const strip = field.closest('.oyl-hud__totals') !== null;
    const name = `${strip ? 'totals' : 'reading'}: ${textOf(field.querySelector('dt'))}`;
    const box = field.getBoundingClientRect();
    const givesWay =
      strip ||
      ['oyl-hud__field--total', 'oyl-hud__field--effort'].some((name) =>
        field.classList.contains(name),
      ) ||
      // #2425: a solo ride's draft, away from a tablet (`theme.css` §"A SOLO
      // RIDE'S DRAFT, ON A TABLET ONLY"), and the wind where that draft is
      // DRAWN, which it gives way to on a tablet beside the pacer and the
      // ghost (the same section).
      field.classList.contains('oyl-hud__field--solo-draft') ||
      // #2864: the AI pacer's power, away from a tablet (`theme.css` §"THE AI
      // PACER'S POWER, ON A TABLET ONLY").
      field.classList.contains('oyl-hud__field--pacer-power') ||
      (field.classList.contains('oyl-hud__field--wind') && soloDraftDrawn(field));
    if (givesWay && box.width * box.height <= 1) {
      givenWay.push(name);
      continue;
    }
    items.push(item(name, field));
  }
  for (const [name, selector] of [
    ['the elevation strip', '.oyl-hud__profile-svg'],
    // #2075: the road ahead, beside it (2 km of it since #2291).
    ['the road ahead', '.oyl-hud__ahead-svg'],
    ['the plan view', '.oyl-hud__plan-svg'],
    ['the trainer line', '.oyl-hud__trainer'],
    ['the side camera line', '.oyl-hud__side-camera'],
    ['the side camera stop', '.oyl-hud__side-camera-stop'],
    // #1324: a waiting re-plan's sentence, above *Keep the plan*.
    ['the plan change', '.oyl-hud__plan-change'],
    // #1552: the OpenStreetMap credit, on a ride with map data in its world.
    ['the map credit', '.oyl-hud__attribution'],
    // #2078: the last ten minutes, where it is drawn (`givenWay` where not).
    ['the recent graph', '.oyl-hud__recent'],
    // #2593: the climb callout, in the notice cell, on a ride with a climb near.
    ['the climb callout', '.oyl-hud__climb-callout'],
  ] as const) {
    const element = document.querySelector(selector);
    if (element === null) continue;
    const box = element.getBoundingClientRect();
    if (selector === '.oyl-hud__recent' && box.width * box.height <= 1) {
      givenWay.push(name);
      continue;
    }
    items.push(item(name, element));
  }
  // #1482: and the touch lock, which is the design system's toggle rather
  // than an `.oyl-hud__control`, so the stage holds it as it holds Pause.
  for (const control of document.querySelectorAll('.oyl-hud__control, .oyl-hud__lock')) {
    // #2080: the swap between a race's standings and a loop's lap splits is
    // drawn only where its panel is — on a tablet — and not displayed at all
    // on a phone, where the panel is clipped to nothing (`theme.css` §"A
    // LOOP'S LAP SPLITS"). There it has given way, and is said so.
    const box = control.getBoundingClientRect();
    if (control.classList.contains('oyl-hud__swap') && box.width * box.height === 0) {
      givenWay.push(`control: ${textOf(control)}`);
      continue;
    }
    // #3631: a group ride's pull length is not displayed on a phone, where a
    // third row under *Pull off left* does not fit (`theme.css` §"#3631").
    // There its two buttons have given way, and are said so.
    if (control.classList.contains('oyl-hud__pull-step') && box.width * box.height === 0) {
      givenWay.push(`control: ${textOf(control)}`);
      continue;
    }
    items.push(item(`control: ${textOf(control)}`, control));
  }
  // #3495: a group ride's *Sit in*, the design system's toggle beside *Pull
  // off left* (`GroupRideControls.tsx`), held as the touch lock is.
  for (const control of document.querySelectorAll('.oyl-hud__pull-off ~ button')) {
    items.push(item(`control: ${textOf(control)}`, control));
  }
  // #2349: the end-of-ride question's answers, while it stands where Pause did.
  for (const control of document.querySelectorAll('[data-oyl-end-ride] button')) {
    items.push(item(`end ride: ${textOf(control)}`, control));
  }
  // #789: a room ride's own row — *Follow*, *Report* and, open, its reasons.
  for (const control of document.querySelectorAll('.oyl-hud__room-row button')) {
    items.push(item(`room: ${textOf(control)}`, control));
  }
  // #1816: a Delivery round's throws, a row of their own under Pause.
  for (const control of document.querySelectorAll('.oyl-hud__throws button')) {
    items.push(item(`throw: ${textOf(control)}`, control));
  }
  // #4591: a group ride's own draft strength, its slider and the figure beside it.
  for (const control of document.querySelectorAll('.oyl-hud__draft-strength input')) {
    items.push(item(`draft strength: ${textOf(control.closest('label') ?? control)}`, control));
  }
  for (const figure of document.querySelectorAll('.oyl-hud__draft-strength-value')) {
    items.push(item(`draft strength: figure ${textOf(figure)}`, figure));
  }
  // #400: the mute and the volume, when the rider turned sounds on.
  for (const control of document.querySelectorAll('.oyl-sound button, .oyl-sound input')) {
    items.push(item(`sound: ${textOf(control.closest('label') ?? control)}`, control));
  }
  const labels = (selector: string): string[] =>
    [...document.querySelectorAll(`${selector} dt`)].map(textOf);
  const panel = document.querySelector('.oyl-hud__panel');
  const movingRow = [...document.querySelectorAll('.oyl-hud__field')].find(
    (each) => each.querySelector('dt')?.textContent === 'Moving',
  );
  const movingText = movingRow?.querySelector('dd')?.firstChild;
  const movingRange = document.createRange();
  if (movingText !== null && movingText !== undefined) movingRange.selectNodeContents(movingText);
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    stage: stage === null ? undefined : boxOf(stage),
    world: world === null ? undefined : boxOf(world),
    // The grid items a rider SEES. Since #397 the HUD also holds its one live
    // region, visually hidden by clip — a 1 px box that is not a panel and
    // must not be counted as one.
    // #576: on a short landscape phone with sounds on, the side camera's row
    // is lifted out of the actions panel by anchor positioning and drawn as a
    // panel of its own (`theme.css` §"SOUNDS ON AND A SIDE CAMERA PAIRED").
    // It is still the actions panel's child in the document, so it is counted
    // as a panel only when it has been lifted out — otherwise every
    // measurement would find it "over" the panel it is inside.
    panels: [
      // #2387: the totals strip, where it is drawn; where a layout has no room
      // for it, it is not displayed, and `givenWay` says so.
      // #2600: the layer a panel's keyboard control stands on spans the stage
      // and catches nothing; it is `ride-chrome.browser.spec.ts`'s to measure.
      ...[
        ...document.querySelectorAll('.oyl-hud > :not([data-oyl-announcer], .oyl-hud__tabs)'),
      ].filter((each) => {
        if (!each.classList.contains('oyl-hud__totals')) return true;
        if (window.getComputedStyle(each).display !== 'none') return true;
        givenWay.push('the totals strip');
        return false;
      }),
      // #1398: so is the sound row, in a room ride on a phone on its side
      // (`theme.css` §"A ROOM RIDE WITH SOUNDS ON, ON A PHONE").
      ...[
        ...document.querySelectorAll('.oyl-hud__side-camera-row, .oyl-hud__actions > .oyl-sound'),
      ].filter((each) => window.getComputedStyle(each).position === 'absolute'),
    ].map((each) => item(each.className, each)),
    items,
    givenWay,
    primary: labels('.oyl-hud__fields--primary'),
    secondary: labels('.oyl-hud__fields--secondary'),
    // #2383: the focus readout's two rows are the two tiers' sizes there.
    primaryValuePixels: fontPixels(
      '.oyl-hud__fields--primary .oyl-hud__value, .oyl-hud__focus-main .oyl-hud__value',
    ),
    secondaryValuePixels: fontPixels(
      '.oyl-hud__focus-more .oyl-hud__value, .oyl-hud__fields--secondary .oyl-hud__value',
    ),
    focus: labels('.oyl-hud__focus'),
    focusValues: [...document.querySelectorAll('.oyl-hud__focus dd')].map(textOf),
    totals: labels('.oyl-hud__totals'),
    totalsValues: [...document.querySelectorAll('.oyl-hud__totals dd')].map(textOf),
    chrome: {
      header: document.querySelector('header.oyl-header') !== null,
      navigation: document.querySelector('nav[aria-label="Primary"]') !== null,
      summary: document.querySelector('main > .oyl-view-head > p.oyl-muted') !== null,
      footer: document.querySelector('footer.oyl-footer') !== null,
      skipLink: document.querySelector('.oyl-skip-link') !== null,
    },
    scrollY: window.scrollY,
    stageScrollTop: stage?.scrollTop ?? 0,
    pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
    panelBackground: panel === null ? '' : window.getComputedStyle(panel).backgroundColor,
    moving: {
      text: movingRow?.querySelector('dd')?.textContent ?? '',
      width:
        movingText === null || movingText === undefined
          ? 0
          : movingRange.getBoundingClientRect().width,
      field: movingRow?.getBoundingClientRect().width ?? 0,
      secondaryOverflow: secondaryOverflowOf(),
      lines:
        movingText === null || movingText === undefined ? 0 : movingRange.getClientRects().length,
    },
    voice: voiceOf(),
  };
}

/** A `@supports` block about anchor positioning, and where it sits. */
interface AnchorBlock {
  readonly parent: CSSStyleSheet | CSSGroupingRule;
  readonly index: number;
  readonly rule: CSSSupportsRule;
  /** `@supports not (…)` — the fallback — rather than `@supports (…)`. */
  readonly negated: boolean;
}

function anchorBlocks(): AnchorBlock[] {
  const found: AnchorBlock[] = [];
  const walk = (parent: CSSStyleSheet | CSSGroupingRule): void => {
    [...parent.cssRules].forEach((rule, index) => {
      if (rule instanceof CSSSupportsRule && rule.conditionText.includes('anchor-name')) {
        found.push({
          parent,
          index,
          rule,
          negated: rule.conditionText.trim().startsWith('not'),
        });
      } else if (rule instanceof CSSGroupingRule) {
        walk(rule);
      }
    });
  };
  for (const sheet of document.styleSheets) {
    walk(sheet);
  }
  return found;
}

/** Everything the stage lays out by anchor positioning, as the engine computed it. */
function anchoredOnStage(): number {
  return [...document.querySelectorAll('.oyl-hud, .oyl-hud *')].filter((each) => {
    const style = window.getComputedStyle(each);
    return (
      style.getPropertyValue('anchor-name') !== 'none' ||
      style.getPropertyValue('position-anchor').startsWith('--')
    );
  }).length;
}

/**
 * Where every anchor block is and what it says, and how many rules each
 * stylesheet or group holding one has — for "was it put back exactly". Not
 * the whole stylesheet's text: `theme.css` serialised is most of a call's
 * cost, and this is called twice a case at every overlay viewport. A rule put
 * back at the wrong index, or not at all, moves an index or a count here.
 */
function anchorLayout(blocks: readonly AnchorBlock[]): string {
  const parents = [...new Set(blocks.map((block) => block.parent))];
  return JSON.stringify([
    blocks.map((block) => [block.index, block.rule.cssText]),
    parents.map((parent) => parent.cssRules.length),
  ]);
}

/**
 * #1120 — measure the stage as an engine with NO anchor positioning lays it
 * out (Android System WebView older than Chrome 125), on the page as it is, and
 * put the stylesheet back before returning.
 *
 * ⚠️ **Why the rules and not a second build.** This Chromium supports anchor
 * positioning, so `@supports (anchor-name: …)` is true here and `@supports not`
 * false — the opposite of the engine #1120 is about. Taking the first out and
 * putting the second in force through the CSSOM is exactly what such an engine
 * applies: nothing else in `theme.css` asks about anchors (`anchorBlocks` finds
 * every block that does, at any depth). It is all one synchronous call — take
 * out, measure, put back — so no frame is drawn in between and a page shared
 * between cases (`shared-load.ts`) is left as it was; `restored` says so.
 *
 * ⚠️ **It cannot pass over a page where nothing was taken out**: the spec
 * requires `removed` to be every anchor block `theme.css` has, `anchoredAfter`
 * to be zero, and — where the layout uses anchors at all — `anchoredBefore` to
 * be more than zero.
 */
function withoutAnchors(fallback: AnchorFallback): WithoutAnchors {
  const anchoredBefore = anchoredOnStage();
  const blocks = anchorBlocks();
  const before = anchorLayout(blocks);
  // Last first, so an index taken out does not move the next one's.
  const reversed = [...blocks].reverse();
  let removed = 0;
  let forced = 0;
  let dropped = 0;
  for (const block of reversed) {
    block.parent.deleteRule(block.index);
    if (!block.negated) {
      removed += 1;
    } else if (fallback === 'shipped') {
      const inner = [...block.rule.cssRules].map((rule) => rule.cssText).join('\n');
      block.parent.insertRule(`@media all {\n${inner}\n}`, block.index);
      forced += 1;
    } else {
      dropped += 1;
    }
  }
  let measurement: StageMeasurement;
  let anchoredAfter: number;
  try {
    anchoredAfter = anchoredOnStage();
    measurement = measure();
  } finally {
    for (const block of blocks) {
      if (block.negated && fallback === 'shipped') {
        block.parent.deleteRule(block.index);
      }
      block.parent.insertRule(block.rule.cssText, block.index);
    }
  }
  return {
    measurement,
    removed,
    forced,
    dropped,
    anchoredBefore,
    anchoredAfter,
    restored: anchorLayout(anchorBlocks()) === before,
  };
}

function unstage(): void {
  const stage = document.querySelector(`.${STAGE_CLASS}`);
  if (stage === null) {
    throw new Error('ride harness: there is no stage to take the class off');
  }
  stage.classList.remove(STAGE_CLASS);
}

function setSafeArea(pixels: number): void {
  for (const edge of ['top', 'right', 'bottom', 'left']) {
    document.documentElement.style.setProperty(`--safe-area-inset-${edge}`, `${String(pixels)}px`);
  }
}

/**
 * #439's control — put back the rule the shell had before: one whole viewport
 * tall, on top of a `body` padded by the insets. With edge-to-edge insets the
 * document must scroll again by their sum; without that, "the ride does not
 * scroll" is equally true of a page that rendered no shell at all.
 */
function restoreFullHeightShell(): void {
  const style = document.createElement('style');
  style.textContent = '.oyl-shell { min-height: 100vh; }';
  document.head.append(style);
}

/**
 * #437's control — put back the rule before it: a notice, open or not, hides
 * the route panel on a phone. With the notice put away the strip and the plan
 * view must be gone again; without that, "the plan view is on screen after the
 * notice is put away" is equally true of a harness whose notice never rendered.
 */
function restoreNoticeTakesTheRoute(): void {
  const style = document.createElement('style');
  style.textContent =
    '.oyl-game--riding .oyl-hud:has(> .oyl-hud__notices) .oyl-hud__route { display: none; }';
  document.head.append(style);
}

async function run(): Promise<void> {
  const host = document.querySelector('#shell');
  if (host === null) {
    throw new Error('ride harness: #shell is missing from ride.html');
  }
  // The real route, so the shell renders the real view — and, for a Delivery
  // round, the developer route that asks for one (#1816).
  window.location.hash = DELIVERY ? '#/game?delivery=on' : '#/game';
  if (DELIVERY) {
    writeDeliveryProgress(localStorage, { day: 7, houses: 12, score: 0 });
    writeDeliveryAssist(localStorage, { widerWindows: true, obstacles: 'none', noFail: false });
  }
  // #400: a fresh origin every run, so absent means off.
  localStorage.removeItem(CUES_STORAGE_KEY);
  // #3495: a shared page's origin keeps the group's setup between queries,
  // and the group writes it as it rides, so absent means off here too.
  localStorage.removeItem(GROUP_RIDE_STORAGE_KEY);
  localStorage.removeItem(PACER_STORAGE_KEY);
  // #2967: and the rider's own Draft, on unless `?draft=off` asks.
  localStorage.removeItem(RIDER_DRAFT_STORAGE_KEY);
  if (RIDER_DRAFT_OFF) {
    writeRiderDraftChoice(localStorage, false);
  }
  if (GROUP_RIDE) {
    writeGroupRideKept(localStorage, {
      ...DEFAULT_GROUP_RIDE,
      bots: GROUP_RIDE_MOST_BOTS,
      walkthroughSeen: true,
    });
  }
  if (WITH_SOUNDS) {
    writeCuePreference(localStorage, { ...DEFAULT_CUES, enabled: true });
  }
  // #2079: the HUD's panels and text size, as `?text=` and `?hide=` ask —
  // written where Settings writes them, read as the ride starts.
  localStorage.removeItem(HUD_LAYOUT_STORAGE_KEY);
  if (
    HUD_TEXT !== undefined ||
    HUD_HIDDEN.length > 0 ||
    HUD_FOCUS ||
    HUD_TOTALS ||
    HUD_DELIVERY_EVERYTHING ||
    HUD_CALLOUT_OFF
  ) {
    writeHudLayout(localStorage, {
      textSize: HUD_TEXT ?? 'normal',
      hidden: HUD_HIDDEN,
      arrangement: HUD_FOCUS ? 'focus' : 'full',
      totalsStrip: HUD_TOTALS,
      delivery: HUD_DELIVERY_EVERYTHING ? 'everything' : 'game',
      climbCallout: !HUD_CALLOUT_OFF,
    });
  }
  // #2600: the ride controls DRAWN, as every layout here measures them, unless
  // `?controls=hide` asks for the auto-hide (`ride-chrome.browser.spec.ts`);
  // and the panels `?collapsed=` names tucked away to their tabs. Hidden, the
  // controls are the same layout faded and clipped, which that spec measures.
  writeRideChrome(localStorage, {
    autoHide: CONTROLS_HIDE,
    collapsed: COLLAPSIBLE_PANELS.filter((panel) => COLLAPSED_ASKED.includes(panel)),
  });
  // #940's review: the realistic world's notice, only when the tallest stack was asked for.
  // #3523: and the standard world STORED otherwise, as the Settings switch
  // stores it, because nothing stored is the realistic world since then.
  // #3647: and `?world=realistic` chooses it alone.
  writeRealisticWorldChoice(localStorage, ALL_NOTICES || REALISTIC_ASKED);

  // #674: the view groups first, so every view renders on the render that asks.
  await viewGroupsLoaded();
  flushSync(() => {
    createRoot(host).render(
      <StrictMode>
        <AppShell
          capabilities={NO_BLUETOOTH}
          game={GAME}
          gameTrainer={TRAINER}
          {...(DROPPED ? { gameRenderer: () => Promise.resolve(BLANK_WORLD) } : {})}
          {...(CORRIDOR_KIND === 'late' ? { gameRenderer: productRenderer } : {})}
          {...(SIDE_PAIRING === undefined ? {} : { sidePairing: SIDE_PAIRING })}
          {...(TACTICS === undefined ? {} : { tactics: TACTICS })}
          {...RACE_PORTS}
        />
      </StrictMode>,
    );
  });

  // The picker, once `listRoutes` has resolved. Everything below is what a
  // rider does with it — see "The fixture is the WIDEST ride" above.
  const ride = await until('the picker to offer a ride', () =>
    labelled<HTMLButtonElement>('button', 'Ride '),
  );
  if (AT_THE_PICKER) {
    // #940: the chooser is what is measured, so the page stops here.
    if (PICKER === 'list') {
      restoreTheList();
    }
    if (PANEL_ROOM && RACE_ROOM !== undefined) {
      // #4602: a group ride that drafts, joined by its code as a rider joins one.
      const code = await until('the room code box', () =>
        labelled<HTMLInputElement>('input', 'Room code'),
      );
      type(code, 'HARNESS');
      (
        await until('Join the room', () => labelled<HTMLButtonElement>('button', 'Join the room'))
      ).click();
      await until('the room panel’s draft strength slider', () =>
        document.querySelector('.oyl-rooms__strength input[type="range"]'),
      );
      // The room, played on once the spec rides in it: a new seat at the
      // room's own strength, and what the room is then told, published.
      const room = RACE_ROOM;
      const asked = setInterval(() => {
        if (room.sockets.length === 0) return;
        clearInterval(asked);
        room.accept();
        room.welcome(0, 'ride', 'on', undefined, undefined, 100);
        // Published once, at the ride's first report, and the watch stops
        // there: the panel's strength is said before that report, so the
        // list is whole. A strength moved later on the ride is not shown.
        const said = setInterval(() => {
          const reported = room.socket.sent.some((message) => message.type === 'report');
          if (!reported) return;
          clearInterval(said);
          document.documentElement.dataset.oylRoomStrengthSaid = room.socket.sent
            .flatMap((message) => (message.type === 'draft-strength' ? [message.percent] : []))
            .join(',');
        }, 50);
      }, 50);
    }
    // The store's bound, for the spec, which does not import the client.
    document.documentElement.dataset.oylMaximumRouteName = String(MAXIMUM_ROUTE_NAME_LENGTH);
    await document.fonts.ready;
    window.__oylRide = {
      ready: true,
      errors,
      measure,
      unstage,
      setSafeArea,
      restoreFullHeightShell,
      restoreNoticeTakesTheRoute,
      withoutAnchors,
    };
    return;
  }
  // #2472: `?ghost=none` rides with the pacer and the wind but no ghost, the
  // solo ride whose wind does NOT give way to its draft on a tablet.
  // #3495: a group ride in the pacer's place, its switch pressed on the picker.
  const ticked = GROUP_RIDE
    ? ['Race your', 'Ride in a wind']
    : NO_GHOST
      ? ['pacer', 'Ride in a wind']
      : ['pacer', 'Race your', 'Ride in a wind'];
  if (GROUP_RIDE) {
    const group = await until('the group ride switch', () =>
      labelled<HTMLInputElement>('input[role="switch"]', 'Ride with a group'),
    );
    if (group.disabled) throw new Error('ride harness: the picker offers no group ride');
    group.click();
  }
  for (const text of ticked) {
    const box = labelled<HTMLInputElement>('input[type="checkbox"]', text);
    if (box === undefined || box.disabled) {
      throw new Error(`ride harness: the picker offers no usable "${text}" checkbox`);
    }
    box.click();
  }
  // #2760's review: the AI pacer on, its consent already given.
  if (AI_PACER_SAYING) {
    const box = await until('the AI pacer switch', () =>
      labelled<HTMLInputElement>('input[role="switch"]', 'Let the AI on your server'),
    );
    if (!box.checked) box.click();
    await until('the AI pacer consent to be read', () =>
      (document.querySelector('.oyl-game__ai-pacer')?.textContent ?? '').includes(
        'The AI will coach you on this ride',
      )
        ? true
        : undefined,
    );
  }
  // #2710: a lap race with AI bots, the consent already given. The AI bots
  // switch is drawn once the race is on and the instance has answered.
  if (AI_BOTS_RACING) {
    for (const text of ['Ride a lap race', 'AI bots']) {
      const box = await until(`the "${text}" switch`, () =>
        labelled<HTMLInputElement>('input[role="switch"]', text),
      );
      if (!box.checked) box.click();
    }
    await until('the AI bots consent to be read', () =>
      (document.querySelector('.oyl-game__ai-bots')?.textContent ?? '').includes('You agreed')
        ? true
        : undefined,
    );
  }
  const speed = await until('the wind speed box', () =>
    labelled<HTMLInputElement>('input[type="number"]', 'Wind speed'),
  );
  type(speed, '40');
  if (DROPPED) {
    // #2755: a pacer at 1 W/kg, so a rider at 342 W drops it at once.
    const intensity = await until('the pacer intensity box', () =>
      labelled<HTMLInputElement>('input[type="number"]', 'Pacer intensity'),
    );
    type(intensity, '1');
  }
  // #1552: the corridor's read, settled on the picker before the press — a
  // ride started mid-read has no map data near the rider (ADR 0116 D-2).
  // #4408: `late` is that ride — pressed once the read is running and unanswered.
  if (CORRIDOR_KIND === 'late') {
    await until('the archive to be asked for a tile', () =>
      CORRIDOR?.asked() === true ? true : undefined,
    );
  } else if (CORRIDOR_KIND !== undefined) {
    const settled =
      CORRIDOR_KIND === 'archive' ? 'Towns from map data: ready' : 'Towns from map data: off';
    await until(`the picker to say "${settled}"`, () =>
      (document.querySelector('main')?.textContent ?? '').includes(settled) ? true : undefined,
    );
  }
  // A frame, so React has committed the wind before the button reads it.
  await until('the ride button to be usable', () =>
    ride.getAttribute('aria-disabled') === 'true' ? undefined : ride,
  );
  ride.click();

  await until('the ride to take the stage', () => document.querySelector(`.${STAGE_CLASS}`));
  // #3495: the group's strip on the HUD, its place in a line of eight.
  if (GROUP_RIDE) {
    await until('the group ride on the HUD', () =>
      COLLAPSED_ASKED.length > 0
        ? // A panel collapsed takes its group fields out of the DOM; the
          // group's own controls are what is left to wait on.
          document.querySelector('.oyl-hud__pull-off')
        : [...document.querySelectorAll('.oyl-hud__field--group-ride')].find((field) =>
            (field.querySelector('dd')?.textContent ?? '').includes('of 8'),
          ),
    );
  }
  // #1816: the round, at its start — twelve houses left on day 7.
  if (DELIVERY) {
    await until('the Delivery round at its start', () =>
      [...document.querySelectorAll('.oyl-hud__field--delivery')].find(
        (field) =>
          field.querySelector('dt')?.textContent === 'Houses' &&
          field.querySelector('dd')?.firstChild?.textContent === '12',
      ),
    );
  }
  if (RACE_ROOM !== undefined) {
    // #785: the room answers the ride's hello as a race, and sends no frame.
    await until('the race room to be asked for', () =>
      RACE_ROOM.sockets.length > 0 ? RACE_ROOM : undefined,
    );
    RACE_ROOM.accept();
    RACE_ROOM.welcome(
      0,
      IN_A_RACE ? 'race' : 'ride',
      'on',
      LAP_RACE ? { laps: 3, items: 'on' } : undefined,
      RACE_VOICE ? 'https://discord.gg/example' : undefined,
      DRAFT_RIDE ? 100 : undefined,
    );
    if (RACE_VOICE) {
      await until('the voice link', () =>
        [...document.querySelectorAll('.oyl-hud__race a')].find(
          (each) => each.textContent === 'Join voice on Discord (opens Discord)',
        ),
      );
    }
    if (ROOM_NOTICE !== undefined) {
      if (ROOM_NOTICE === 'lost') {
        // Lost, and kept lost: no ticket comes back for the rejoin.
        RACE_ROOM.ticketAnswer = () => ({ kind: 'unreachable' });
        RACE_ROOM.closeFromServer(1006);
      }
      const words = ROOM_NOTICE === 'lost' ? 'connection was lost' : 'Recording paused';
      await until(`the room's notice`, () =>
        [...document.querySelectorAll('.oyl-hud__notices')].find((each) =>
          (each.textContent ?? '').includes(words),
        ),
      );
    } else if (DRAFT_RIDE) {
      // #4591: one rider just ahead, carried on a frame a second (#3853's
      // reason), followed, and the rider's own draft strength on the HUD.
      const frameAt = (tick: number) => [
        frameRider(
          0,
          400 + (RACE_FRAME_SPEED * (tick - 1) * FRAME_INTERVAL_MS) / 1000,
          RACE_FRAME_SPEED,
          20,
        ),
        frameRider(
          1,
          404 + (RACE_FRAME_SPEED * (tick - 1) * FRAME_INTERVAL_MS) / 1000,
          RACE_FRAME_SPEED,
        ),
      ];
      RACE_ROOM.frame(1, frameAt(1));
      let tick = 1;
      setInterval(() => {
        tick += 1;
        RACE_ROOM.frame(tick, frameAt(tick));
      }, FRAME_INTERVAL_MS);
      const follow = await until('Follow', () =>
        labelled<HTMLButtonElement>('button', 'Follow the next rider near you'),
      );
      follow.click();
      await until('Report', () => labelled<HTMLButtonElement>('.oyl-hud__report', 'Report'));
      await until('the draft strength slider', () =>
        document.querySelector('.oyl-hud__draft-strength input[type="range"]'),
      );
    } else if (WITH_STANDINGS) {
      // #1347: nine riders, this one fifth; 32 scalars is the longest name a
      // room admits (`@onyourleft/domain` §`MAXIMUM_DISPLAY_NAME_SCALARS`).
      const names = [
        'Me',
        'Wilhelmina Vandersteen-Oduya Mbe',
        'Ann',
        'Bea Ng',
        'Cai Rhys',
        'Dafydd ap Gwilym-Llewellyn Jones',
        'Eve',
        'Femi Adeyemi',
        'Gus',
      ];
      names.forEach((name, riderId) => {
        RACE_ROOM.name(riderId, name);
      });
      // In the room's order: this rider (0) fifth.
      const order = [1, 2, 3, 4, 0, 5, 6, 7, 8];
      /** Tick `tick`'s frame: every rider where tick 1 put them, carried on at the frame's speed. */
      const frameAt = (tick: number) =>
        order.map((riderId, index) => {
          const metres =
            400 - index * 15 + (RACE_FRAME_SPEED * (tick - 1) * FRAME_INTERVAL_MS) / 1000;
          return LAP_RACE
            ? lapFrameRider(
                riderId,
                metres,
                { held: riderId === 0 ? 'tailwind' : 'none', lapsDone: 1 },
                RACE_FRAME_SPEED,
              )
            : frameRider(riderId, metres, RACE_FRAME_SPEED);
        });
      RACE_ROOM.frame(1, frameAt(1));
      // #3853: and a frame every interval after it, as a running room sends
      // them. Since #3750 a joined session takes `FRAME_SILENCE_INTERVALS`
      // intervals without one as a lost link, and a lost room has no
      // standings: a room that fell silent after its first frame took the
      // standings, and the lap splits' *Show standings*, off this page 4 s in —
      // which a loaded runner reached in the middle of a case.
      let tick = 1;
      setInterval(() => {
        tick += 1;
        RACE_ROOM.frame(tick, frameAt(tick));
      }, FRAME_INTERVAL_MS);
      RACE_ROOM.standings(
        1,
        order.map((riderId, index) =>
          standingsRider(
            riderId,
            (index - 4) * 61.4,
            riderId === 7 ? 0 : 3 + index / 10,
            riderId === 2 ? FLAG_PLAUSIBILITY : riderId === 7 ? FLAG_COASTING : 0,
          ),
        ),
      );
      await until('the race standings', () => document.querySelector('.oyl-hud__standings'));
      if (LAP_RACE) {
        // #1912: the race's *Place* and *Item*, from the room's frame.
        await until('the lap race’s item', () =>
          [...document.querySelectorAll('.oyl-hud__field--lap-race')].find((field) =>
            (field.textContent ?? '').includes('Tailwind'),
          ),
        );
      }
      if (FOLLOWING) {
        // #789: Follow, on the first rider it reaches — the longest name the
        // room admits — and, for `report`, the press that opens the reasons.
        const follow = await until('Follow', () =>
          labelled<HTMLButtonElement>('button', 'Follow the next rider near you'),
        );
        follow.click();
        const report = await until('Report', () =>
          labelled<HTMLButtonElement>('.oyl-hud__report', 'Report'),
        );
        if (REPORT_OPEN) {
          report.click();
          await until('the reasons', () => document.querySelector('.oyl-hud__report-reasons'));
        }
        // ...and the followed rider's gap as a NUMBER. A gap has none while
        // the rider is still at rest (`fields.ts` §`timeGap`), and the dash
        // has no "ahead of you" line under it: on the CI runner a load that
        // was ready on a frame before the rider moved measured the top panel
        // 14 px shorter, so the actions panel and *Pause* 14 px higher, and
        // §"#789" compared one load's Pause against another's in two different
        // states (PR #1388's second run). Both loads measure this one.
        await until('the followed rider’s gap', () =>
          [...document.querySelectorAll('.oyl-hud__field')].find(
            (field) =>
              field.querySelector('.oyl-hud__label')?.textContent === names[1] &&
              field.querySelector('.oyl-hud__detail') !== null,
          ),
        );
      }
      // #2546: and past its Go. "Go." stands on the *Race* notice for
      // `RACE_GO_SHOWN_MS` from the room's first frame, and on a phone a
      // notice takes the route panel's cell while it is up, as a lap's does
      // (`ride-laps.browser.spec.ts` §`NOTICE_HAS_THE_ROUTE_CELL`). This page
      // is a race under way, with a lap done and its standings drawn, so it is
      // measured once that notice has stood down.
      await until('Go. to stand down', () =>
        document.querySelector('.oyl-hud__race') === null ? true : undefined,
      );
    } else {
      await until('Start the race', () => labelled<HTMLButtonElement>('button', 'Start the race'));
    }
  }
  // The trainer line appears once the gradient session has written once, which
  // is a frame or two in. Waiting for it is what makes it part of every
  // measurement rather than of whichever ones happened to run late.
  // A refusing trainer never shows the line for long: its fault replaces it.
  const noticeFirst = WITH_A_NOTICE || REFUSED;
  await until(noticeFirst ? 'the notice' : 'the trainer line', () =>
    document.querySelector(noticeFirst ? '.oyl-hud__notices' : '.oyl-hud__trainer'),
  );
  // #585: the Eased notice, when this page was asked for a rescue.
  if (RESCUE !== undefined) {
    await until('the Eased notice', () =>
      [...document.querySelectorAll('.oyl-hud__notices')].find((each) =>
        (each.textContent ?? '').includes('Eased'),
      ),
    );
  }
  // #647: the keep-the-screen-on notice, when this page was asked for one.
  if (MAY_STOP) {
    await until('the keep-the-screen-on notice', () =>
      [...document.querySelectorAll('.oyl-hud__notices')].find((each) =>
        (each.textContent ?? '').includes('Keep the screen on'),
      ),
    );
  }
  // The trainer's fault, when this page was asked for a refusing trainer.
  if (REFUSED) {
    await until('the trainer fault', () =>
      [...document.querySelectorAll('.oyl-hud__notices')].find((each) =>
        (each.textContent ?? '').includes('stopped accepting the road'),
      ),
    );
  }
  // #551: the side camera's line or notice, when this page was asked for one.
  if (SIDE_PAIRING !== undefined) {
    await until('the side camera on the HUD', () =>
      SIDE === 'ended'
        ? document.querySelector('.oyl-hud__side-camera')
        : [...document.querySelectorAll('.oyl-hud button')].find(
            (each) => each.textContent === 'Stop side camera',
          ),
    );
  }
  // #710's review: the paused HUD, reached the way a rider reaches it.
  if (PAUSED) {
    const pause = await until('the HUD’s Pause', () =>
      [...document.querySelectorAll<HTMLButtonElement>('.oyl-hud__control')].find(
        (each) => each.textContent === 'Pause',
      ),
    );
    pause.click();
    await until('the HUD’s Resume', () =>
      [...document.querySelectorAll('.oyl-hud__control')].find(
        (each) => each.textContent === 'Resume',
      ),
    );
  }
  // #2349: the question, reached the way a rider reaches it.
  if (END_ASKED) {
    const end = await until('the HUD’s End ride', () =>
      [...document.querySelectorAll<HTMLButtonElement>('.oyl-hud__control')].find(
        (each) => each.textContent === 'End ride',
      ),
    );
    end.click();
    await until('the question’s Keep riding', () =>
      [...document.querySelectorAll('[data-oyl-end-ride] button')].find(
        (each) => each.textContent === 'Keep riding',
      ),
    );
    if (END_QUERY === 'discard') {
      const discard = await until('the question’s Discard ride', () =>
        [...document.querySelectorAll<HTMLButtonElement>('[data-oyl-end-ride] button')].find(
          (each) => each.textContent === 'Discard ride',
        ),
      );
      discard.click();
      await until('the discard step', () =>
        document.querySelector('[data-oyl-end-ride="discard"]'),
      );
    }
  }
  // ⚠️ Before anything is measured. @see hud-harness.tsx
  await document.fonts.ready;

  window.__oylRide = {
    ready: true,
    errors,
    measure,
    unstage,
    setSafeArea,
    restoreFullHeightShell,
    restoreNoticeTakesTheRoute,
    withoutAnchors,
  };
}

run().catch((error: unknown) => {
  errors.push(error instanceof Error ? error.message : String(error));
  window.__oylRide = {
    ready: false,
    errors,
    measure,
    unstage,
    setSafeArea,
    restoreFullHeightShell,
    restoreNoticeTakesTheRoute,
    withoutAnchors,
  };
});
