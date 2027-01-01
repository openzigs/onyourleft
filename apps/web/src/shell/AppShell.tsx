// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The frame every view renders inside: skip link, header, navigation, main,
 * footer — and the focus management that makes navigating between them usable
 * without a mouse.
 *
 * ## Focus on navigation, and why it is not automatic
 *
 * In a document, following a link loads a new page and the browser resets focus
 * to the top of it. In a single-page app nothing loads, so focus stays wherever
 * it was — on a navigation link that is now describing a page the athlete has
 * already left. A screen reader announces nothing, and the next Tab continues
 * from the header as though nothing happened. #48's fifth criterion is that a
 * test proves this does not happen.
 *
 * So on a route change focus moves to `<main>`, which carries `tabindex="-1"`
 * to be focusable without joining the tab order, and is labelled by the view's
 * `h1` so that landing on it announces the page you have arrived at. It moves
 * without scrolling and draws no ring (#4011): the page opens at its top.
 *
 * **Not on first render.** Moving focus during the initial mount takes it from
 * wherever the browser put it, which on a reload is often a control the athlete
 * had deliberately focused, and it makes the skip link unreachable by the very
 * first Tab press — the one press it exists for.
 *
 * ## The skip link cannot be an ordinary fragment link
 *
 * ⚠️ This shell routes on `location.hash` (`routes.ts`), so an `href="#main"`
 * that navigated normally would set the hash to `#main`, which matches no
 * route, and "skip to content" would land the athlete on the not-found page.
 * The link therefore prevents its own default and moves focus itself. It stays
 * an `<a>` rather than becoming a `<button>` so that it keeps the link role and
 * the affordance a screen-reader user expects at the top of a page.
 *
 * `AppShell.test.tsx` asserts both halves of that: focus lands on `main`, and
 * the route does **not** change.
 */

import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  ViewTransition,
  type JSX,
  type MouseEvent,
} from 'react';

import {
  DEFAULT_UNIT_SYSTEM,
  type BicyclePaint,
  type KitColour,
  type RiderBody,
  type UnitSystem,
} from '@onyourleft/store';
import type { GeographicPosition, Kilograms, UnixSeconds } from '@onyourleft/domain';

import { Wordmark } from '../brand/Brand';
import { ScreenHelp, ScreenNotes } from '../design/ScreenHelp';
import { HomeView } from '../views/HomeView';
import { NotFoundView } from '../views/NotFoundView';
import { ThresholdCard } from '../workouts/ThresholdCard';
import type { RoutingProvider } from '@onyourleft/domain';

import { RideSession } from '../ride/RideSession';
import type { InstancePort } from '../instance/instance-port';
import type { ModerationPort } from '../instance/moderation-port';
import type { OperatePort } from '../instance/operate-port';
import type { SyncPort } from '../instance/sync-port';
import type { StatementsPort } from '../instance/statements-port';
import type { BlocksPort } from '../instance/blocks-port';
import { UnitsProvider } from '../units/context';
import type { UnitsPort } from '../units/store-port';
import type { AthleteBicyclePaintPort } from '../athlete/bicycle-paint-port';
import type { AthleteKitColourPort } from '../athlete/kit-colour-port';
import type { AthleteRiderBodyPort } from '../athlete/rider-body-port';
import type { MaskedWordsPort } from '../athlete/masked-words-port';
import type { CalorieInputsPort } from '../athlete/calorie-inputs-port';
import type { WorkoutGoalsPort } from '../workout-goals/workout-goals-port';
import type { RiderTextPort } from '../rider-text/rider-text-port';
import type { AthleteMassPort } from '../athlete/store-port';
import { rideInProgress, type RideController } from '../ride/controller';
import type { CapabilityProbe } from '../support/bluetooth-support';
import type { ShellSupportPort } from '../support/shell-support-port';
import type { AnalysisPort } from '../analysis/store-port';
import type { DetailPort } from '../detail/store-port';
import type { RideSnapshotsPort } from '../detail/ride-snapshots-port';
import type { SideSnapshotPort } from '../camera/side-snapshot-port';
import type { HostedSettingsPort } from '../ride-analysis/hosted-settings-port';
import type { InstanceAnalysisPort } from '../ride-analysis/instance-analysis-port';
import type { BasemapConfig } from '../map/basemap';
import type { MapHostNotice as MapHostNoticeSource } from '../map/map-host';
import { MapHostNotice } from '../map/MapHostNotice';
import type { MapPort } from '../map/port';
import type { LibraryPort } from '../library/store-port';
import type { SendRidePort } from '../send-ride/send-ride-port';
import type { TransferPort } from '../transfer/store-port';
import type { EffortPort } from '../efforts/store-port';
import type { LeaderboardPort } from '../instance/leaderboard-port';
import type { MatchPort } from '../segments/match-port';
import type { SegmentPort } from '../segments/store-port';
import type { RoutePort } from '../routes/store-port';
import type { RoutingGraphConfig } from '../routing/browser-graph';
import type { TerrainConfig } from '../terrain/config';
import type { RouteHeights } from '../terrain/heights';
import type { OpenWorldStartPort } from '../game/open-world/start-port';
import type { WorkoutPort } from '../workouts/store-port';

import { CameraIndicator } from '../camera/indicator';
import type { CameraController } from '../camera/session';
import type { SideCameraLinkPort } from '../camera/side-camera-link-port';
import type { RoomPort } from '../net/room-port';
import type { RoomsPort } from '../net/rooms-port';
import type { ModelTacticsPort } from '../game/lap-race/model-tactics-port';
import type { EventsPort } from '../instance/events-port';
import type { SideInstancePicturesPort } from '../camera/side-instance-port';
import type { SidePairingPort } from '../camera/side-pairing-port';
import type { SignalStrengthPort } from '../ride/signal-port';
import type { BatteryLevelPort } from '../ride/battery-port';
import type { SteeringController } from '../ride/steering-controller';
import type { BluetoothAskPort } from '../support/bluetooth-ask-port';
import type { SystemSettingsPort } from '../support/system-settings-port';

import { UpdateOffer } from '../offline/UpdateOffer';
import type { UpdateWatcher } from '../offline/update';

import { NavIcon } from './NavIcon';
import {
  groupDestination,
  hrefFor,
  DELIVERY_SETUP_SUMMARY,
  DELIVERY_SETUP_TITLE,
  LEVEL_GAME_SUMMARY,
  MORE_ROUTE,
  moreSummary,
  moderationSectionFromQuery,
  NAV_GROUPS,
  navGroupOf,
  routesInGroup,
  type NavGroupId,
  type RouteDefinition,
  type RouteMatch,
  UPCOMING_ROUTE,
} from './routes';
import { HeaderMute } from './HeaderMute';
import { workoutRunning, type MenuMusic } from './menu-music';
import type { MenuSounds } from './menu-sounds';
import type { OtherPlayer } from './other-player';
import { OtherPlayerControls } from './OtherPlayerControls';
import { useAndroidBack } from './android-back';
import { notOfferedText, OfferedContext, offeredOn, routeOffered, type Offered } from './offered';
import type { ShellKind } from '../support/capacitor';
import { inBrowserCopy } from '../support/release-channel';
import { rideBack, RideBackContext } from './ride-back';
import { rideLeave, RideLeaveContext } from './ride-leave';
import {
  isRideRoute,
  mayAnimateBetween,
  RideHasTheScreen,
  ROUTE_TRANSITION_CLASS,
} from './route-motion';
import { useRoute, type RouteUpdates } from './useRoute';
import { lazyView, viewGroup, ViewBoundary, ViewLoading, type ViewGroup } from './lazy-view';

/**
 * The views that arrive in a chunk of their own, one chunk per navigation
 * group — #674. Home and the not-found page stay in the entry chunk: Home is
 * where the app opens, and the not-found page is what an address that matches
 * nothing must still be able to render with the network off.
 *
 * ⚠️ Each specifier is a LITERAL, and must stay one: `check:wiring` follows a
 * literal `import()` and nothing else (docs/agents/wiring-gate.md §4j), and
 * `tools/bundle/entry-graph.ts` reads `shell/lazy/` to know which views must
 * not be reachable from the entry chunk.
 */
const RIDE_GROUP = viewGroup(async () => import('./lazy/ride'));
const GAMES_GROUP = viewGroup(async () => import('./lazy/games'));
const HISTORY_GROUP = viewGroup(async () => import('./lazy/history'));
const ROUTES_GROUP = viewGroup(async () => import('./lazy/routes'));
const MORE_GROUP = viewGroup(async () => import('./lazy/more'));

/** Every lazily loaded group, for `main.tsx` to preload once Home has painted. */
export const VIEW_GROUPS: readonly ViewGroup<unknown>[] = [
  RIDE_GROUP,
  GAMES_GROUP,
  HISTORY_GROUP,
  ROUTES_GROUP,
  MORE_GROUP,
];

const RideView = lazyView(RIDE_GROUP, (group) => group.RideView);
const GameView = lazyView(RIDE_GROUP, (group) => group.GameView);
const WorkoutsView = lazyView(RIDE_GROUP, (group) => group.WorkoutsView);
const UpcomingView = lazyView(RIDE_GROUP, (group) => group.UpcomingView);
const UpcomingEventView = lazyView(RIDE_GROUP, (group) => group.UpcomingEventView);
const FindThresholdView = lazyView(RIDE_GROUP, (group) => group.FindThresholdView);
const GamesView = lazyView(GAMES_GROUP, (group) => group.GamesView);
const GameCoursesView = lazyView(GAMES_GROUP, (group) => group.GameCoursesView);
const ActivitiesView = lazyView(HISTORY_GROUP, (group) => group.ActivitiesView);
const ActivityDetailView = lazyView(HISTORY_GROUP, (group) => group.ActivityDetailView);
const AnalysisView = lazyView(HISTORY_GROUP, (group) => group.AnalysisView);
const SegmentsView = lazyView(HISTORY_GROUP, (group) => group.SegmentsView);
const SegmentDetailView = lazyView(HISTORY_GROUP, (group) => group.SegmentDetailView);
const RoutesView = lazyView(ROUTES_GROUP, (group) => group.RoutesView);
const RouteBuilderView = lazyView(ROUTES_GROUP, (group) => group.RouteBuilderView);
const RouteEditorView = lazyView(ROUTES_GROUP, (group) => group.RouteEditorView);
const OpenWorldStartView = lazyView(RIDE_GROUP, (group) => group.OpenWorldStartView);
const DevicesView = lazyView(MORE_GROUP, (group) => group.DevicesView);
const TransferView = lazyView(MORE_GROUP, (group) => group.TransferView);
const CameraView = lazyView(MORE_GROUP, (group) => group.CameraView);
const SideCameraView = lazyView(MORE_GROUP, (group) => group.SideCameraView);
const SettingsView = lazyView(MORE_GROUP, (group) => group.SettingsView);
const AboutView = lazyView(MORE_GROUP, (group) => group.AboutView);
const CreditsView = lazyView(MORE_GROUP, (group) => group.CreditsView);
const InstanceView = lazyView(MORE_GROUP, (group) => group.InstanceView);
const ModerationView = lazyView(MORE_GROUP, (group) => group.ModerationView);
const OperateView = lazyView(MORE_GROUP, (group) => group.OperateView);
const MoreView = lazyView(MORE_GROUP, (group) => group.MoreView);

/** The id `main` carries, and the only place it is written. */
const MAIN_ID = 'oyl-main';

/**
 * The app's name: the wordmark, the header landmark's label and the document
 * title's suffix (#671). One constant, so the three cannot disagree.
 */
const APP_NAME = 'On Your Left';

/**
 * The rail's mark — #2066: the launcher icon `tools/brand/` cuts into
 * `public/` (`brand.json`), precached with the rest of `public/`. Its
 * intrinsic size, so the box is reserved before the file decodes.
 */
const NAV_MARK_FILE = 'icon-192.png';
const NAV_MARK_PIXELS = 192;

/** The id of the `h1`, which names the `main` landmark through `aria-labelledby`. */
const VIEW_TITLE_ID = 'oyl-view-title';

export interface AppShellProps {
  /**
   * How a change of fragment reaches React — #945, `useRoute.ts`
   * §`RouteUpdates`. `main.tsx` passes none, and the default is the product.
   * `'synchronous'` is the browser gate's control: the router as it was before
   * #945, under which the route cross-fade must start nothing.
   */
  readonly routeUpdates?: RouteUpdates | undefined;
  /**
   * The clock Home's *This week* is measured from — #1052. `main.tsx` passes
   * none, and Home reads the wall clock. The reflow fixture passes its own
   * fixed instant, because its rides are dated from one and *This week* would
   * otherwise always be empty there, and a 10-hour week never measured.
   */
  readonly homeNow?: (() => UnixSeconds) | undefined;
  /**
   * The browser capabilities, probed once at start-up.
   *
   * Passed in rather than read from globals inside the tree, so that every
   * support state — including the ones no test machine can produce, like a
   * partial Linux implementation — is reachable from a test. `main.tsx` is the
   * one caller that reads the real browser.
   */
  readonly capabilities: CapabilityProbe;
  /**
   * The Android shell's own Bluetooth availability (#284).
   *
   * `undefined` in every browser, and present only inside the Capacitor shell,
   * where `capabilities` above describes a stack the app does not use. Built by
   * `main.tsx` behind the same `isNativeShell` check that chooses the
   * transport, so the two cannot disagree about which platform this is. Passed
   * in for the reason `capabilities` is: the Devices screen's shell branch is
   * rendered by the accessibility suite on a machine that is not a phone.
   */
  readonly shell?: ShellSupportPort | undefined;
  /**
   * Each connected device's signal strength on the Devices screen — #1435.
   * Present only inside the Android shell, built beside {@link shell}.
   */
  readonly signal?: SignalStrengthPort | undefined;
  /**
   * #3604: the Devices screen offers the platform's own list beside Apple's
   * accessory sheet, where that is on: nowhere since #5031 (ADR 0120).
   */
  readonly listChooser?: boolean | undefined;
  /**
   * Each connected sensor's battery on Home's sensors module — #2047.
   * Present in a browser, where the Web Bluetooth transport reads the Battery
   * Service; absent inside the shell, whose plugin reads none yet.
   */
  readonly battery?: BatteryLevelPort | undefined;
  /**
   * Inside the shell: whether the rider has been told why Android asks for
   * Bluetooth, and the way to Android's settings — #1436. Built beside
   * {@link shell}; absent in every browser.
   */
  readonly bluetoothAsk?: BluetoothAskPort | undefined;
  readonly systemSettings?: SystemSettingsPort | undefined;
  /**
   * The steering controller, paired on the Devices screen — #1826. Built
   * beside the ride controller where this platform can pair.
   */
  readonly steering?: SteeringController | undefined;
  /**
   * Running inside a native shell, Android's or iOS's —
   * `support/capacitor.ts` §`isNativeShell`, read by `main.tsx`. #1438:
   * History's footer says what deletes the rides on this platform.
   * `undefined` reads as a browser.
   */
  readonly nativeShell?: boolean | undefined;
  /**
   * Which native shell — `support/capacitor.ts` §`shellKind`, read by
   * `main.tsx` (#1755). `'ios'` installs none of `MainActivity`'s hooks:
   * Android's back press (`android-back.ts`) has no caller there.
   */
  readonly shellKind?: ShellKind | undefined;
  /**
   * The camera, its consent and whether it is running (#382).
   *
   * Optional like every other port here, and `undefined` is an ordinary state:
   * a browser with no `navigator.mediaDevices`, a page opened from the disk
   * where there is no secure context, and the accessibility suite's default.
   * `CameraView` then renders an explanation and no control at all, which is
   * the rule `views/DevicesView.tsx` states.
   *
   * ⚠️ **It is held by the shell rather than by the route**, and that is the
   * whole reason the controller is not React state inside `CameraView`: ADR
   * 0029 D-5 requires the live indicator to be showing *"visible from where a
   * person would enter"*, which means on whatever screen the device happens to
   * be on — including the ride stage, where every other piece of chrome is
   * deliberately absent. A camera owned by a route would go out the moment the
   * rider navigated away from it, and the indicator with it.
   */
  readonly camera?: CameraController | undefined;
  /**
   * The tripod phone's link to the tablet — #528, ADR 0033.
   *
   * ⚠️ **`main.tsx` supplies none, and since #529 that is not the state of the
   * product**: a phone's link comes from {@link sidePairing}, which the
   * side-camera screen scans for itself. This prop is the browser gate's, so
   * that it can drive the real shell into the filming state without a second
   * device.
   */
  readonly sideCameraLink?: SideCameraLinkPort | undefined;
  /**
   * Pairing the tablet with a side-camera phone — #529, ADR 0033 D-1. One per
   * tab, built by `main.tsx`, because the tablet's pairing has to outlive the
   * Camera screen it is made on (`side-pairing-port.ts` §`currentSideCamera`).
   * `undefined` where this platform has no WebRTC; both screens then say so.
   */
  readonly sidePairing?: SidePairingPort | undefined;
  /**
   * Where *Save snapshot* holds a side-camera picture until the ride it joins
   * is saved — #1063, `camera/snapshot-keeper.ts`. One per tab, built by
   * `main.tsx` beside the side-camera report's keeper.
   */
  readonly sideSnapshots?: SideSnapshotPort | undefined;
  /**
   * A ride's side-camera snapshots, read only once the rider opens their
   * section on that ride's page — #1063, `detail/ride-snapshots-port.ts`.
   */
  readonly rideSnapshots?: RideSnapshotsPort | undefined;
  /**
   * The rider's instance, as the Camera page asks about it to offer it the
   * side camera's pictures (#1106). `undefined` where `main.tsx` built none,
   * and the page then has no such section.
   */
  readonly sidePictures?: SideInstancePicturesPort | undefined;
  /**
   * Other real riders — #782, #783: the room port `main.tsx` builds over the
   * instance this device is connected to. Handed to the game, which joins a
   * room only when it is given one to join (#784 is the room code).
   */
  readonly room?: RoomPort | undefined;
  /**
   * Which room the game joins, when the shell is told one — the browser gate
   * and a test. ⚠️ The product enters a room on the game's own picker since
   * #784 (`rooms/RoomPanel.tsx`), through {@link rooms}; `main.tsx` names none.
   */
  readonly roomId?: string | undefined;
  /** Whether the rider made {@link roomId} — the browser gate and a test (`GameView`). */
  readonly madeTheRoom?: boolean | undefined;
  /**
   * A rider's rooms — #784, #785: `main.tsx` builds it over the instance this
   * device is connected to (`net/rooms-port.ts`), and the game's picker makes
   * and joins rooms through it.
   */
  readonly rooms?: RoomsPort | undefined;
  /**
   * The group rides planned on the rider's server — #5132, ADR 0128. ⚠️ Read
   * by the two Upcoming screens and never by the shell, which may not read a
   * port before `late-ports.ts` fills it: it asks {@link upcomingShown}.
   */
  readonly events?: EventsPort | undefined;
  /**
   * Whether the navigation shows *Upcoming* — #5132: `instance/events-port.ts`
   * §`shown`, once the port is there. Asked when a page of the Ride group
   * opens. Absent, or answering no, there is no sign of it.
   */
  readonly upcomingShown?: (() => Promise<boolean>) | undefined;
  /** AI bots in a lap race — #2710: `main.tsx` builds it over the instance's sealed session. */
  readonly tactics?: ModelTacticsPort | undefined;
  /**
   * A new version of the app waiting to take over (#407).
   *
   * `undefined` in every browser with no service worker, inside the Android
   * shell (ADR 0024 D-4), and in the accessibility suite — which renders
   * `UpdateOffer` directly instead, because a component that built its own
   * watcher would need a `ServiceWorkerRegistration` to be audited.
   */
  readonly update?: UpdateWatcher | undefined;
  /**
   * That the map host refuses this app, told once (#5060): over a menu here,
   * or on a ride's HUD, which this hands it to. `main.tsx` gives it
   * `map/map-host.ts`' own.
   */
  readonly mapNotice?: MapHostNoticeSource | undefined;
  /**
   * `navigator.storage`, for the Settings panel that says whether this browser
   * may evict a rider's history (#409).
   *
   * `undefined` where the Storage API is absent, and in the accessibility
   * suite — which is also how that branch of `PersistenceNotice` is reached
   * from a test at all.
   */
  readonly storage?: import('../support/persistent-storage').StorageManagerLike | undefined;
  /**
   * The live ride screen's state machine (#49), built by `main.tsx` from the
   * transport and the store.
   *
   * Passed in rather than built here for the same reason `capabilities` is: the
   * shell is rendered by the accessibility suite on a machine with no Bluetooth
   * adapter and no IndexedDB worth the name, and a component that constructed
   * its own transport could not be. `undefined` renders the honest
   * cannot-pair-here screen, which is also what Safari and Firefox get.
   */
  readonly rideController?: RideController | undefined;
  /**
   * The menus' sounds — #946. Every press in the shell is handed to it and it
   * decides, alone, whether one plays (`menu-sounds.ts` says why the decision
   * is not made here). `undefined` is silence: the accessibility suite and
   * every test that does not ask for sounds render with none.
   */
  readonly menuSounds?: MenuSounds | undefined;
  /**
   * The menus' music — #2058. Every press is handed to it, as to
   * {@link menuSounds}, and it is told whenever the route, the ride, immersion
   * or the page's visibility changes (`menu-music.ts` says why only a press
   * starts it). `undefined` is silence, as for the sounds.
   */
  readonly menuMusic?: MenuMusic | undefined;
  /**
   * The output the header's mute reaches — #2056. Absent, it is the app's
   * shared one (`game/web-audio.ts` §`sharedCueOutput`), which makes no audio
   * context until a press asks for sound; a test hands in a recording double.
   */
  readonly soundOutput?: import('../game/audio-port').CueOutput | undefined;
  /**
   * The rider's own music player, another app — #2073. Made by `main.tsx`
   * inside the Android shell only (`other-player.ts` §`otherPlayerOffered`);
   * `undefined` in a browser, where the header offers no such control.
   */
  readonly otherPlayer?: OtherPlayer | undefined;
  /**
   * The trainer game's store reads and sensor sampling (#85).
   *
   * Passed in for exactly the reason the two above are, plus one more: the
   * renderer needs WebGL, which jsdom does not implement at all, so the
   * accessibility suite renders this route with `gameRenderer` absent and gets
   * the route picker. `game/port.ts` records that a view with no context is an
   * ordinary state rather than an error.
   */
  readonly game?: import('../game/GameView').GamePort | undefined;
  /**
   * The trainer the game sends the road to (#362).
   *
   * A second port beside {@link game} rather than a method on it, for the
   * reason every narrow store port in `main.tsx` is separate: this is the one
   * seam in the client through which a *game* can apply physical resistance to
   * somebody, and it carries the `-port.ts` suffix so `check:wiring`'s
   * `WIRE003` watches it (docs/agents/wiring-gate.md §4j). `undefined` in every browser with no
   * ride controller, and in the accessibility suite.
   */
  readonly gameTrainer?: import('../game/trainer-port').GameTrainerPort | undefined;
  readonly gameRenderer?: (() => Promise<import('../game/port').GameRenderer>) | undefined;
  readonly screenLock?: import('../game/hud/wake-lock').ScreenLockSource | undefined;
  /**
   * The import and export screen's store, clock and file handling (#51).
   *
   * Passed in for the same reason as the two above, and with one extra: this
   * one performs a **download**, and a component that reached for
   * `URL.createObjectURL` itself could not be rendered by the accessibility
   * suite. `undefined` renders the honest explanation — which is also what a
   * page opened from the disk gets, because fingerprinting a file needs
   * `crypto.subtle` and that needs a secure context.
   */
  readonly transfer?: TransferPort | undefined;
  /**
   * The local activity library's store (#62).
   *
   * Passed in for the reason the three above are: `ActivitiesView` is rendered
   * by the accessibility suite, which has no IndexedDB worth the name, and a
   * view that opened a database itself could not be audited. `undefined`
   * renders the honest no-local-store screen rather than an empty list, which
   * would tell the rider they have no rides.
   */
  readonly library?: LibraryPort | undefined;
  /**
   * The activity detail view's store (#50).
   *
   * Passed in for the reason the others are. It is a **separate** port from
   * {@link AppShellProps.library} rather than a widening of it: the library's
   * two methods are all a list row may reach for, and a shared port would let a
   * later edit call `getStreamChannel` from a list — the read #62's budget and
   * #50's fourth criterion both forbid. `main.tsx` builds both from the one
   * database connection.
   */
  readonly detail?: DetailPort | undefined;
  /**
   * *Send to Strava* on a ride's page and on the card shown as one is saved
   * (#5064): its reads, and the platform's save and browser. `undefined` draws no
   * such button.
   */
  readonly sendRide?: SendRidePort | undefined;
  /**
   * A write-up asked of the rider's instance (#1102, ADR 0046 D-1): started,
   * streamed, cancelled and resumed on a ride's page, then screened and saved
   * on this device. ⚠️ Optional, so a `main.tsx` that left it out would be
   * green in `check:wiring`; `ride-analysis/instance-analysis-wiring.test.tsx`
   * is what goes red for that.
   */
  readonly instanceAnalysis?: InstanceAnalysisPort | undefined;
  /**
   * A hosted model service on the rider's own key, held by their instance
   * (#1251): the Instance screen's section. Absent, the section is not drawn.
   */
  readonly hostedSettings?: HostedSettingsPort | undefined;
  /**
   * The analysis screen's store (#78).
   *
   * A fifth port over the same connection, and the only one that may read the
   * athlete record — the thresholds every zone boundary is derived from live
   * there, and #78's first criterion is that there is a *single* threshold
   * setting. It is also the only port that reads a channel across many rides,
   * which is why `analysis/load.ts` states a bound and `load.test.ts` counts
   * the decodes.
   */
  readonly analysis?: AnalysisPort | undefined;
  /**
   * How to get a map engine (#63), or `undefined` where there is none.
   *
   * A loader rather than a port: `maplibre-gl` is the largest dependency in
   * this client and is fetched only when a ride with GPS, or a saved route
   * (#2003), is opened. The accessibility suite passes a resolved stub, or
   * nothing at all.
   */
  readonly map?: (() => Promise<MapPort>) | undefined;
  /** Where the basemap archive is, or `undefined` for a build configured with none (#534). */
  readonly basemap?: BasemapConfig | undefined;
  /** Segments (#64), or `undefined` where this browser has no local store. */
  readonly segments?: SegmentPort | undefined;
  /**
   * The segment matcher's sweep (#66, wired by #282).
   *
   * A separate port from {@link segments} over the same connection: creating a
   * segment and matching the library against one are different budgets and
   * different writes, and `ActivityStore` satisfies both structurally. Optional
   * like every other port here — the accessibility suite renders this route
   * with none of them, and the screen offers no control rather than one that
   * could not work.
   */
  readonly match?: MatchPort | undefined;
  /** Saved routes (#73), or `undefined` where this browser has no local store. */
  readonly routes?: RoutePort | undefined;
  /**
   * Where an open-world ride starts (#2889): the rider's routes and rides,
   * and the entry the start is handed to. `undefined` with no local store.
   */
  readonly openWorld?: OpenWorldStartPort | undefined;
  /**
   * Where the rider rides, read from this device's store (#3184,
   * `routing/riding-place.ts`): the route planner opens a new route's map
   * around it. `undefined` with no local store.
   */
  readonly ridingPlace?: (() => Promise<GeographicPosition | undefined>) | undefined;
  /**
   * The routing engine the drawing canvas asks for roads (#70, #71).
   *
   * Since #2008, the rider's instance's Valhalla (`instance/routing-port.ts`)
   * when this device is connected to an instance it can seal to, and
   * `undefined` otherwise — and then the builder screen places and moves
   * waypoints without it and says why the roads between them are missing
   * (`views/RouteBuilderView.tsx`).
   */
  readonly routing?: RoutingProvider | undefined;
  /**
   * Heights along a drawn or redrawn line, read from the terrain archive in
   * the app (#2013): no instance and no routing engine. `undefined` for a
   * build configured with no terrain archive.
   */
  readonly heights?: RouteHeights | undefined;
  /** The terrain archive those heights are read from, for Settings to name beside the map-tiles switch. */
  readonly terrain?: TerrainConfig | undefined;
  /** The in-browser routing graph (#2734), for Settings to say what the tile host's record of it shows. */
  readonly routingGraph?: RoutingGraphConfig | undefined;
  /** Saved workouts (#14), or `undefined` where this browser has no local store. */
  readonly workouts?: WorkoutPort | undefined;
  /**
   * The effort-history screen's reads (#67).
   *
   * Optional like every other port here: the accessibility suite renders every
   * route with none of them, and a view handed `undefined` says so in a
   * sentence rather than crashing the audit.
   */
  readonly efforts?: EffortPort | undefined;
  /**
   * The rider's instance's segments and leaderboards (#68), on the Segments
   * screen and each segment's own. `undefined` with no instance, and then
   * nothing about one renders.
   */
  readonly boards?: LeaderboardPort | undefined;
  /**
   * The settings screen's one write (#238).
   *
   * Optional like every other port here, and `undefined` renders an
   * explanation rather than a control that would forget what it was told —
   * `views/SettingsView.tsx` §`UNITS_NO_STORE`.
   */
  readonly settings?: UnitsPort | undefined;
  /**
   * The settings screen's other write: what the rider weighs (#325).
   *
   * A separate port from {@link settings} for the reason `athlete/store-port.ts`
   * gives — a display preference and an input to the physics are not the same
   * kind of thing — and optional like every other port here, so the
   * accessibility suite reaches the screen with or without it.
   */
  readonly athleteMass?: AthleteMassPort | undefined;
  /**
   * What the rider weighs, read from the athlete row at start-up (#325).
   *
   * ⚠️ **The initial value only**, exactly like {@link units}: the shell owns
   * the live value from here on, because the settings screen has to change what
   * the game rides at and a value that lived in `main.tsx` would need a reload
   * to take effect. `undefined` is the honest state for a rider who has never
   * entered one; `athlete/mass.ts` substitutes the default in the one place
   * that substitutes it, and it is not here.
   */
  readonly riderMass?: Kilograms | undefined;
  /**
   * The settings screen's write of the rider's kit colour (#623).
   *
   * A port of its own for the reason `athlete/kit-colour-port.ts` gives, and
   * optional like every other port here. Like the two above, the screen offers
   * no choice WITHOUT a port and says why (`views/SettingsView.tsx`
   * §`KIT_NO_STORE`) — the owner's ruling of 2026-09-28, which removed a
   * choice that lasted only for the visit.
   */
  readonly athleteKit?: AthleteKitColourPort | undefined;
  /**
   * The settings screen's write of the paint of the rider's bicycle (#5046),
   * with a port of its own and no choice without one, as the kit's.
   */
  readonly athleteBicycle?: AthleteBicyclePaintPort | undefined;
  /**
   * The settings screen's write of which rider is drawn (#2839). A port of its
   * own for the reason `athlete/rider-body-port.ts` gives, optional like every
   * other port here, and the choice is absent without one, as the kit's is.
   */
  readonly athleteRider?: AthleteRiderBodyPort | undefined;
  /**
   * The settings screen's read and write of the rider's words to mask (#839).
   * Optional like every other port here; without one the panel says there is
   * no store to keep a list in.
   */
  readonly maskedWords?: MaskedWordsPort | undefined;
  /**
   * The settings screen's read and write of the rider's sex and year of
   * birth, for a heart-rate calorie estimate (#2432). Optional like every
   * other port here.
   */
  readonly calorieInputs?: CalorieInputsPort | undefined;
  /**
   * The rider's goals, ride notes and documents for the ride analysis (#836)
   * — `rider-text/rider-text-port.ts`. Optional like every other port here;
   * without one each box says there is no store to keep it in.
   */
  readonly riderText?: RiderTextPort | undefined;
  /**
   * The rider's typed workout goals (#1237) — `workout-goals/workout-goals-port.ts`.
   * Optional like every other port here; without one the panel says there is
   * no store to keep them in.
   */
  readonly workoutGoals?: WorkoutGoalsPort | undefined;
  /**
   * The Connect screen's port (#777) — `instance/instance-port.ts`
   * §`createInstancePort`, built in `main.tsx` and nowhere else. Without one
   * the screen says this platform cannot connect.
   */
  readonly instance?: InstancePort | undefined;
  /**
   * The statements of reasons about this rider's account (#910) —
   * `instance/statements-port.ts` §`createStatementsPort`, built in
   * `main.tsx` and nowhere else.
   */
  readonly statements?: StatementsPort | undefined;
  /**
   * The riders this rider blocked (#1529) — `instance/blocks-port.ts`
   * §`createBlocksPort`, built in `main.tsx` and nowhere else.
   */
  readonly blocks?: BlocksPort | undefined;
  /**
   * The Moderation screen's port (#955) — `instance/moderation-port.ts`
   * §`createModerationPort`, built in `main.tsx` and nowhere else. The
   * Instance screen asks it whether to link to Moderation at all.
   */
  readonly moderation?: ModerationPort | undefined;
  /**
   * The Operate area's port (#2603) — `instance/operate-port.ts`
   * §`createOperatePort`, built in `main.tsx` and nowhere else. The Instance
   * screen asks it whether to link to Operate at all.
   */
  readonly operate?: OperatePort | undefined;
  /**
   * Sync with the instance (#1195) — `instance/sync-port.ts`
   * §`createSyncPort`, built in `main.tsx` and nowhere else. The Instance
   * screen draws its panel only once connected, and offers it only with a card.
   */
  readonly sync?: SyncPort | undefined;
  /**
   * The rider's kit colour, read from the athlete row at start-up (#623).
   *
   * ⚠️ **The initial value only**, exactly like {@link riderMass}, and passed
   * on undefaulted: `game/bicycle.ts` §`riderKitFor` is the one place a
   * missing or unrecognised one becomes the house kit.
   */
  readonly kitColour?: KitColour | undefined;
  /**
   * The paint of the rider's bicycle, read from the athlete row at start-up
   * (#5046). The initial value only, and undefaulted, for {@link kitColour}'s
   * reason: `game/realistic-assets.ts` §`bicycleSchemeFor` is the one place a
   * missing one becomes the default.
   */
  readonly bicyclePaint?: BicyclePaint | undefined;
  /**
   * Which rider is drawn, read from the athlete row at start-up (#2839). The
   * initial value only, and undefaulted, for {@link kitColour}'s reason:
   * `game/rider-body.ts` §`riderBodyFor` is the one place a missing one
   * becomes the default.
   */
  readonly riderBody?: RiderBody | undefined;
  /**
   * Which units this client starts in, read from the athlete row at start-up.
   *
   * ⚠️ **The initial value only.** The shell owns the live value from here on,
   * because the settings screen has to change what every other screen renders
   * and a value that lived in `main.tsx` would need a reload to take effect —
   * which is a preference that appears not to work. `main.tsx` reads the row
   * once, before anything renders, so the first paint is already in the
   * rider's units rather than flickering from metric.
   */
  readonly units?: UnitSystem | undefined;
}

/**
 * The view a match selects.
 *
 * One object parameter rather than a growing positional list: #50 made this the
 * sixth thing the shell has to hand down, and six positional arguments of which
 * four are `X | undefined` is a signature where a transposition typechecks.
 *
 * No `default` case, deliberately. The switch is exhaustive over `RouteId` and
 * TypeScript proves it: a route added to the table with no case here fails the
 * build with "function lacks ending return statement", which is how this
 * function stays in step with `routes.ts` without anyone remembering.
 */
function viewFor(
  match: RouteMatch,
  props: AppShellProps,
  units: UnitSystem,
  onUnitsChange: (units: UnitSystem) => void,
  riderMass: Kilograms | undefined,
  onMassChange: (mass: Kilograms | undefined) => void,
  onImmersive: (immersive: boolean) => void,
  kit: {
    readonly colour: KitColour | undefined;
    readonly onChange: (colour: KitColour | undefined) => void;
    /** #2839: which rider is drawn, live, and its setter — the colour's shape. */
    readonly body: RiderBody | undefined;
    readonly onBodyChange: (body: RiderBody | undefined) => void;
    /** #5046: the paint of the rider's bicycle, live, and its setter. */
    readonly paint: BicyclePaint | undefined;
    readonly onPaintChange: (paint: BicyclePaint | undefined) => void;
  },
  onLevelChosen: (chosen: boolean) => void,
  onDeliverySetup: (focused: boolean) => void,
  onEventName: (name: string | undefined) => void,
): JSX.Element {
  switch (match.route.id) {
    case 'home':
      return (
        <HomeView
          analysis={props.analysis}
          controller={props.rideController}
          routes={props.routes}
          now={props.homeNow}
          battery={props.battery}
          browserCopy={
            inBrowserCopy() ? { bluetooth: props.capabilities.bluetooth !== undefined } : undefined
          }
        />
      );
    case 'ride':
      return (
        <RideView
          controller={props.rideController}
          workouts={props.workouts}
          analysis={props.analysis}
          // #2306: a tailored built-in to ride, from the address.
          query={match.query}
          // #3830: the app's screen lock, the game's too, held for the ride.
          screenLock={props.screenLock}
          // #5064: *Send to Strava* on the card a saved ride shows.
          sendRide={props.sendRide}
          // #551: the side camera's line, its Stop, and its link going said.
          {...(props.sidePairing === undefined ? {} : { sidePairing: props.sidePairing })}
        />
      );
    case 'activities':
      return (
        <ActivitiesView
          library={props.library}
          selected={match.parameter}
          nativeShell={props.nativeShell}
          instance={props.instance}
          sendRide={props.sendRide}
          // #1439: the chosen ride's page is drawn in the detail pane, so it
          // reads what `#/activities/<id>` reads.
          detail={props.detail}
          map={props.map}
          basemap={props.basemap}
          instanceWriteUp={props.instanceAnalysis}
          riderText={props.riderText}
          analysis={props.analysis}
          // #1063: the chosen ride's side-camera snapshots, closed until opened.
          {...(props.rideSnapshots === undefined ? {} : { snapshots: props.rideSnapshots })}
        />
      );
    case 'activity-detail':
      return (
        <ActivityDetailView
          port={props.detail}
          activityId={match.parameter}
          // #4009: the page's own *Delete*, through the library's port, and
          // what its dialog says about an instance.
          library={props.library}
          instance={props.instance}
          sendRide={props.sendRide}
          map={props.map}
          basemap={props.basemap}
          instanceWriteUp={props.instanceAnalysis}
          riderText={props.riderText}
          analysis={props.analysis}
          // #1063: the ride's side-camera snapshots, closed until opened.
          {...(props.rideSnapshots === undefined ? {} : { snapshots: props.rideSnapshots })}
        />
      );
    case 'analysis':
      return <AnalysisView port={props.analysis} />;
    case 'segments':
      return <SegmentsView port={props.segments} match={props.match} boards={props.boards} />;
    case 'routes':
      return (
        <RoutesView
          port={props.routes}
          save={props.transfer?.save}
          selected={match.parameter}
          // #2003: a chosen route is drawn on the map a ride's page draws.
          map={props.map}
          basemap={props.basemap}
        />
      );
    case 'route-builder':
      return (
        <RouteBuilderView
          provider={props.routing}
          // #2013: with no engine, the drawn line's heights from the terrain archive.
          heights={props.heights}
          // #2006: drawn on the map a saved route's page draws, and saved
          // into the same routes.
          map={props.map}
          basemap={props.basemap}
          routes={props.routes}
          // #3184: a new route opens where the rider rides, read on the device.
          ridingPlace={props.ridingPlace}
        />
      );
    case 'open-world':
      return (
        <OpenWorldStartView
          port={props.openWorld}
          // #2889: the route planner's map, with one pin on it.
          map={props.map}
          basemap={props.basemap}
        />
      );
    case 'route-editor':
      return (
        <RouteEditorView
          // #2007: a saved route's line, kept, with one stretch at a time redrawn.
          routes={props.routes}
          selected={match.parameter}
          provider={props.routing}
          heights={props.heights}
          map={props.map}
          basemap={props.basemap}
        />
      );
    case 'workouts':
      return (
        <WorkoutsView
          port={props.workouts}
          save={props.transfer?.save}
          selected={match.parameter}
          // #2304: the built-in list's filter, from the address.
          query={match.query}
          // #2305: the rider's thresholds, for a tailored built-in in watts.
          analysis={props.analysis}
        />
      );
    case 'find-threshold':
      // #3683: the answers are the address; the rider's threshold and rides are read.
      return (
        <FindThresholdView
          analysis={props.analysis}
          query={match.query}
          // #3686: whether the paired trainer can ride the 20-minute test.
          trainer={props.rideController?.getSnapshot().trainer}
        />
      );
    case 'game':
      return (
        <GameView
          port={props.game}
          {...(props.gameTrainer === undefined ? {} : { trainer: props.gameTrainer })}
          renderer={props.gameRenderer}
          screenLock={props.screenLock}
          // ⚠️ The **live** value rather than `props.riderMass`, so a rider who
          // sets their weight and then opens the game is ridden at it without a
          // reload. `GameViewProps.riderMass` says why this is threaded rather
          // than read from the store.
          riderMass={riderMass}
          // #623: the live value, for `riderMass`' reason above.
          kitColour={kit.colour}
          // #2839: the live value likewise.
          riderBody={kit.body}
          // #5046: and the bicycle's paint.
          bicyclePaint={kit.paint}
          // #423. A ride takes the screen over; this is how the shell hears.
          onImmersive={onImmersive}
          // #2362: a built-in level's card chosen, for the line under the title.
          onLevelChosen={onLevelChosen}
          // #2579: Delivery's own setup, for the page's title.
          onDeliverySetup={onDeliverySetup}
          // #382. The quality ladder's fifth figure reaches the camera through
          // here and nowhere else — `game/quality.ts` §`QualitySettings.capture`.
          {...(props.camera === undefined ? {} : { camera: props.camera })}
          // #1827. The steering controller paired on Devices; a Delivery
          // round's HUD reads it, through the game's controller port.
          {...(props.steering === undefined ? {} : { controller: props.steering })}
          // #551. The side camera's line on the HUD, its Stop, and its link
          // going said through the HUD's one region.
          {...(props.sidePairing === undefined ? {} : { sidePairing: props.sidePairing })}
          // #782, #783: other real riders, over the instance.
          {...(props.room === undefined ? {} : { room: props.room })}
          {...(props.roomId === undefined ? {} : { roomId: props.roomId })}
          {...(props.madeTheRoom === undefined ? {} : { madeTheRoom: props.madeTheRoom })}
          {...(props.rooms === undefined ? {} : { rooms: props.rooms })}
          {...(props.tactics === undefined ? {} : { tactics: props.tactics })}
          // #5060: said on the HUD when a ride has the screen.
          {...(props.mapNotice === undefined ? {} : { mapNotice: props.mapNotice })}
        />
      );
    case 'games':
      // #2292: a card for each game, the lap race's reading the rider's loops.
      return <GamesView port={props.game} />;
    case 'delivery-courses':
      return <GameCoursesView mode="delivery" port={props.game} />;
    case 'lap-race-courses':
      return <GameCoursesView mode="lap-race" port={props.game} />;
    case 'segment-detail':
      return (
        <SegmentDetailView port={props.efforts} segment={match.parameter} boards={props.boards} />
      );
    case 'camera':
      return (
        <CameraView
          {...(props.camera === undefined ? {} : { controller: props.camera })}
          {...(props.sidePairing === undefined ? {} : { sidePairing: props.sidePairing })}
          // #1063: where Save snapshot holds a picture for its ride.
          {...(props.sideSnapshots === undefined ? {} : { sideSnapshots: props.sideSnapshots })}
          // #1106: the rider's instance, for the side camera's pictures.
          {...(props.sidePictures === undefined ? {} : { sidePictures: props.sidePictures })}
        />
      );
    case 'side-camera':
      // #528, #529. The link comes from pairing on this screen; `link` is
      // the browser gate's way in and `main.tsx` supplies none.
      return (
        <SideCameraView
          {...(props.camera === undefined ? {} : { controller: props.camera })}
          {...(props.sideCameraLink === undefined ? {} : { link: props.sideCameraLink })}
          {...(props.sidePairing === undefined ? {} : { pairing: props.sidePairing })}
          // #423's mechanism: while the phone films, the sign has the screen.
          onImmersive={onImmersive}
        />
      );
    case 'devices':
      return (
        <DevicesView
          capabilities={props.capabilities}
          {...(props.shell === undefined ? {} : { shell: props.shell })}
          {...(props.signal === undefined ? {} : { signal: props.signal })}
          {...(props.listChooser === true ? { listChooser: true } : {})}
          {...(props.bluetoothAsk === undefined ? {} : { bluetoothAsk: props.bluetoothAsk })}
          {...(props.systemSettings === undefined ? {} : { settings: props.systemSettings })}
          {...(props.steering === undefined ? {} : { steering: props.steering })}
          // #659: pairing lives on Devices, through the controller the Ride
          // screen reads — mounted above this router, so what is paired here is
          // what Ride shows.
          controller={props.rideController}
        />
      );
    case 'transfer':
      return (
        <TransferView
          // #3648: the chosen job, from `#/transfer/selected/<job>`.
          selection={match.parameter}
          // #4009: `?ride=<id>`, the ride a ride's own *Export* opens on.
          query={match.query}
          port={props.transfer}
          // ⚠️ An erase takes the unit preference with everything else — it is
          // athlete data (ADR 0020 D-2). Without this the shell goes on
          // rendering miles over a row that no longer says so, until a reload.
          // `DEFAULT_UNIT_SYSTEM` is substituted here because this is the one
          // place in the client that substitutes it.
          onUnitsReset={(next) => {
            onUnitsChange(next ?? DEFAULT_UNIT_SYSTEM);
          }}
          // ⚠️ #325, and the same argument one field along: an erase takes the
          // recorded mass with everything else, and the recreated row carries
          // none. Without this the game would go on riding at the old weight
          // over a row that no longer says so, until a reload.
          //
          // Handed straight through rather than wrapped, unlike its neighbour:
          // there is **no default to substitute** here. `undefined` is what the
          // row says, and `athlete/mass.ts` is the one place in this client that
          // answers what to ride instead.
          onMassReset={onMassChange}
          // #623, the same argument again: the recreated row carries no kit
          // colour, and `undefined` is what the game should then be told.
          onKitColourReset={kit.onChange}
          // #5046, and no chosen paint.
          onBicyclePaintReset={kit.onPaintChange}
          // #2839, the same again: a recreated row carries no chosen rider.
          onRiderBodyReset={kit.onBodyChange}
        />
      );
    case 'settings':
      return (
        <SettingsView
          // #3642: the chosen group, from `#/settings/selected/<group>`.
          selection={match.parameter}
          port={props.settings}
          units={units}
          onUnitsChange={onUnitsChange}
          mass={props.athleteMass}
          riderMass={riderMass}
          onRiderMassChange={onMassChange}
          {...(props.athleteKit === undefined ? {} : { kit: props.athleteKit })}
          kitColour={kit.colour}
          onKitColourChange={kit.onChange}
          {...(props.athleteBicycle === undefined ? {} : { bicycle: props.athleteBicycle })}
          bicyclePaint={kit.paint}
          onBicyclePaintChange={kit.onPaintChange}
          {...(props.athleteRider === undefined ? {} : { rider: props.athleteRider })}
          riderBody={kit.body}
          onRiderBodyChange={kit.onBodyChange}
          {...(props.storage === undefined ? {} : { storage: props.storage })}
          basemap={props.basemap}
          terrain={props.terrain}
          routingGraph={props.routingGraph}
          maskedWords={props.maskedWords}
          calorieInputs={props.calorieInputs}
          riderText={props.riderText}
          workoutGoals={props.workoutGoals}
          soundOutput={props.soundOutput}
          // #2756: the Instance line says whether this device is connected.
          instance={props.instance}
        />
      );
    case 'about':
      return <AboutView instance={props.instance} nativeShell={props.nativeShell} />;
    case 'instance':
      return (
        <InstanceView
          // #3650: the chosen section, from `#/settings/instance/selected/<section>`.
          selection={match.parameter}
          port={props.instance}
          moderation={props.moderation}
          operate={props.operate}
          sync={props.sync}
          hostedSettings={props.hostedSettings}
          statements={props.statements}
          blocks={props.blocks}
          // #2785: the instance card's scanner reads with the same camera.
          camera={props.camera}
        />
      );
    case 'moderation':
      return (
        <ModerationView
          port={props.moderation}
          // #2605: the section Operate's Accounts opened it at, from the address.
          section={moderationSectionFromQuery(match.query)}
        />
      );
    case 'operate':
      return <OperateView port={props.operate} />;
    case 'more':
      return <MoreView instance={props.instance} />;
    case 'credits':
      // No props: the manifest is built into the bundle, so this is the one
      // view in the shell that needs nothing passed down. `CreditsView.tsx`
      // says why it is a build-time import rather than a port.
      return <CreditsView />;
    case 'upcoming':
      return <UpcomingView port={props.events} />;
    case 'upcoming-event':
      return (
        <UpcomingEventView
          port={props.events}
          eventId={match.parameter ?? ''}
          onName={onEventName}
        />
      );
    case 'not-found':
      return <NotFoundView />;
  }
}

/** Each hidden feature's ports, by the feature they belong to. */
const FEATURE_PORTS: Readonly<Record<keyof Offered, readonly (keyof AppShellProps)[]>> = {
  sideCamera: [
    'camera',
    'sideCameraLink',
    'sidePairing',
    'sideSnapshots',
    'rideSnapshots',
    'sidePictures',
  ],
  instance: [
    'instance',
    'statements',
    'blocks',
    'moderation',
    'operate',
    'sync',
    'hostedSettings',
    'instanceAnalysis',
    'boards',
    'room',
    'roomId',
    'madeTheRoom',
    'rooms',
    'events',
    'upcomingShown',
    'tactics',
    'sidePictures',
  ],
};

/**
 * The shell's props with every port of a feature this platform does not offer
 * dropped — #1780, `offered.ts`. Dropped HERE, before any view or effect sees
 * them, so a hidden feature has nothing to start, draw or send with: each view
 * handed `undefined` renders the state it renders on a platform with no such
 * port, and the views that would still point at the feature read `useOffered`.
 */
export function withoutUnoffered(props: AppShellProps, offered: Offered): AppShellProps {
  const hidden = (Object.keys(FEATURE_PORTS) as (keyof Offered)[]).filter(
    (feature) => !offered[feature],
  );
  if (hidden.length === 0) return props;
  const shown: Partial<Record<keyof AppShellProps, unknown>> = { ...props };
  for (const feature of hidden) {
    for (const port of FEATURE_PORTS[feature]) delete shown[port];
  }
  return shown as AppShellProps;
}

/**
 * A hidden feature's route, opened directly — #1780. Nothing in the app links
 * to it on a platform that hides it, so only an address reaches it; the line
 * under the title says it is not here yet, and this is the way back to the
 * menu it would have been on.
 */
function NotOfferedView(): JSX.Element {
  return (
    <p>
      <a href={hrefFor(MORE_ROUTE)}>Go to {MORE_ROUTE.title}</a>
    </p>
  );
}

export function AppShell(shellProps: AppShellProps): JSX.Element {
  // #1780: what this platform offers, and the props with the rest dropped.
  const offered = offeredOn(shellProps.shellKind);
  const props = withoutUnoffered(shellProps, offered);
  // #423, and described at length below. Declared before the router because
  // #945 asks it, per navigation, whether the navigation may animate.
  const [immersive, setImmersive] = useState(false);
  /**
   * Whether the trainer game's setup has a built-in Delivery level's card
   * chosen — #2362, round 4 of PR #2378's review: the line under the title
   * follows the chosen card, never the address, which stays on the level
   * when the rider picks a saved route. Told by `GameViewProps.onLevelChosen`.
   */
  const [levelChosen, setLevelChosen] = useState(false);
  /**
   * Whether the trainer game's setup is Delivery's own — #2579: opened from
   * Delivery's course picker, the page is titled as Delivery's
   * ({@link DELIVERY_SETUP_TITLE}). Told by `GameViewProps.onDeliverySetup`.
   */
  const [deliverySetup, setDeliverySetup] = useState(false);
  /** The planned ride on the page, by the name the instance gives it (#5132): the page's title. */
  const [eventName, setEventName] = useState<string | undefined>(undefined);
  // #2349's review, B2: a browser Back or a typed address under a ride on the
  // game's stage is asked about first (`ride-leave.ts`).
  const [rideLeaves] = useState(rideLeave);
  const match = useRoute(
    (from, to) => mayAnimateBetween(from, to, immersive),
    props.routeUpdates,
    rideLeaves,
  );
  // #1780: a hidden feature's route keeps its title and says it is not here yet.
  const offeredHere = routeOffered(match.route.id, offered);
  const route: RouteDefinition = offeredHere
    ? match.route.id === MORE_ROUTE.id
      ? { ...match.route, summary: moreSummary(offered) }
      : match.route
    : { ...match.route, summary: notOfferedText(), help: undefined, notes: undefined };
  // ⚠️ Seeded from the prop and then owned here. See `AppShellProps.units`.
  const [units, setUnits] = useState<UnitSystem>(props.units ?? DEFAULT_UNIT_SYSTEM);
  // ⚠️ Seeded from the prop and then owned here, like `units` — and **not**
  // defaulted here, unlike `units`. `DEFAULT_UNIT_SYSTEM` is substituted at this
  // line because the shell is the one place that substitutes it; the mass
  // default belongs to `athlete/mass.ts`, so what the shell holds is the honest
  // `undefined`. See `AppShellProps.riderMass`.
  const [riderMass, setRiderMass] = useState<Kilograms | undefined>(props.riderMass);
  // #623. Seeded from the prop and then owned here, undefaulted, like the mass.
  const [kitColour, setKitColour] = useState<KitColour | undefined>(props.kitColour);
  // #5046. The bicycle's paint: seeded from the prop and owned here likewise.
  const [bicyclePaint, setBicyclePaint] = useState<BicyclePaint | undefined>(props.bicyclePaint);
  // #2839. Which rider is drawn: seeded from the prop and owned here likewise.
  const [riderBody, setRiderBody] = useState<RiderBody | undefined>(props.riderBody);
  /**
   * Whether a ride has the screen — #423.
   *
   * While it does, the world is full-bleed and everything that frames a *page*
   * is **not rendered**: the skip link, the update offer, the header and its
   * navigation, the route's summary, the footer. `GameViewProps.onImmersive`
   * records why they are absent rather than hidden, and how a rider leaves.
   *
   * ⚠️ **Three things are deliberately still here**, and each is a way this
   * could have been got wrong:
   *
   * - **`RideSession`.** It is above the router so that a recording and a
   *   workout outlive whichever page is on screen, and "no page chrome" is the
   *   most page-shaped state there is. Its clock and its unload guard run on.
   * - **`main` and its `h1`.** `main` is labelled by the `h1`, and a landmark
   *   whose label has gone is a landmark a screen reader announces as nothing.
   *   The heading stays in the document and leaves the *screen* — the same
   *   `oyl-visually-hidden` the rest of this client uses, which removes no
   *   control from the tab order because a heading was never in it.
   * - **The route.** The hash does not change, so a reload mid-ride lands on
   *   the game's picker rather than on a stage with no ride behind it.
   *
   * ⚠️ **State here rather than a class the stylesheet reads with `:has()`.**
   * That would be less code, and it would hide the header with CSS — which is
   * the one thing docs/agents/accessibility.md §4e says makes the accessibility suite wrong rather
   * than the control safe.
   *
   * ⚠️ Declared at the top of this component since #945 (the router asks it),
   * and this note stays here beside what it describes.
   */
  const mainRef = useRef<HTMLElement>(null);
  const previousRouteId = useRef<string | null>(null);

  // #1512: Android's back, inside the shell. Read at each press: a ride on —
  // recording, paused, or the game's stage with the screen — consumes it.
  // #2349: and hands it to the ride screen on show, whose end-of-ride
  // question it opens or answers with *Keep riding* (`ride-back.ts`).
  const [rideBackPresses] = useState(rideBack);
  // #1755: never in the iOS app, which has no `MainActivity` to call it.
  useAndroidBack(
    props.nativeShell === true && props.shellKind !== 'ios',
    () => {
      const phase = props.rideController?.getSnapshot().phase;
      return {
        routeId: route.id,
        rideOn: immersive || (phase !== undefined && rideInProgress(phase)),
      };
    },
    () => {
      rideBackPresses.press();
    },
  );

  // #2073: the header asks whether the rider's own player is playing only
  // where its controls may show, so never on a ride route or while a ride has
  // the screen, where the ride's own cues would read as the rider's music.
  const upcoming = useUpcomingShown(
    props.upcomingShown,
    navGroupOf(match) === 'ride' && !immersive,
    route.id,
  );

  const otherPlayer = props.otherPlayer;
  const otherPlayerMayShow = !immersive && !isRideRoute(route.id);
  useEffect(() => {
    if (otherPlayer === undefined || !otherPlayerMayShow) return undefined;
    return otherPlayer.watch();
  }, [otherPlayer, otherPlayerMayShow]);

  /*
   * ⚠️ LAYOUT effects, the focus move and the title both, since #945's
   * review. Under a view transition React runs passive effects only once the
   * fade has FINISHED, so as `useEffect`s these left keyboard focus on the old
   * route's control, and the old title for a screen reader to announce, for
   * the whole 200 ms. A layout effect runs in the commit itself — inside the
   * transition's update, as soon as the new DOM is in place.
   * `motion.browser.spec.ts` §"focus and the title move in the commit that
   * changes the route" goes red with either one passive again.
   */
  /*
   * #4011: `preventScroll`. A bare `focus()` scrolls `main` into view, and on
   * a phone that put every page 53 px down on arrival, its section row and
   * part of the header above the screen. The focus move — what a screen
   * reader announces — is unchanged; the skip link below is the one place
   * that scrolls to `main`, because there the rider asked for it.
   * `shell.browser.spec.ts` §"#4011" reads every tabbed page's scroll.
   */
  useLayoutEffect(() => {
    if (previousRouteId.current !== null && previousRouteId.current !== route.id) {
      mainRef.current?.focus({ preventScroll: true });
    }
    previousRouteId.current = route.id;
  }, [route.id]);

  useLayoutEffect(() => {
    // The document title is the first thing a screen reader announces after a
    // page change and the only thing a tab strip shows, so it moves with the
    // route rather than staying on whatever index.html said.
    document.title = `${route.title} — ${APP_NAME}`;
  }, [route.title]);

  /*
   * The jump the link's `#main` would make natively, plus the focus move
   * (#726). `focus()` alone scrolls only "if needed", and a `main` taller than
   * the viewport that still reaches into it is never needed: from the end of
   * a long page the skip link used to leave the `h1` thousands of pixels
   * above the screen. It was never seen because Tab to the link scrolls to the
   * top first, and #731's review found the browser gate measured that scroll
   * rather than this one. `scrollIntoView` honours `.oyl-main`'s
   * `scroll-margin-top`, so the status bar and a sticky header are cleared.
   */
  function skipToContent(event: MouseEvent<HTMLAnchorElement>): void {
    event.preventDefault();
    const main = mainRef.current;
    if (main === null) return;
    main.focus({ preventScroll: true });
    main.scrollIntoView({ block: 'start' });
  }

  /*
   * #946: every press in the shell, in the bubbling phase — so a control's own
   * handler has already run (the Settings switch has saved the rider's choice)
   * — handed to the menus' sounds, which decide everything. A `click` only:
   * hover, focus and a hash changed by hand are not presses and never reach
   * here. The phase is read at the press, not subscribed to.
   */
  function pressed(event: MouseEvent<HTMLDivElement>): void {
    const snapshot = props.rideController?.getSnapshot();
    const context = {
      immersive,
      routeId: route.id,
      ridePhase: snapshot?.phase,
      workoutRunning: workoutRunning(snapshot?.workout),
    };
    props.menuSounds?.press(event.target, context);
    // #2058: the same press, and the only thing that can start the music.
    props.menuMusic?.press(event.target, context);
  }

  /*
   * #2058: the music is told whenever it may have to stop or may carry on — a
   * new route, the stage taking or giving back the screen, the ride
   * controller's phase moving, the page hidden or shown. None of these is a
   * press, so none can start it (`menu-music.ts` §"Only from the rider's first
   * press"), except in the Android app, whose shell lets the first visible
   * menu route start it (#2357). That runs here, after the header — and its
   * mute — has rendered.
   */
  const menuMusic = props.menuMusic;
  const rideController = props.rideController;
  useEffect(() => {
    if (menuMusic === undefined) return undefined;
    const tell = (): void => {
      const snapshot = rideController?.getSnapshot();
      menuMusic.update({
        immersive,
        routeId: route.id,
        ridePhase: snapshot?.phase,
        workoutRunning: workoutRunning(snapshot?.workout),
      });
    };
    tell();
    const unsubscribe = rideController?.subscribe(tell);
    document.addEventListener('visibilitychange', tell);
    return () => {
      unsubscribe?.();
      document.removeEventListener('visibilitychange', tell);
    };
  }, [menuMusic, rideController, immersive, route.id]);

  const view = (
    // #1072's review (N5): a view deciding about motion of its own reads
    // whether a ride has the screen here (`route-motion.ts` §`mayCarryOn`).
    // #1780: what this platform offers, for a view that would point at a hidden feature.
    <OfferedContext value={offered}>
      <RideHasTheScreen value={immersive}>
        <RideBackContext value={rideBackPresses}>
          <RideLeaveContext value={rideLeaves}>
            <ViewBoundary key={route.id}>
              <Suspense fallback={<ViewLoading />}>
                {!offeredHere ? (
                  <NotOfferedView />
                ) : (
                  viewFor(
                    match,
                    props,
                    units,
                    setUnits,
                    riderMass,
                    setRiderMass,
                    setImmersive,
                    {
                      colour: kitColour,
                      onChange: setKitColour,
                      body: riderBody,
                      onBodyChange: setRiderBody,
                      paint: bicyclePaint,
                      onPaintChange: setBicyclePaint,
                    },
                    setLevelChosen,
                    setDeliverySetup,
                    setEventName,
                  )
                )}
              </Suspense>
            </ViewBoundary>
          </RideLeaveContext>
        </RideBackContext>
      </RideHasTheScreen>
    </OfferedContext>
  );

  return (
    <UnitsProvider units={units}>
      {/* The listener is not an interaction of its own: it only answers the
          controls inside it with a sound (#946). */}
      <div className="oyl-shell" onClick={pressed}>
        {/*
        Outside `main`, and deliberately: a recording belongs to the app and not
        to whichever page is on screen. Mounted inside `viewFor` — as it was
        until #49's review — a route change unmounts the ride's clock and its
        unload guard, which stops the recorder checkpointing and lets the tab
        close without asking. It renders nothing. See `ride/RideSession.tsx`.
      */}
        {props.rideController === undefined ? null : (
          <RideSession controller={props.rideController} />
        )}

        {/*
          ⚠️ **Rendered whatever else is on screen, including mid-ride** — it is
          NOT behind the `immersive` check every other piece of chrome is behind
          (#423), and that is ADR 0029 D-5 rather than an oversight: the
          indicator is *"the one thing in the room that tells somebody walking
          in that a camera is running"*, and a ride is exactly when one is. It
          renders `null` unless a camera is actually live, so it costs an absent
          element the rest of the time. `camera/indicator.tsx` records what
          "cannot be hidden by a scrolled page or an overlay" means and where it
          is measured.
        */}
        <CameraIndicator {...(props.camera === undefined ? {} : { controller: props.camera })} />

        {/* #423: nothing to skip past while a ride has the screen. @see immersive */}
        {immersive ? null : (
          <a className="oyl-skip-link" href={`#${MAIN_ID}`} onClick={skipToContent}>
            Skip to main content
          </a>
        )}

        {/*
          Between the skip link and the header, so that a rider who skips to
          content is not sent past it — and outside `main`, because an update
          belongs to the app rather than to whichever page is on screen, the
          same reasoning `RideSession` above carries. It renders `null` unless
          something is actually waiting.
        */}
        {/*
          ⚠️ #423: not offered mid-ride, and not lost either. Applying an update
          reloads the page, which ends the ride — and the offer is state the
          *watcher* holds rather than state this component does, so it is back
          the moment the ride is over.
        */}
        {props.update === undefined || immersive ? null : <UpdateOffer watcher={props.update} />}
        {/* #5060: a ride's HUD says it instead, when a ride has the screen. */}
        {props.mapNotice === undefined || immersive ? null : (
          <MapHostNotice notice={props.mapNotice} />
        )}

        {/*
          #671: the header is the wordmark and, since #2056, the one-press
          mute on a menu route, and since #2073 the rider's own music player's
          controls once other audio was seen, on a menu route inside the
          Android shell — nothing else. The navigation is
          its own landmark beside it rather than inside it — a bar or a rail
          since #427, so it was never in the header's box on any screen but the
          shortest, where it made the header 191 px of 256.

          ⚠️ The label is what keeps the app's name available to assistive
          technology below the rail breakpoint, where `theme.css` folds the
          wordmark off the screen. It is the same string as the wordmark and
          the document title's suffix. Since #965 the wordmark is the owner's
          picture (`brand/Brand.tsx`), and the name is still text beside it.
        */}
        {immersive ? null : (
          <header className="oyl-header" aria-label={APP_NAME}>
            <p className="oyl-wordmark">
              <Wordmark text={APP_NAME} />
            </p>
            {/*
              #2056: the one-press mute, on every menu route — WCAG 2.2 SC
              1.4.2 for the music that plays there (`HeaderMute.tsx`). Not on a
              ride route, whose own sound controls stay as they are.
            */}
            {isRideRoute(route.id) ? null : <HeaderMute output={props.soundOutput} />}
            {/*
              #2073, owner ruling 2 of 2026-11-05: never on a ride route, whose
              controls have their own rules (`design/ride-time-controls.ts`).
              After the mute, which stays first in the tab order (#2056).
            */}
            {otherPlayer === undefined || !otherPlayerMayShow ? null : (
              <OtherPlayerControls player={otherPlayer} />
            )}
          </header>
        )}

        {immersive ? null : (
          <PrimaryNav route={route} group={navGroupOf(match)} offered={offered} />
        )}

        {immersive ? null : (
          <SectionNav
            route={route}
            group={navGroupOf(match)}
            offered={offered}
            upcoming={upcoming}
          />
        )}

        <main
          id={MAIN_ID}
          // `oyl-main--<layout>` is #422: which routes are prose and which are
          // instruments. `routes.ts` §`RouteLayout` is where that is decided.
          className={`oyl-main oyl-main--${route.layout}`}
          ref={mainRef}
          tabIndex={-1}
          aria-labelledby={VIEW_TITLE_ID}
        >
          {/*
            #2065: the title block — the `h1`, the line under it and the
            screen's ⓘ in one box, which `theme.css` §"THE TITLE BLOCK" lays
            out as a row that wraps: the line sits beside the title where it
            fits and under it where it does not. The `h1` is still `main`'s
            first heading, `.oyl-view-head > h1 + p` is still the line under
            it, and the order is still title, line, help. No class while a
            ride has the screen (#423): the box then holds only the hidden
            title and takes no room.
          */}
          <div className={immersive ? undefined : 'oyl-view-head'}>
            <h1 id={VIEW_TITLE_ID} className={immersive ? 'oyl-visually-hidden' : undefined}>
              {route.id === 'game' && deliverySetup
                ? DELIVERY_SETUP_TITLE
                : route.id === 'upcoming-event' && eventName !== undefined
                  ? eventName
                  : route.title}
            </h1>
            {immersive ? null : (
              <p className="oyl-muted">
                {/* #2362: a built-in level's card chosen in the setup is a Delivery round's, not a saved route's. */}
                {route.id === 'game' && levelChosen
                  ? LEVEL_GAME_SUMMARY
                  : route.id === 'game' && deliverySetup
                    ? DELIVERY_SETUP_SUMMARY
                    : route.summary}
              </p>
            )}
            {/*
              #3838, Owner decision D4: Workouts' threshold card, on the
              title's row — the way to Find your threshold with no filter
              chosen, and the rider's threshold. After the line, so the order
              is still title, line, help, and `h1 + p` is still the line.
            */}
            {immersive || route.id !== 'workouts' ? null : (
              <ThresholdCard analysis={props.analysis} />
            )}
            {/*
              #993: one line under the title, and the rest one press away.
              AFTER the line rather than inside the heading, so the `h1` is
              the title alone; `theme.css` §`.oyl-help` draws the ⓘ at the end
              of the title's row, and the panel opens under the row.
            */}
            {/* #2579: and none on Delivery's own setup: the trainer game's help is about pacers and ghosts. */}
            {immersive ||
            route.help === undefined ||
            (route.id === 'game' && deliverySetup) ? null : (
              <ScreenHelp title={route.title} paragraphs={route.help} />
            )}
          </div>
          {/*
            #674: a view in a lazy group is not in the entry chunk, so on its
            first visit it suspends and the fallback stands under the `h1` until
            it arrives. Keyed by route so a chunk that failed on one route does
            not keep the next route's page blank. Inside `main`, below the
            heading, so the focus the effect above puts on `main` survives the
            view replacing its fallback.
          */}
          {/*
            #945: the cross-fade between menu routes. Keyed by route, so a
            navigation is the old view leaving and the new one entering — each
            on `theme.css` §"THE ROUTE CROSS-FADE"'s short fade — and
            `update="none"`, so a lazy view's chunk arriving (a Suspense reveal
            inside the same route, which React animates too) is not a second
            fade — and so a ride view's chunk arriving after a navigation that
            was not animated is not a first one. ⚠️ A navigation to or from a
            ride route, or while a ride has the screen, is applied outside
            `startTransition` (`route-motion.ts` says why), and React animates
            no other update. #2054: the class is by which way the navigation
            goes (`route-motion.ts` §`ROUTE_TRANSITION_CLASS`), a slide into a
            page below and back out of it, the cross-fade otherwise.
          */}
          <ViewTransition
            key={route.id}
            enter={ROUTE_TRANSITION_CLASS}
            exit={ROUTE_TRANSITION_CLASS}
            update="none"
            default="none"
          >
            {view}
          </ViewTransition>
          {/*
            #993: the safety and privacy sentences that were the second half of
            the line under the title stay on the screen, below what a rider
            came to do. A list–detail route's are `ListDetail`'s to place:
            under the list at two panes, where below the view they took the
            height of both panes (`ListDetail.tsx` §`notes`).
          */}
          {immersive || route.notes === undefined || route.layout === 'list-detail' ? null : (
            <ScreenNotes notes={route.notes} />
          )}
        </main>

        {immersive ? null : (
          // #1442: "Your rides are kept on this device." was said here under
          // every screen, and several screens said their own version just
          // above it. Where rides are is said once, where it matters: the
          // Ride screen's note, History's line under its list and About
          // (`views/where-rides-are.ts`), and Instance's note.
          <footer className="oyl-footer">
            <p>On Your Left — free and open source.</p>
          </footer>
        )}
      </div>
    </UnitsProvider>
  );
}

/**
 * The primary destinations — #427. A bar on a compact width and a rail on a
 * wider one, which is `theme.css` §"NAVIGATION"'s decision, not this one's:
 * the markup is the same list either way, so a screen reader meets the same
 * five links in the same order whatever the window.
 *
 * ⚠️ **`aria-current` has two values here and the difference is load-bearing.**
 * `page` says "this link is the page you are on", and exactly one link on a
 * page may say it — `routes.a11y.test.tsx` counts them. A group's link is
 * the page only when the group IS one page (Routes); otherwise its page link
 * is in {@link SectionNav}, and the group's link says `true`: "the current
 * item of this set". Both are drawn with a visible shape as well as a colour.
 *
 * ## The indicator — #944
 *
 * The icon and the label sit inside ONE span, `.oyl-nav-indicator`, and on
 * the current destination that span is a filled pill (`accent`, with the
 * label and icon in `accentInk`) that no other destination has: a SHAPE, so
 * where you are is not told by colour alone (SC 1.4.1). Its layout is token
 * utilities (ADR 0042); its state — the fill, the larger icon, the forced
 * colours border — is `theme.css` §"NAVIGATION", because a state keyed on
 * `aria-current` is a rule a browser control can delete through the CSSOM.
 * The span is not `aria-hidden`: it holds the label, which names the link.
 *
 * ## The mark — #2066
 *
 * The app's own mark, its launcher icon, heads the RAIL on a tablet, so the
 * brand is where the eye starts on the column a rider steers by. It is
 * decoration and is hidden from assistive technology twice over (`alt=""`
 * and `aria-hidden`): the header's wordmark and its `aria-label` already name
 * the app once, and a second name would read it twice. `theme.css`
 * §"THE MARK" draws it only on a rail with the height to spare; whether a
 * phone's bar carries one is the owner's open question on #2030.
 */
function PrimaryNav({
  route,
  group: under,
  offered,
}: {
  readonly route: RouteDefinition;
  /** The group the rider is under: {@link navGroupOf}, not always the route's own. */
  readonly group: NavGroupId | undefined;
  /** #1780: what this platform offers; a hidden feature's page is in no group. */
  readonly offered: Offered;
}): JSX.Element {
  return (
    <nav aria-label="Primary" className="oyl-nav">
      <img
        className="oyl-nav-mark"
        src={`${import.meta.env.BASE_URL}${NAV_MARK_FILE}`}
        width={NAV_MARK_PIXELS}
        height={NAV_MARK_PIXELS}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <ul className="oyl-nav-list">
        {NAV_GROUPS.map((group) => {
          const destination = groupDestination(group.id);
          const pages = routesInGroup(group.id, offered);
          const here = under === group.id;
          // `page` where no section row will say which page this is: a group
          // of one, or the group's own menu page (#1429), which has none.
          const current = !here
            ? undefined
            : route.id === destination.id && (pages.length === 1 || !pages.includes(destination))
              ? 'page'
              : 'true';
          return (
            <li key={group.id}>
              <a className="oyl-nav-link" href={hrefFor(destination)} aria-current={current}>
                <span className="oyl-nav-indicator tw:flex tw:flex-col tw:items-center tw:px-xs tw:transition-colors">
                  <NavIcon name={group.icon} />
                  <span className="oyl-nav-label">{group.label}</span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Whether the Ride group's row has *Upcoming* in it — #5132, ADR 0128 D-2.5.
 *
 * ⚠️ **No is where it starts and where it goes back to.** A rider with no
 * instance, one whose instance plans no rides, and one who signed out since
 * are shown nothing. Asked again as the rider moves between the group's pages;
 * the port answers from memory for five minutes, so that is not a request
 * each time.
 */
function useUpcomingShown(
  ask: (() => Promise<boolean>) | undefined,
  inRide: boolean,
  page: string,
): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (ask === undefined || !inRide) return undefined;
    let here = true;
    ask().then(
      (answer) => {
        if (here) setShown(answer);
      },
      () => {
        if (here) setShown(false);
      },
    );
    return () => {
      here = false;
    };
  }, [ask, inRide, page]);
  return shown;
}

/**
 * The current group's pages, when it has more than one — #427's secondary
 * layer. Outside `main` and before it, so the skip link passes it and the `h1`
 * is still the first thing in the landmark; named for its group, so a landmark
 * list tells it apart from the primary one (`audit.ts`'s
 * `landmarks-are-distinguishable`).
 */
function SectionNav({
  route,
  group: under,
  offered,
  upcoming,
}: {
  readonly route: RouteDefinition;
  /** #5132: whether this rider's server plans group rides ({@link useUpcomingShown}). */
  readonly upcoming: boolean;
  /**
   * The group the rider is under ({@link navGroupOf}). #2292: a setup opened
   * from Games is under Games, a group of one page, so it has no Ride row.
   */
  readonly group: NavGroupId | undefined;
  /** #1780: as {@link PrimaryNav}'s. */
  readonly offered: Offered;
}): JSX.Element | null {
  if (under === undefined) {
    return null;
  }
  const group = NAV_GROUPS.find((each) => each.id === under);
  const pages =
    upcoming && under === UPCOMING_ROUTE.group
      ? [...routesInGroup(under, offered), UPCOMING_ROUTE]
      : routesInGroup(under, offered);
  // #1429: the group's menu page lists the same pages itself, with a line
  // each, so a row of them above it would be the list twice.
  const menu = route.id === groupDestination(under).id && !pages.includes(route);
  if (group === undefined || pages.length < 2 || menu) {
    return null;
  }
  return (
    <nav aria-label={`${group.label} pages`} className="oyl-subnav">
      <ul className="oyl-subnav-list">
        {pages.map((page) => (
          <li key={page.id}>
            <a
              className="oyl-subnav-link"
              href={hrefFor(page)}
              aria-current={
                page.id === route.id
                  ? 'page'
                  : // #5132: a planned ride's own page is one of Upcoming's.
                    page.id === 'upcoming' && route.id === 'upcoming-event'
                    ? 'true'
                    : undefined
              }
            >
              {page.navLabel}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
