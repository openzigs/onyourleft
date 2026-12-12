// SPDX-License-Identifier: AGPL-3.0-or-later

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import {
  createIndoorBikeDataProfile,
  createCyclingPowerProfile,
  createCyclingSpeedCadenceProfile,
  heartRateProfile,
  type GattProfile,
} from '@onyourleft/sensors/protocol';
import {
  createOpenBikeControlClient,
  createWebBluetoothTransport,
} from '@onyourleft/sensors/web-bluetooth';
import { metres, seconds, unixSeconds } from '@onyourleft/domain';
import {
  activityId,
  cameraFrameId,
  ensureDeviceSigningKey,
  lapId,
  openActivityStore,
  recordingSessionId,
  riderChoiceOf,
  routeId,
  webCryptoSha256,
  type AthleteRecord,
} from '@onyourleft/store';

import './design/theme.css';
import './design/tailwind.css';
import { themeEraser } from './design/theme-selection';
import {
  browserClock,
  createRideController,
  rideInProgress,
  type RideController,
} from './ride/controller';
import { openCapacitorTrainer, openWebBluetoothTrainer } from './ride/trainer';
import { createShellRideController, shellKeepAlive } from './ride/shell-ride-controller';
import { createShellSteeringController } from './ride/shell-steering-controller';
import {
  createSteeringController,
  STEERING_CONTROLLER_BUTTONS,
  type SteeringController,
} from './ride/steering-controller';
import {
  createTrainerTargetMemory,
  trainerTargetStorage,
  type TrainerTargetMemory,
} from './ride/trainer-target-memory';
import {
  createRememberedSensors,
  rememberedSensorStorage,
  transportSeed,
  type RememberedSensors,
} from './ride/remembered-sensors';
import { gameSensors } from './game/sensors';
import { fastestAttempt, ghostFromSpeed } from './game/ghost-source';
import { ownThresholdHeartRateFrom, ownThresholdPowerFrom } from './game/own-threshold';
import { bluetoothShell, isNativeShell, platformCapacitor, shellKind } from './support/capacitor';
import { documentInForeground, trainerForShell } from './ride/foreground-trainer';
import { platformServiceWorkerContainer, registerServiceWorker } from './offline/register';
import {
  createUpdateWatcher,
  platformControllerChanges,
  type UpdateWatcher,
} from './offline/update';
import { AppShell, VIEW_GROUPS } from './shell/AppShell';
import { createMenuSounds } from './shell/menu-sounds';
import { createMenuMusic, MENU_MUSIC_TRACK, shellMenuMusicAutoplay } from './shell/menu-music';
import { readMusicAndMaster } from './game/audio-mix';
import { readMenuSoundPreference } from './shell/menu-sound-preference';
import { sharedCueOutput } from './game/web-audio';
import { deviceStorage } from './game/hud/announce-preference';
import { preloadViewGroups } from './shell/lazy-view';
import { FirstRender, launchRelease, launchRootOptions } from './shell/launch';
import { endIntro, INTRO_ID, LESS_MOTION_QUERY } from './shell/intro';
import { hrefFor, matchHash, routeById } from './shell/routes';
import { createOpenWorldEntry } from './game/open-world/entry';
import { lazyOpenWorldSessions } from './game/open-world/session-lazy';
import { openWorldStartPort, type OpenWorldStartPort } from './game/open-world/start-port';
import { groupRideSuggestPort } from './game/group-ride/suggest-port';
import { ridingPlace } from './routing/riding-place';
import { startCoverage } from './game/open-world/start';
import { NO_LAUNCH, type LaunchPort } from './shell/launch-port';
import { browserScreenLockSource, platformWakeLock } from './game/hud/wake-lock';
import type { GamePort, RidableRoute, RiderGhostLoad } from './game/GameView';
import { gameTrainerPortOver, type GameTrainerPort } from './game/trainer-port';
import type { GhostTrack, RoutingProvider, UnixSeconds } from '@onyourleft/domain';
import type { GameRenderer } from './game/port';
import { probeBrowser, type CapabilityProbe } from './support/bluetooth-support';
import { capacitorShellSupport } from './support/shell-support';
import {
  browserCameraPort,
  canvasFrameGrabber,
  platformMediaDevices,
} from './camera/browser-camera';
import { readAnalysisEndpoint } from './camera/analysis-endpoint';
import { riderAnalysisPort, riderAnalysisSource } from './camera/analysis-transport';
import {
  createInstanceAnalysis,
  instanceAnalysisEraser,
  pendingJobForgetter,
} from './ride-analysis/instance-analysis';
import type { InstanceAnalysisPort } from './ride-analysis/instance-analysis-port';
import {
  createHostedSettingsPort,
  readHostedOffer,
  sendMaskingGuard,
} from './ride-analysis/hosted-settings';
import type { HostedSettingsPort } from './ride-analysis/hosted-settings-port';
import { jobSessionOf } from './ride-analysis/instance-job';
import { createReplanPort, type ReplanPort } from './workout/replan-port';
import { createModelTacticsPort, type ModelTacticsPort } from './game/lap-race/model-tactics-port';
import { readMaskingGuard } from '@onyourleft/analysis';
import { keepThisRide } from './camera/keep';
import { discardKeptFramesWithTheRide } from './camera/kept-frame-discard';
import {
  deviceRetiredKeyStorage,
  retireDeviceHostedKey,
  retiredHostedKeyEraser,
} from './camera/retired-hosted-key';
import { shellCameraNotice } from './camera/shell-camera';
import { CameraController } from './camera/session';
import { documentForeground, SecureWindow, shellSecureWindowPort } from './camera/secure-window';
import { workerPoseEstimator } from './camera/pose-estimator';
import { chooseSideAnalyser, readSideAnalyserOnComputer } from './camera/side-analyser';
import {
  instancePoseEstimator,
  readSideInstanceChoice,
  sideInstanceHostedService,
  sidePictureSessionOf,
} from './camera/instance-pose';
import type { SideInstancePicturesPort } from './camera/side-instance-port';
import type { SidePoseEstimator } from './camera/side-analysis-port';
import { hostedKeyServiceReader } from './instance/hosted-service';
import { SideAnalysis } from './camera/side-analysis';
import { sideReportKeeper } from './camera/side-report-keeper';
import { sideSnapshotKeeper } from './camera/snapshot-keeper';
import type { SideSnapshotPort } from './camera/side-snapshot-port';
import type { RideSnapshotsPort } from './detail/ride-snapshots-port';
import { sidePairingPort } from './camera/side-link';
import { sideLinkAvailable } from './camera/side-link-transport';
import type { SignalStrengthPort } from './ride/signal-port';
import type { BatteryLevelPort } from './ride/battery-port';
import { deviceBluetoothAsk } from './support/bluetooth-ask';
import type { BluetoothAskPort } from './support/bluetooth-ask-port';
import type { SystemSettingsPort } from './support/system-settings-port';
import { BROWSER_OTHER_PLAYER_CLOCK, OtherPlayer, otherPlayerOffered } from './shell/other-player';
import { platformStorage, requestPersistenceOnce } from './support/persistent-storage';
import type { ShellSupportPort } from './support/shell-support-port';
import { saveWithAnchor, webCryptoDigest } from './transfer/browser';
import { browserDraftStorage } from './routing/draft-storage';
import {
  ensureLocalAthlete,
  LOCAL_ATHLETE,
  localAthleteRecord,
  renderAfterAthlete,
} from './local-athlete';
import type { AnalysisPort } from './analysis/store-port';
import type { EffortPort } from './efforts/store-port';
import type { MatchPort } from './segments/match-port';
import type { SegmentPort } from './segments/store-port';
import type { RoutePort } from './routes/store-port';
import type { WorkoutPort } from './workouts/store-port';
import { raceRouteOf } from './detail/race-consent';
import type { DetailPort } from './detail/store-port';
import { browserBasemapConfig } from './map/basemap';
import { readMapTilesChoice } from './map/tiles-preference';
import { readRealisticWorldChoice } from './game/world-preference';
import { lazyWorldCorridorPort, readingCorridorOnSave } from './world-data/corridor-lazy';
import { browserTerrainConfig } from './terrain/config';
import { lazyRouteHeights, type RouteHeights } from './terrain/heights';
import type { WorldCorridorPort } from './world-data/corridor-port';
import type { MapPort } from './map/port';
import { forgettingOnDelete, type LibraryPort } from './library/store-port';
import type { TransferPort } from './transfer/store-port';
import type { UnitsPort } from './units/store-port';
import type { AthleteKitColourPort } from './athlete/kit-colour-port';
import type { AthleteRiderBodyPort } from './athlete/rider-body-port';
import type { MaskedWordsPort } from './athlete/masked-words-port';
import type { CalorieInputsPort } from './athlete/calorie-inputs-port';
import { calorieRiderFor } from './athlete/calorie-inputs';
import type { WorkoutGoalsPort } from './workout-goals/workout-goals-port';
import type { RiderTextPort } from './rider-text/rider-text-port';
import {
  createInstancePort,
  heldInstanceSession,
  heldSealedSession,
  instanceEraser,
  type InstancePort,
} from './instance/instance-port';
import { loadedFromShell, type LoadedFrom } from './instance/instance-pin';
import { readInstanceAccount } from './instance/sign-in';
import { createModerationPort, type ModerationPort } from './instance/moderation-port';
import { createOperatePort, type OperatePort } from './instance/operate-port';
import { createStatementsPort, type StatementsPort } from './instance/statements-port';
import { createBlocksPort, type BlocksPort } from './instance/blocks-port';
import { createSyncPort, type SyncPort } from './instance/sync-port';
import { createGhostPort, type GhostPort } from './instance/ghost-port';
import { createPacerPort, type PacerPort } from './instance/pacer-port';
import { createLeaderboardPort, type LeaderboardPort } from './instance/leaderboard-port';
import { createRoutingPort, type RoutingPort } from './instance/routing-port';
import { browserRoutingGraphConfig } from './routing/browser-graph';
import { routingTiers } from './routing/tiers';
import { valhallaBrowserProvider } from './routing/valhalla-browser-provider';
import { rideSummaryOf } from './ride-analysis/ride-summary';
import { documentForegroundPort } from './net/foreground-port';
import { createRoomPort, type RoomPort } from './net/room-port';
import { createRoomsPort, type RoomsPort } from './net/rooms-port';
import type { AthleteMassPort } from './athlete/store-port';

const found = document.getElementById('root');
if (found === null) {
  throw new Error('index.html is missing the #root element the client mounts into');
}
/**
 * The mount point, as a value rather than as a narrowing.
 *
 * `render` below is called from a closure, and TypeScript does not carry the
 * null check above into one — so the element is bound once here instead of
 * being asserted non-null at the call.
 */
const container: HTMLElement = found;

/**
 * Probed once, here, and passed down.
 *
 * Once because `useBluetoothSupport` takes it as an effect dependency and a new
 * object every render would re-probe forever. Here because this is the entry
 * point: everything below it takes the capabilities as a parameter, which is
 * what makes the Safari, Firefox and Chrome-on-Linux paths reachable from a
 * test on a machine that is none of those.
 */
const capabilities = probeBrowser();

/**
 * The wheel circumference a Cycling Speed and Cadence sensor's speed is derived
 * from, in metres.
 *
 * 2.105 m is a 700 × 25c tyre, the most common road setup, and it is a
 * **default rather than a measurement**: a wheel sensor reports revolutions and
 * nothing else, so a rider on 700 × 32c reads about 3% slow until this is
 * configurable. Gear settings are their own issue; a trainer or a GPS-derived
 * speed does not go through this number at all.
 */
const DEFAULT_WHEEL_CIRCUMFERENCE = metres(2.105);

/**
 * The tab's one connection to the local database.
 *
 * Lazy and memoised, and both halves matter. **One** because `openActivityStore`
 * opens a Dexie handle on `onyourleft`, and two handles in one tab are two
 * IndexedDB connections that must both be closed before a schema upgrade can
 * run — a `versionchange` a live handle blocks is how a migration hangs a tab
 * rather than failing it. **Lazy** because neither caller reaches this line in a
 * browser that cannot use it, and a module-scope `openActivityStore()` would
 * open a database on Safari, on Firefox and on a page opened from the disk, for
 * two features that render an explanation instead of a control there.
 */
let sharedStore: ReturnType<typeof openActivityStore> | undefined;

function localStore(): ReturnType<typeof openActivityStore> {
  sharedStore ??= openActivityStore();
  return sharedStore;
}

/**
 * Build the ride screen's state machine, or nothing.
 *
 * `undefined` in a browser with no Web Bluetooth — Safari, Firefox, plain HTTP
 * — where every control on that screen would be one that cannot work. #48's
 * first criterion rejects a silently non-functional pairing control, and the
 * `RideView` says so in words instead.
 */
/**
 * The profiles, in preference order, shared by both transports.
 *
 * FTMS first: on a modern trainer it supplies power, cadence and speed from one
 * connection, and `resolveLink` fixes the source per capability at the earliest
 * profile that carries it. Pairing a trainer is then one of about three
 * connections rather than three.
 *
 * ⚠️ Hoisted out of `buildPlatform` so the browser and the Android shell
 * pair against **the same list**. #39's promise is that one interface is
 * satisfied unchanged by both platforms; two profile lists would make that true
 * of the types and false of the behaviour, and the divergence would show up as
 * "my trainer pairs on the web and not on the phone".
 */
function rideProfiles(): GattProfile[] {
  return [
    createIndoorBikeDataProfile(),
    createCyclingPowerProfile(),
    createCyclingSpeedCadenceProfile({ wheelCircumference: DEFAULT_WHEEL_CIRCUMFERENCE }),
    heartRateProfile,
  ];
}

/**
 * What this platform gives the client: a ride screen, and — inside the Android
 * shell — the Devices screen's own answer about Bluetooth (#284).
 *
 * The two are built together because they must share **one** transport. A
 * second one would mean a second plugin initialisation, a second permission
 * prompt, and two views of which links are up against an OS-wide budget of
 * about three connections. It also means a permission granted from the Devices
 * screen is granted for pairing, because `ensureInitialized` is memoised per
 * transport and this is the same transport.
 */
interface ClientPlatform {
  readonly rideController: RideController | undefined;
  /** `undefined` in a browser, where `DevicesView` reads {@link capabilities}. */
  readonly shell: ShellSupportPort | undefined;
  /**
   * Each connected device's signal strength, for the Devices screen (#1435).
   * `undefined` in a browser: Web Bluetooth gives none for a connected device.
   */
  readonly signal: SignalStrengthPort | undefined;
  /**
   * #3604: whether the Devices screen offers the plugin's own list beside
   * Apple's accessory sheet — `true` in the iOS app on iOS 18 and later only,
   * where the sheet is the transport's preferred chooser (ADR 0111).
   */
  readonly listChooser: boolean;
  /**
   * #1436, inside the shell only: whether the rider has been told why Android
   * asks for Bluetooth, and the way to Android's settings after a denial.
   */
  readonly bluetoothAsk: BluetoothAskPort | undefined;
  readonly systemSettings: SystemSettingsPort | undefined;
  /**
   * #2051: the shell's launch splash, released once the first route has
   * painted. {@link NO_LAUNCH} in a browser, which holds no splash.
   */
  readonly launch: LaunchPort;
  /**
   * The steering controller paired on Devices — #1826. Its own client beside
   * the transport, on the same platform choice: the shell's on the same
   * `plugin`, a browser's on the same `navigator.bluetooth`.
   */
  readonly steering: SteeringController | undefined;
  /**
   * The rider's own music player, another app — #2073. Inside the Android
   * shell only (`shell/other-player.ts` §`otherPlayerOffered`): a browser
   * cannot reach another app's player, so it gets none and no control.
   */
  readonly otherPlayer: OtherPlayer | undefined;
  /**
   * Whether the menus' music may start with no press — #2357: the Android
   * shell's WebView's own answer (`AutoplayPlugin.java`). `undefined` in a
   * browser and the demo, which keep the first-press rule.
   */
  readonly menuMusicAutoplay: Promise<boolean> | undefined;
  /**
   * The iOS restoration hold, for *Erase everything* to forget with the
   * recording it names — #1763. The shell's ride controller's own; `undefined`
   * in a browser and the demo, which hold nothing.
   */
  readonly restorationHold: TransferPort['restorationHold'];
  /**
   * Each connected sensor's battery, for Home's sensors module — #2047. A
   * browser's, from the Web Bluetooth transport; `undefined` in the shell,
   * whose plugin reads no Battery Service yet.
   */
  readonly battery: BatteryLevelPort | undefined;
}

/**
 * The live ride screen's state machine, on whichever platform this is — and,
 * on Android, the Devices screen's read of the same transport (#284).
 *
 * ⚠️ **Asynchronous because the Android transport is loaded lazily**, and that
 * is the whole reason `apps/mobile` is no longer dead code. `capacitor.config.ts`
 * points the shell at `apps/web/dist`, so this bundle is what runs on the phone —
 * and until now it had no way to reach the native BLE adapter #87 wrote, so the
 * app could not pair with anything on Android. The `import()` is behind
 * `isNativeShell` so a browser never downloads a line of Capacitor.
 *
 * ⚠️ **This paragraph used to say trainer control was deliberately absent on
 * Android and that `openTrainer` was omitted for the Capacitor transport. A
 * reviewer who remembers that is reading the old file**, and it was wrong long
 * before #370 noticed: `openCapacitorTrainer` is passed below, and has been
 * since #230's work on the plugin. Found while wiring #370 and corrected here
 * rather than left, because a comment describing the opposite of the code
 * beneath it is worse than no comment.
 *
 * What is still true is the bound docs/agents/game.md §4h states: the Android
 * trainer-control path is **written and has never driven a trainer**.
 * `docs/validation/0002-android-shell-and-game.md` Parts B–D and L are where
 * that is settled, and their result tables are empty.
 */
async function buildPlatform(
  probe: CapabilityProbe,
  camera: CameraController | undefined,
): Promise<ClientPlatform> {
  const replan = buildReplanPort();
  const shared = {
    // #390. The camera answers "is anybody on the bike" for every recorder the
    // ride controller builds — advisory to its auto-pause and nothing else,
    // `recording/channels.ts` §`presenceAwareMovement`. It is `unknown` unless
    // the rider turned the check on from the Camera screen, which is the only
    // place it can be turned on. ⚠️ An optional option, so dropping this line
    // is GREEN in `check:wiring` (§Limits, "an optional parameter nobody
    // supplies") and in every test — `ride/presence-port.ts` records the gap.
    ...(camera === undefined ? {} : { presence: camera }),
    // #1244. Re-plans during the ride: the rider's instance, goals and saved
    // workouts behind one port. ⚠️ An optional option, as `presence` above
    // is, so dropping this line is green in `check:wiring`; what holds the
    // port's four methods is `WIRE003`, and `ride/controller.test.ts` §"#1244"
    // drives the controller with one. Absent, no workout is ever re-planned.
    ...(replan === undefined ? {} : { replan }),
    // #1305. The last target each trainer acknowledged, kept on the device
    // with its time, so a reload does not refuse a workout's first block over
    // a hard target the trainer may still hold. ⚠️ An optional option, as
    // `presence` is: dropping this line is green in `check:wiring`.
    trainerTargets: deviceTrainerTargets(),
    store: localStore(),
    athleteId: LOCAL_ATHLETE,
    // `crypto.randomUUID()` rather than a counter: two tabs recording at once
    // must not collide on a session id, and a counter in a module is per tab.
    newSessionId: () => recordingSessionId(globalThis.crypto.randomUUID()),
    now: browserClock,
    // #3835: the page's visibility, so a threshold test refused for a gap in
    // the app's own pause says so rather than blaming the sensor. ⚠️ An
    // optional option, as `presence` is: dropping this line is green in
    // `check:wiring`; `threshold-gap-kind.store.test.tsx` drives it.
    page: document,
    // ⚠️ Without this a recorded ride is checkpointed and then abandoned: it
    // never becomes an activity, so it is absent from the library, the
    // analysis screens, the matcher and export — which is what `finish.ts`
    // records as the "store it" that was missing from §1's milestone.
    rideSave: {
      store: localStore(),
      newActivityId: () => activityId(globalThis.crypto.randomUUID()),
      // #1312: one for each lap of a course a game ride completed.
      newLapId: () => lapId(globalThis.crypto.randomUUID()),
      // #232: a file the rider decides was a course after all. A separate
      // generator rather than a cast, for the reason `store-port.ts` gives.
      newRouteId: () => routeId(globalThis.crypto.randomUUID()),
      // Read once, at construction, from the device the ride is ridden on.
      // Stored on the activity so the fitness chart can aggregate to the day
      // the rider actually rode rather than to the day the reader is in.
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      // #2433: the rider's calorie inputs, read from the athlete row as the
      // ride is saved, so the figure is frozen with what they were then.
      calorieRider: async (startedAt: UnixSeconds) =>
        calorieRiderFor(await localStore().getAthlete(LOCAL_ATHLETE), startedAt),
    },
  };

  // #1755: any native shell — Android or iOS — gets the Capacitor transport;
  // what only Android has is asked of `capacitor` below, plugin by plugin.
  const capacitor = platformCapacitor();
  if (isNativeShell(capacitor)) {
    const mobile = await import('@onyourleft/mobile');
    const plugin = mobile.capacitorBlePort();
    // #1762: the traits, the notice's words and the settings page are this
    // shell's — an iPhone or iPad never declares Android's background claim.
    const bluetooth = bluetoothShell(capacitor);
    // #2669. ONE memory, which the transport asks about, the controller
    // writes and *Erase everything* forgets (`deviceRememberedSensors`).
    const rememberedSensors = deviceRememberedSensors();
    // #3604, ADR 0111: Apple's accessory sheet, in the iOS app only. Asked
    // once, here, whether this iOS has it (18 and later); the transport asks
    // the same object, so the screen's second button and the transport's
    // choice of chooser cannot disagree.
    const accessorySheet =
      bluetooth === 'ios'
        ? mobile.createAccessorySheet(mobile.capacitorAccessorySetupPlugin(), globalThis.document)
        : undefined;
    const listChooser = accessorySheet === undefined ? false : await accessorySheet.available();
    const transport = mobile.createCapacitorTransport({
      plugin,
      platform: bluetooth,
      profiles: rideProfiles(),
      now: browserClock,
      remembered: transportSeed(rememberedSensors),
      accessorySheet,
    });
    // ⚠️ #284. `permissionNotice` and `mayShowDeviceList` are #87's answer to
    // "what does a rider see when Bluetooth will not work", and until this line
    // nothing in `apps/web` imported either of them — so the Devices screen
    // reported the WebView's Web Bluetooth verdict about a stack this build
    // does not use. They are passed rather than imported by the module that
    // uses them so that a browser downloads no line of `@onyourleft/mobile`,
    // which is the same reason this whole branch is behind an `import()`.
    const shell = capacitorShellSupport({
      availability: async () => transport.availability(),
      notice: (availability) => mobile.permissionNotice(availability, bluetooth),
      mayShowDeviceList: mobile.mayShowDeviceList,
    });
    // #524. The shell's controller, which adds the connectedDevice foreground
    // service — asked for while a ride is active — and #526's POST_NOTIFICATIONS
    // question beside it. Built in `ride/shell-ride-controller.ts` rather than
    // here because both are optional options, which `check:wiring` cannot see
    // supplied and nothing tests in this file; see that module's header.
    // #1755: `RecordingService` is the Android shell's alone. #1765: the iOS
    // app's keep-alive is its own `RideKeepAlive` plugin, spike S1's V1, and
    // #1763: it holds the remembered sensors for CoreBluetooth state
    // restoration where the transport's traits say it can.
    const keepAlive = shellKeepAlive(capacitor, mobile, {
      traits: transport.traits,
      remembered: rememberedSensors,
    });
    const rideController = createShellRideController(keepAlive, {
      ...shared,
      transport,
      remembered: rememberedSensors,
      // ⚠️ The **same** `plugin` object the transport holds, deliberately.
      // Building a second one would give the trainer control path its own
      // subscriptions and its own view of which links are up, and the first
      // symptom would be a setpoint written to a device the transport had
      // already seen disconnect.
      // #1764: in the iOS app no setpoint, grade or draft is sent while the
      // app is in the background (D-15 on #15); Android's is unchanged.
      openTrainer: trainerForShell(
        openCapacitorTrainer({
          readMachine: async (deviceId) => mobile.readCapacitorFitnessMachine(plugin, deviceId),
          openChannel: (deviceId) => mobile.createCapacitorFitnessMachineChannel(plugin, deviceId),
          // #370. The same `plugin`, for the reason the comment above gives:
          // asking a second one what the link resolved would be asking about a
          // link this object does not hold.
          resolvedUuids: async (deviceId) => mobile.readCapacitorResolvedUuids(plugin, deviceId),
        }),
        bluetooth,
        documentInForeground(globalThis.document),
      ),
    });
    // #1435. The same `plugin`, for the reason `openTrainer` above gives: the
    // link whose signal is read is the one this object holds.
    const signal: SignalStrengthPort = {
      readSignal: async (id) => mobile.readCapacitorSignal(plugin, id),
    };
    // #1436. The same `plugin`: opening a settings page is the plugin's own
    // Intent, and it needs no initialised stack.
    const systemSettings: SystemSettingsPort = {
      openSystemSettings: async (page) => mobile.openCapacitorSettings(plugin, page, bluetooth),
    };
    // #2051. `@capacitor/splash-screen`'s own plugin, which #2050 configured
    // to hold the launch splash until this is called or 3 s pass.
    const splashScreen = mobile.capacitorSplashScreenPlugin();
    const launch: LaunchPort = {
      releaseSplash: async () => mobile.hideCapacitorSplashScreen(splashScreen),
    };
    // #1826. The same `plugin`, so the controller's link is one of the
    // links this object holds, against the same connection budget.
    // #2672: remembered in the sensors' memory and reconnected after them,
    // in what they leave of that budget (`ride/shell-steering-controller.ts`).
    const steering = createShellSteeringController(
      mobile.createCapacitorOpenBikeControlClient({ plugin, buttons: STEERING_CONTROLLER_BUTTONS }),
      {
        remembered: rememberedSensors,
        ride: rideController,
        budget: transport.traits.maxConcurrentConnections,
      },
    );
    // #2073. Its own plugin, `OtherPlayerPlugin.java`, registered beside the
    // others in `MainActivity`: media keys have nothing to do with a link.
    // #2253: over the app's one audio output, so a reading of our own open
    // stream is never believed as the rider's player.
    const otherPlayer = otherPlayerOffered(platformCapacitor())
      ? new OtherPlayer(
          mobile.capacitorOtherPlayer(mobile.capacitorOtherPlayerPlugin()),
          BROWSER_OTHER_PLAYER_CLOCK,
          sharedCueOutput(),
        )
      : undefined;
    return {
      rideController,
      shell,
      signal,
      listChooser,
      bluetoothAsk: deviceBluetoothAsk(deviceStorage()),
      systemSettings,
      launch,
      steering,
      otherPlayer,
      // #2357. Its own plugin, `AutoplayPlugin.java`: the WebView's setting,
      // read back, so the menus' music starts with no tap only where the
      // platform lets it. Asked once, and not awaited: the shell does not wait for it.
      // #1755: Android's alone; the iOS app keeps the first-press rule.
      menuMusicAutoplay: shellMenuMusicAutoplay(capacitor, mobile),
      // #1763: a no-op unless this is the iOS app holding sensors.
      restorationHold: { forget: () => rideController.forgetHold() },
      // #2047: the plugin reads no Battery Service, so the shell shows no level.
      battery: undefined,
    };
  }

  if (probe.bluetooth === undefined || !probe.secureContext) {
    return {
      rideController: undefined,
      shell: undefined,
      signal: undefined,
      listChooser: false,
      bluetoothAsk: undefined,
      systemSettings: undefined,
      launch: NO_LAUNCH,
      steering: undefined,
      otherPlayer: undefined,
      menuMusicAutoplay: undefined,
      restorationHold: undefined,
      battery: undefined,
    };
  }
  const browserTransport = createWebBluetoothTransport({
    profiles: rideProfiles(),
    bluetooth: probe.bluetooth,
    // #2047: the Battery Service in every pairing's grant, for Home's levels.
    batteryLevel: true,
  });
  return {
    // #2047. The same transport, so the level read is of the link the ride
    // controller holds; a refusal (an id it no longer holds) is no level.
    battery: {
      readBatteryLevel: async (id) => browserTransport.readBatteryLevel(id).catch(() => undefined),
    },
    rideController: createRideController({
      ...shared,
      transport: browserTransport,
      openTrainer: openWebBluetoothTrainer(browserTransport),
    }),
    // No port, which is what puts `DevicesView` on the browser probe. The
    // absence is the decision, taken here, in the one file that may read a
    // global.
    shell: undefined,
    signal: undefined,
    listChooser: false,
    bluetoothAsk: undefined,
    systemSettings: undefined,
    launch: NO_LAUNCH,
    otherPlayer: undefined,
    menuMusicAutoplay: undefined,
    restorationHold: undefined,
    // #1826. Its own client on the same `navigator.bluetooth`: each pairing
    // is the rider's press, as every device's is in a browser.
    steering: createSteeringController(
      createOpenBikeControlClient({
        bluetooth: probe.bluetooth,
        buttons: STEERING_CONTROLLER_BUTTONS,
      }),
    ),
  };
}

/**
 * The activity library's port (#62).
 *
 * Unconditional, unlike `buildTransferPort` above: listing rides needs no
 * `crypto.subtle` — that check is there because fingerprinting a file for
 * deduplication does, and it needs a secure context. Reading summaries is a
 * plain IndexedDB read, so a page opened from the disk can still show a rider
 * their history even where importing a file is unavailable.
 *
 * `localStore()` is lazy and memoised, so this shares the one connection with
 * the transfer port and the recorder rather than opening a second.
 */
function buildLibraryPort(): LibraryPort {
  // #1102: a ride deleted here takes its entry in the pending-job note with it,
  // so a job asked about it is never followed again.
  return {
    store: forgettingOnDelete(localStore(), [
      pendingJobForgetter(typeof localStorage === 'undefined' ? undefined : localStorage),
    ]),
    athleteId: LOCAL_ATHLETE,
  };
}

/**
 * The activity detail view's port (#50).
 *
 * A second port over the **same** connection rather than a widening of the
 * library's: `LibraryStore` deliberately offers no way to read a stream, and
 * `DetailStore` deliberately offers no way to read a whole stream *set*. Each
 * screen can reach exactly the reads its own budget allows, and `ActivityStore`
 * satisfies both structurally — so this is one object literal rather than an
 * adapter.
 */
function buildDetailPort(): DetailPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * The analysis screen's port (#78).
 *
 * Unconditional, like the library's: reading an athlete record, a stream
 * summary and a channel needs no `crypto.subtle` and no secure context. It is a
 * separate port from the detail view's for the reason that one is separate from
 * the library's — `DetailStore` deliberately offers no way to read the athlete
 * record, and `AnalysisStore` deliberately offers no way to read laps or
 * privacy zones. `ActivityStore` satisfies both structurally.
 */
function buildAnalysisPort(): AnalysisPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * The segments screen's port (#64).
 *
 * Unconditional, like the library's and the analysis screen's: cutting a
 * segment out of a stored ride needs no `crypto.subtle` and no secure context.
 * `crypto.randomUUID` — which `SegmentsView` uses for the new segment's id — is
 * available outside a secure context, unlike `crypto.subtle`, so this screen
 * works from a `file://` bundle where the import screen deliberately does not.
 *
 * A fifth port over the **same** connection, and separate for the reason the
 * other four are: `SegmentStore` offers no way to read a whole stream set, no
 * way to read the athlete record and no way to delete an activity, and
 * `ActivityStore` satisfies every one of them structurally.
 */
function buildSegmentPort(): SegmentPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * The segment matcher's sweep (#66), wired by #282.
 *
 * ⚠️ **This port is the whole of #282.** Everything under it — the matcher, the
 * resumable sweep, `putActivityEfforts`, the match checkpoint — was built,
 * tested and green, and `main.tsx` never constructed one, so no segment effort
 * had ever been written and the effort screens read a table only a test filled.
 * #278's wiring gate is what found it; `segments/sweep.ts` is the driver this
 * hands the store to.
 *
 * A sixth port over the **same** connection, and separate from
 * {@link buildSegmentPort} for the reason the others are separate: `MatchStore`
 * is the only one in this client that may write an effort or touch the sweep's
 * cursor, and `SegmentStore` is the only one that may create a segment. Neither
 * can reach a whole stream set, and `ActivityStore` satisfies both
 * structurally.
 */
function buildMatchPort(): MatchPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * The open-world ride's way in — #2889. ONE for the tab: the picker hands the
 * start to it and the open-world session (#2896) takes it, in memory only.
 */
const openWorldEntry = createOpenWorldEntry();

/**
 * Where an open-world ride starts — #2889: the local athlete's own routes and
 * rides (`start-port.ts` scopes every read on the owner), and the entry the
 * start is handed to before the trainer game opens, and the coverage of the
 * build's own basemap archive.
 */
function buildOpenWorldStartPort(): OpenWorldStartPort {
  return openWorldStartPort({
    store: localStore(),
    owner: LOCAL_ATHLETE,
    entry: openWorldEntry,
    opened: () => {
      globalThis.location.hash = hrefFor(routeById('game'));
    },
    // #2985: the published archive's US boxes, or none for a self-hoster's own.
    coverage: startCoverage(browserBasemapConfig()),
  });
}

/**
 * The routes screen's port (#73).
 *
 * Unconditional, like the segments screen's and for the same reasons: importing
 * a GPX route needs no `crypto.subtle` and no secure context — the file is read
 * with `File.text()` and parsed by `packages/fit`, which opens nothing — so
 * this screen works from a `file://` bundle where the import screen (#51)
 * deliberately does not.
 *
 * `RouteStore` names four route methods and one zone read and nothing else, so
 * a screen that lets a rider publish a route cannot reach a ride, a stream or
 * another athlete's anything. `ActivityStore` satisfies it structurally, like
 * the five ports above.
 */
function buildRoutePort(corridors: WorldCorridorPort): RoutePort {
  // #1539: a saved route's corridor is read after the save, never before it.
  return { store: readingCorridorOnSave(localStore(), corridors), athleteId: LOCAL_ATHLETE };
}

/**
 * The corridor of map features around a route — #1539, ADR 0054 D-2.4: read
 * when a route is chosen for a ride and when one is saved, from the archive
 * `readBasemapConfig` names, through `world-data/corridor-source.ts` and
 * nothing else, into the store's ODbL table.
 *
 * ⚠️ **One for the tab**, so the game and the two screens that save a route
 * share what this device last saw the archive answer with. Every gate is
 * read at each call: the realistic world, the map-tiles switch, the archive,
 * and whether a ride is recording (`rideInProgress`), which stops a read.
 * Nothing is logged: the read's failures are in `describeCorridorFailure`'s
 * words if a caller ever passes `log`, and none does yet.
 */
let worldCorridors: WorldCorridorPort | undefined;

function buildWorldCorridorPort(rideController: RideController | undefined): WorldCorridorPort {
  // Lazily loaded (`world-data/corridor-lazy.ts`), so the reader and the
  // decoder are not in the entry chunk; the archive is always the one
  // `world-data/corridor-source.ts` reads.
  worldCorridors ??= lazyWorldCorridorPort({
    store: localStore(),
    owner: LOCAL_ATHLETE,
    basemap: browserBasemapConfig,
    mapTilesOn: () => readMapTilesChoice(deviceStorage()),
    realisticOn: () => readRealisticWorldChoice(deviceStorage()),
    recording: () =>
      rideController !== undefined && rideInProgress(rideController.getSnapshot().phase),
    now: () => new Date(),
  });
  return worldCorridors;
}

/**
 * The workouts screen's port (#14).
 *
 * Unconditional, like the routes screen's and for the same reason: building a
 * workout needs no `crypto.subtle` and no secure context — nothing is read from
 * a file and nothing is signed — so this screen works from a `file://` bundle.
 *
 * `WorkoutStore` names four workout methods and nothing else, so the screen
 * that builds a session a trainer will ride cannot reach a ride, a stream or
 * another athlete's anything.
 */
function buildWorkoutPort(): WorkoutPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * A drawn route's heights (#2013): the terrain archive, read in the app with
 * no instance and no routing engine.
 *
 * `undefined` for a build configured with no terrain archive, or with no
 * basemap (`terrain/config.ts` §`readTerrainConfig`), and the planner then
 * saves a drawn route flat, as it did before. The reader, `pmtiles` and the decoder
 * are loaded on the first request (`terrain/heights.ts` §`lazyRouteHeights`),
 * and with map tiles off nothing is loaded or asked (ADR 0054 D-6.4: one
 * switch for everything the tile host is asked).
 */
function buildRouteHeights(): RouteHeights | undefined {
  const config = browserTerrainConfig();
  if (config === undefined) return undefined;
  return lazyRouteHeights({
    config,
    mapTilesOn: () => readMapTilesChoice(deviceStorage()),
  });
}

/**
 * The effort-history screen's port (#67).
 *
 * The same store behind a narrower interface: `EffortStore` names five reads
 * and no writes, so the screen that shows a rider their own history cannot
 * alter it. Structural typing is what lets one object satisfy both this and
 * `SegmentStore` without either widening.
 */
function buildEffortPort(): EffortPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * Build the import and export screen's port, or nothing.
 *
 * `undefined` where `crypto.subtle` is absent, which is every non-secure
 * context — a bundle opened from the disk as `file://`, or served over plain
 * `http://` on anything but localhost. Deduplication is a SHA-256 of the file's
 * bytes and there is no import worth offering without it, so #48's first
 * criterion applies: no control at all, and the page says why.
 *
 * ⚠️ The zone is this **browser's**, and #26 requires one per ride. That is the
 * right answer for a ride recorded here and a fallback for a ride imported from
 * somewhere else — none of the three formats carries an IANA identifier, so
 * there is nothing better to read. `import-batch.ts`'s `timeZone` records what
 * that costs and why `UTC` is not an improvement on it.
 */
/**
 * The map engine (#63), fetched on first use.
 *
 * A dynamic `import()` rather than a static one, so `maplibre-gl` lands in its
 * own chunk: a rider who only ever opens indoor rides — most rides, in this
 * milestone — never downloads it. `map/maplibre.ts` records the reasoning and
 * `pnpm run build` shows the split.
 */
async function loadMapPort(): Promise<MapPort> {
  return (await import('./map/maplibre')).mapLibrePort;
}

/**
 * The trainer game's renderer (#91), lazily.
 *
 * The same split as `loadMapPort` and for the same reason: `three` is about
 * 600 kB and every rider who never opens the game screen must never download
 * it. `pnpm run build` shows it as its own chunk.
 */
async function loadGameRenderer(): Promise<GameRenderer> {
  const renderer = await import('./game/three-renderer');
  // ⚠️ **Awaited here, and this is the only place it can be.** #341's scenery
  // models are files, and `GameRenderer.create` is synchronous because
  // `port.ts` says it is — so the shapes have to be in hand before the first
  // view is built, and this is the one seam between "the renderer module
  // arrived" and "a view exists". A `create` that raced the load would draw a
  // world of primitives and report success, which is exactly the shape
  // `three-renderer.ts` §`sceneryGeometries` warns about.
  // #966: and the wordmark the start gate and the billboards carry, on the
  // same seam for the same reason — a view built before it arrived would draw
  // plain boards.
  await Promise.all([renderer.loadSceneryModels(), renderer.loadGameWordmark()]);
  return renderer.threeGameRenderer;
}

/**
 * The trainer game's reads (#85).
 *
 * Unconditional, like the routes and workouts ports: riding a saved route needs
 * no `crypto.subtle` and no secure context, so the game works from a `file://`
 * bundle exactly as the rest of the local milestone does.
 *
 * ⚠️ `loadGhost` is where #93's whole safety property lives, and it is one call:
 * `listRouteAttempts` cannot be queried without an athlete, because its index is
 * `[athleteId+routeId]`. Nothing in `packages/domain/src/ghost/` takes an athlete
 * id at all — the scoping is here, in the read, which is why
 * `activity-store.ghost-scope.test.ts` is the test that guards the patent line
 * rather than anything in the replay code.
 */
function buildGamePort(
  rideController: RideController | undefined,
  ghosts: GhostPort | undefined,
  corridors: WorldCorridorPort,
): GamePort {
  const store = localStore();
  const pacers = buildPacerPort();
  return {
    // #2712, ADR 0072: the AI pacer, only through the instance. No instance,
    // no choice: `pacers` is undefined or says it is not offered. ⚠️ An
    // optional member, so dropping this line is green in `check:wiring`;
    // `game/model-pacer-wiring.test.tsx` is what goes red.
    ...(pacers === undefined ? {} : { aiPacer: pacers }),
    // #1539: the chosen route's corridor, from the store or read once. ⚠️ An
    // optional member, so dropping this line is green in `check:wiring`;
    // `world-data/corridor-wiring.test.tsx` is what goes red.
    loadWorldCorridor: (route, signal, progress) => corridors.load(route, signal, progress),
    // #2896: the open-world ride — the start the picker handed to the tab's
    // one entry, read into its first blocks, graph and rolling route when the
    // game opens. ⚠️ An optional member, so dropping this line is green in
    // `check:wiring`; `game/open-world/session-wiring.test.ts` is what goes red.
    openWorld: lazyOpenWorldSessions({
      entry: openWorldEntry,
      basemap: browserBasemapConfig,
      mapTilesOn: () => readMapTilesChoice(deviceStorage()),
      // #2899: the open-world road's real heights, from #2013's archive.
      terrain: browserTerrainConfig,
      // #2891: the local athlete's ridden blocks, in the store the ride uses.
      // ⚠️ An optional member: `open-world/ridden-blocks-wiring.test.ts` is
      // what goes red when it is dropped.
      riddenBlocks: { store, owner: LOCAL_ATHLETE },
    }),
    // #331: another rider's ghost, only through the instance (ADR 0039 D-2.5).
    // No instance, no choice: `ghosts` is undefined or says it is not offered.
    riderGhostOffered: () => ghosts?.offered() === true,
    // #2077: the rider's own threshold, for the HUD's zone indicator — the
    // local athlete's row, and only theirs. ⚠️ An optional member, so the
    // module is what holds it: `game/own-threshold.test.ts` reads it through a
    // real store, and dropping this line is a red `check:wiring` (WIRE001).
    ownThresholdPower: ownThresholdPowerFrom(store),
    // #2760: the rider's own threshold heart rate, for the AI pacer's
    // heart-rate zone — the local athlete's row, and only theirs.
    // `game/own-threshold.test.ts` reads it through a real store.
    ownThresholdHeartRate: ownThresholdHeartRateFrom(store),
    // #3423: the group ride's suggested speed, from the local athlete's own
    // recent solo rides on this device, and only theirs. ⚠️ An optional
    // member; only this line imports `suggest-port.ts`, so dropping it is a
    // red `check:wiring` (WIRE001).
    groupRideSuggest: groupRideSuggestPort({ store, owner: LOCAL_ATHLETE }),
    loadRiderGhost: async (route: string): Promise<RiderGhostLoad> => {
      if (ghosts === undefined) return { kind: 'unavailable' };
      const saved = await store.getRoute(LOCAL_ATHLETE, routeId(route));
      if (saved === undefined) return { kind: 'none' };
      const answer = await ghosts.riderGhost(saved.profile);
      if (answer.kind !== 'ghost') return answer;
      try {
        // The same integrator, and the same refusal of a holed ride, as the
        // rider's own ghost below: a replay of what was recorded, never a guess.
        return {
          kind: 'ghost',
          rider: answer.ghost.rider,
          track: ghostFromSpeed({
            sampleIntervalSeconds: answer.ghost.sampleIntervalSeconds,
            speed: answer.ghost.speed,
          }),
        };
      } catch {
        return { kind: 'none' };
      }
    },
    // #2293, ADR 0064: the built-in lap-race circuits, from the bundle — no
    // store, no instance, no request. Imported when the game asks, so the
    // files are chunks of their own. ⚠️ An optional member, so dropping this
    // line is green in `check:wiring`; `game/circuits/circuits-wiring.test.tsx`
    // is what goes red.
    listCircuits: async (): Promise<readonly RidableRoute[]> =>
      (await import('./game/circuits/circuits')).loadBuiltInCircuits(),
    // #2362, ADR 0065: the built-in Delivery levels, from the bundle — no
    // store, no instance, no request. The list is the catalogue's and reads
    // no level file; a level's own file is read only when it is chosen
    // (D-2.5). ⚠️ Optional members, as `listCircuits` is;
    // `game/delivery/levels/levels-wiring.test.tsx` is what goes red.
    listDeliveryLevels: async () => (await import('./game/shipped-levels')).SHIPPED_LEVELS.list(),
    loadDeliveryLevel: async (id: string) =>
      (await import('./game/shipped-levels')).SHIPPED_LEVELS.load(id),
    listRoutes: async (): Promise<readonly RidableRoute[]> => {
      const saved = await store.listRoutes(LOCAL_ATHLETE);
      const rows: RidableRoute[] = [];
      for (const route of saved) {
        const attempts = await store.listRouteAttempts(LOCAL_ATHLETE, route.id);
        rows.push({
          id: route.id,
          name: route.name,
          profile: route.profile,
          attempts: attempts.length,
          // #2319: the loop's best lap, kept on the route.
          bestLapSeconds: route.bestLap,
        });
      }
      return rows;
    },
    // #2319: a lap race's lap of one of the rider's loops, kept on the route if
    // it is the fastest (`ActivityStore.recordBestLap`). ⚠️ An optional member,
    // so dropping this line is green in `check:wiring`;
    // `game/lap-race/best-lap-wiring.test.ts` is what goes red.
    recordBestLap: async (route: string, lap: number): Promise<void> => {
      await store.recordBestLap(LOCAL_ATHLETE, routeId(route), seconds(lap));
    },
    loadGhost: async (route: string): Promise<GhostTrack | undefined> => {
      // ⚠️ The athlete is what makes this the rider's OWN attempt, and it is not
      // optional: `listRouteAttempts`' index is `[athleteId+routeId]` and cannot
      // be queried without one. Nothing in `packages/domain/src/ghost/` takes an
      // athlete id at all — the scoping lives here, which is why
      // `activity-store.ghost-scope.test.ts` is the test that guards #59's
      // patent line rather than anything in the replay code.
      const attempts = await store.listRouteAttempts(LOCAL_ATHLETE, routeId(route));
      const best = fastestAttempt(
        attempts.map((ride) => ({ id: ride.id, movingSeconds: ride.movingTime })),
      );
      if (best === undefined) {
        return undefined;
      }
      const chosen = activityId(best.id);
      const summary = await store.getStreamSetSummary(LOCAL_ATHLETE, chosen);
      if (summary === undefined) {
        return undefined;
      }
      const speed = await store.getStreamChannel(LOCAL_ATHLETE, chosen, 'speed');
      if (speed === undefined) {
        // A ride with no speed channel — an indoor session recorded from power
        // alone, for instance. There is no distance channel to fall back on
        // (`ghost-source.ts` says why), so there is no ghost, and offering none
        // is better than offering one that stands still.
        return undefined;
      }
      try {
        return ghostFromSpeed({
          sampleIntervalSeconds: summary.sampleInterval,
          speed,
        });
      } catch {
        // `ghost-unusable`: too short, or holed beyond what can honestly be
        // bridged. The rider gets no ghost rather than one built on a guess.
        return undefined;
      }
    },

    // ⚠️ Reads the SAME controller the ride screen reads, rather than opening a
    // second transport. Two transports would mean two pairing flows, two
    // connection budgets against an OS-wide limit of about three, and a rider
    // pairing their trainer twice to use two screens. `gameSensors` is the one
    // translation from the controller's four metric states to the three things
    // the HUD renders — `sensors.ts` records which is which and why the
    // difference matters.
    readSensors: () => gameSensors(rideController?.getSnapshot()),
  };
}

/**
 * The trainer the game sends the road to (#362).
 *
 * ⚠️ **This port is the whole of #362.** `packages/domain`'s
 * `createSimulationDriver` and `packages/sensors/protocol`'s
 * `createSimulationWriter` were both written for #90, both unit-tested, both
 * green — and nothing under `apps/` named either, so the trainer game computed
 * a gradient, drew the hill, put the number on the HUD and never told the
 * trainer. A whole ride on Android produced 252 inbound Indoor Bike Data
 * notifications and zero writes.
 *
 * ⚠️ **The SAME controller `buildGamePort` reads**, deliberately. A second
 * transport would be a second pairing flow and a second view of which links are
 * up against an OS-wide budget of about three connections — and the first
 * symptom would be a gradient written to a device the transport had already
 * seen disconnect. It is also why a rider pairs their trainer once, on the Ride
 * screen, and the game finds it.
 *
 * ⚠️ **`undefined` where there is no ride controller at all** — Safari,
 * Firefox, a page served over plain HTTP. The absence is the decision, taken
 * here, and `trainer-port.ts` §`gameTrainerFrom` turns the states a present
 * controller can be in into the sentences a rider is told.
 *
 * ⚠️ **The snapshot's `workout` is read too**, because a workout already
 * holds the one control point the machine has. `simulationControl()` refuses
 * the handle and `gameTrainerFrom` supplies the sentence that goes with the
 * refusal; see `trainer-port.ts` §`GameTrainerKind` member `workout`.
 *
 * ⚠️ **Since #503 the port can also ask for control** — the rider's press on
 * *Ride*, through this controller's own `requestTrainerControl`, and never
 * over a running workout. `trainer-port.ts` §"Who asks for control" argues it.
 */
function buildGameTrainerPort(controller: RideController | undefined): GameTrainerPort {
  // #503: the port — its read AND the Ride press's control request — is built
  // in `trainer-port.ts` so both halves are tested against a real controller.
  return gameTrainerPortOver(controller);
}

let trainerTargetMemory: TrainerTargetMemory | undefined;
let rememberedSensorMemory: RememberedSensors | undefined;

/**
 * #2669. ONE memory for the page, for {@link deviceTrainerTargets}' reason:
 * the shell's controller writes it, its transport reads it and *Erase
 * everything* forgets it. In a browser only the erase reaches it, and finds
 * nothing to forget.
 */
function deviceRememberedSensors(): RememberedSensors {
  rememberedSensorMemory ??= createRememberedSensors(rememberedSensorStorage());
  return rememberedSensorMemory;
}

/**
 * #1305. ONE memory for the page: the ride controller writes it and *Erase
 * everything* forgets it, and a second copy would put the erased trainers back
 * on the device at the next acknowledgement.
 */
function deviceTrainerTargets(): TrainerTargetMemory {
  trainerTargetMemory ??= createTrainerTargetMemory(trainerTargetStorage());
  return trainerTargetMemory;
}

function buildTransferPort(
  corridors: WorldCorridorPort,
  heldSnapshots: SideSnapshotPort | undefined,
  restorationHold: TransferPort['restorationHold'],
): TransferPort | undefined {
  if (globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  return {
    // #1539: a file kept as a course has its corridor read after the save.
    store: readingCorridorOnSave(localStore(), corridors),
    athleteId: LOCAL_ATHLETE,
    newActivityId: () => activityId(globalThis.crypto.randomUUID()),
    // #232: a file the rider decides was a course after all. A separate
    // generator rather than a cast, for the reason `store-port.ts` gives.
    newRouteId: () => routeId(globalThis.crypto.randomUUID()),
    now: () => unixSeconds(Math.floor(Date.now() / 1000)),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    digest: webCryptoDigest,
    save: saveWithAnchor,
    drafts: browserDraftStorage(typeof localStorage === 'undefined' ? undefined : localStorage),
    theme: themeEraser(window),
    retiredHostedKey: retiredHostedKeyEraser(deviceRetiredKeyStorage()),
    instance: instanceEraser(typeof localStorage === 'undefined' ? undefined : localStorage),
    instanceAnalysis: instanceAnalysisEraser(
      typeof localStorage === 'undefined' ? undefined : localStorage,
    ),
    trainerTargets: deviceTrainerTargets(),
    // #2669: the sensors the shell remembers, by Bluetooth address.
    rememberedSensors: deviceRememberedSensors(),
    // #1063: snapshots held in memory for a ride not yet saved go with an erase.
    ...(heldSnapshots === undefined ? {} : { heldSnapshots }),
    // #1763: the iOS restoration hold and the recording id it names.
    ...(restorationHold === undefined ? {} : { restorationHold }),
    athleteRow: localAthleteRecord(unixSeconds(Math.floor(Date.now() / 1000))),
  };
}

/**
 * A ride's side-camera snapshots, for its page — #1063, ADR 0044 D-5, D-6 and
 * D-12. The same connection as every other port; the object URLs are the
 * platform's own, made only once the rider opens the section; and the secure
 * window is THE one {@link buildSecureWindow} makes, which the camera
 * controller holds too, so a snapshot and a live view on screen together never
 * clear the flag early. ⚠️ It is handed in directly rather than reached through
 * the camera controller (#1063's review): a snapshot needs no camera, and a
 * tab with no `mediaDevices` builds no controller, which used to leave a
 * snapshot on an Android screen without `FLAG_SECURE`.
 */
function buildRideSnapshotsPort(secureWindow: SecureWindow): RideSnapshotsPort {
  return {
    store: localStore(),
    athleteId: LOCAL_ATHLETE,
    objectUrls:
      typeof URL.createObjectURL === 'function'
        ? {
            create: (bytes, mediaType) =>
              URL.createObjectURL(new Blob([bytes as BlobPart], { type: mediaType })),
            revoke: (url) => {
              URL.revokeObjectURL(url);
            },
          }
        : undefined,
    holdSecureWindow: () => secureWindow.hold(),
  };
}

/**
 * The settings screen's one write (#238).
 *
 * A ninth port over the same connection, and narrow for the reason the others
 * are: `UnitsStore` names one method, so a screen that lets a rider choose
 * kilometres or miles cannot reach a ride, a stream or another athlete's
 * anything.
 */
function buildUnitsPort(): UnitsPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * The settings screen's other write: what the rider weighs (#325).
 *
 * A tenth port over the same connection, and separate from
 * {@link buildUnitsPort} for the reason `athlete/store-port.ts` gives.
 *
 * ⚠️ **This port is the whole of #325's sixth criterion.** `AthleteRecord.mass`
 * had been migrated since schema 6 and read by two consumers, and nothing in
 * this client had ever constructed a way to write one — so the game's new read
 * of it would have found `undefined` on every device for ever, and the fix
 * would have been indistinguishable from the defect.
 */
function buildAthleteMassPort(): AthleteMassPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * The settings screen's third write: the rider's kit colour (#623).
 *
 * An eleventh port over the same connection, separate from
 * {@link buildAthleteMassPort} for the reason `athlete/kit-colour-port.ts`
 * gives.
 */
function buildAthleteKitColourPort(): AthleteKitColourPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * The settings screen's write of the rider's one Female / Male choice (#2839,
 * the owner's ruling of 2026-11-20), over the same connection.
 */
function buildAthleteRiderBodyPort(): AthleteRiderBodyPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * The rider's words to mask (#839), over the same connection. A hosted
 * write-up sends the instance the same row before every job (#1251).
 */
function buildMaskedWordsPort(): MaskedWordsPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/** The rider's year of birth (#2432), over the same connection. */
function buildCalorieInputsPort(): CalorieInputsPort {
  return { store: localStore(), athleteId: LOCAL_ATHLETE };
}

/**
 * The rider's goals, ride notes and documents (#836), over the same
 * connection: kept on this device first, and synced by `instance/sync.ts`
 * (ADR 0040 D-1).
 */
function buildRiderTextPort(): RiderTextPort {
  return {
    store: localStore(),
    athleteId: LOCAL_ATHLETE,
    now: () => unixSeconds(Math.floor(Date.now() / 1000)),
    newDocumentId: () => globalThis.crypto.randomUUID(),
  };
}

/**
 * Re-plans during the ride (#1244, ADR 0048 D-10): the ONE production place
 * the port is built, so `check:wiring` reports `createReplanPort` if this
 * goes. Over the sealed session the Connect screen keeps (#1192) and the one
 * instance module (ADR 0036 D-3 (a)): the re-plan routes are sealed-only, so
 * a device with no sealed session sends nothing.
 *
 * `undefined` where there is no `localStorage` or no WebCrypto, as the
 * Connect screen's port. A rider there rides the workout they loaded.
 */
function buildReplanPort(): ReplanPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  const storage = localStorage;
  const sealed = heldSealedSession({
    storage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
  return createReplanPort({
    store: localStore(),
    athleteId: LOCAL_ATHLETE,
    connected: () => heldInstanceSession(storage) !== undefined,
    session: async () => jobSessionOf(await sealed()),
  });
}

/**
 * AI bots in a lap race (#2710, ADR 0071): the ONE production place the
 * tactics port is built, so `check:wiring` reports `createModelTacticsPort` if
 * this goes. Over the sealed session the Connect screen keeps (#1192) and the
 * one instance module (ADR 0036 D-3 (a)): the tactics routes are sealed-only,
 * so a device with no sealed session sends nothing, and its races are seeded.
 *
 * `undefined` where there is no `localStorage` or no WebCrypto, as the
 * re-plan port beside it.
 */
function buildTacticsPort(): ModelTacticsPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  const sealed = heldSealedSession({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
  return createModelTacticsPort({
    session: async () => {
      const held = await sealed();
      return held.kind === 'open'
        ? { kind: 'open', channel: held.sealed, token: held.token }
        : { kind: 'closed' };
    },
  });
}

/** The workout goals panel's port (#1237): the local store, scoped to the local athlete. */
function buildWorkoutGoalsPort(): WorkoutGoalsPort {
  return {
    store: localStore(),
    athleteId: LOCAL_ATHLETE,
    now: () => unixSeconds(Math.floor(Date.now() / 1000)),
  };
}

/**
 * The Connect screen's port (#777): the ONE production place an instance port
 * is built, so `check:wiring` reports `createInstancePort` if this goes.
 *
 * `undefined` where there is no `localStorage` to keep a sign-in in, or no
 * WebCrypto to sign with: the screen then says it cannot connect here rather
 * than offering a Connect button that cannot work.
 */
function buildInstancePort(): InstancePort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  return createInstancePort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    ensureLocalAthlete: () =>
      ensureLocalAthlete(localStore(), unixSeconds(Math.floor(Date.now() / 1000))),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
}

/**
 * Where this copy of the app was loaded from (#1192, ADR 0047 D-11): sealed
 * features are offered in the Android shell and in a copy opened from this
 * device, and in no copy a website served.
 */
function loadedFrom(): LoadedFrom {
  return loadedFromShell(platformCapacitor(), globalThis.location.href);
}

/**
 * The Instance screen's sync port (#1195): the ONE production place a sync
 * port is built, so `check:wiring` reports `createSyncPort` — and through it
 * `syncWithInstance` and `admitDeviceKey` — if this goes. Over the sealed
 * session the Connect screen keeps, through the one instance module (ADR 0036
 * D-3 (a)); a device with no instance sees no sync and sends nothing, and one
 * with no card sends nothing either (ADR 0047 D-14 Q1, Q7).
 *
 * The ride summary is bound ONCE here, so its cache outlives a sync (#928's
 * review). `undefined` where there is no `localStorage` or no WebCrypto.
 */
function buildSyncPort(): SyncPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  return createSyncPort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
    store: localStore,
    athleteId: LOCAL_ATHLETE,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    rideSummary: rideSummaryOf(localStore(), LOCAL_ATHLETE),
    newDocumentId: () => globalThis.crypto.randomUUID(),
    // #331: the race offer is decided here, against this device's zones.
    raceRoute: raceRouteOf(localStore(), LOCAL_ATHLETE, webCryptoSha256),
  });
}

/**
 * The trainer game's way to the AI pacer (#2712, ADR 0072): the ONE production
 * place a pacer port is built, so `check:wiring` reports `createPacerPort` if
 * this goes. Over the sealed session the Connect screen keeps, through the one
 * instance module (ADR 0036 D-3 (a)); a device with no instance is offered no
 * AI pacer and sends nothing.
 */
function buildPacerPort(): PacerPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  return createPacerPort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
}

/**
 * The route planner's roads (#2008): the ONE production place a routing port
 * is built, so `check:wiring` reports `createRoutingPort` if this goes. Over
 * the sealed session the Connect screen keeps, through the one instance
 * module (ADR 0036 D-3 (a)), and only when this device is connected to an
 * instance it can seal to: with none, the planner is handed no provider and
 * draws straight lines, sending nothing. Read when the shell is drawn, so a
 * rider who connects an instance has roads the next time the app starts.
 */
function buildRoutingPort(): RoutingPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  const port = createRoutingPort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
    // A waypoint inside one of this device's zones is never sent.
    zones: () => localStore().listPrivacyZones(LOCAL_ATHLETE),
  });
  return port.offered() ? port : undefined;
}

/**
 * The route planner's engine (#2734, ADR 0097 D-1): the rider's instance when
 * this device can seal to one, else Valhalla in the browser on the graph the
 * build names, else nothing and straight lines. The in-browser engine is made
 * on the first leg it is asked for, so with an instance that answers it is
 * never loaded and its graph never fetched; with map tiles off it fetches
 * nothing and every leg is drawn straight.
 */
function buildRouting(): RoutingProvider | undefined {
  const graph = browserRoutingGraphConfig();
  const mapTilesOn = (): boolean => readMapTilesChoice(deviceStorage());
  return routingTiers({
    instance: buildRoutingPort(),
    browser: graph === undefined ? undefined : () => valhallaBrowserProvider({ graph, mapTilesOn }),
    heights: buildRouteHeights(),
  });
}

/**
 * The trainer game's way to another rider's ghost (#331): the ONE production
 * place a ghost port is built, so `check:wiring` reports `createGhostPort` if
 * this goes. Over the sealed session the Connect screen keeps, through the one
 * instance module (ADR 0036 D-3 (a)); a device with no instance is offered no
 * such ghost and sends nothing.
 */
function buildGhostPort(): GhostPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  return createGhostPort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
}

/**
 * The segment screens' way to the rider's instance's segments and boards
 * (#68): the ONE production place a leaderboard port is built, so
 * `check:wiring` reports `createLeaderboardPort` if this goes. Over the sealed
 * session the Connect screen keeps, through the one instance module (ADR 0036
 * D-3 (a)); a device with no instance is offered none of it and sends nothing.
 */
function buildLeaderboardPort(): LeaderboardPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  return createLeaderboardPort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
    store: localStore,
    athleteId: LOCAL_ATHLETE,
  });
}

/**
 * The Moderation screen's port (#955): the ONE production place a moderation
 * port is built, so `check:wiring` reports `createModerationPort` if this goes.
 * Over the session the Connect screen keeps, through the one instance module
 * (ADR 0036 D-3 (a)); a device signed in to nothing sends nothing.
 *
 * `undefined` where there is no `localStorage` to read a sign-in from.
 */
function buildModerationPort(): ModerationPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  // Every moderator route is sealed and signed by this device's key (#1192).
  return createModerationPort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
}

/**
 * The Operate area's port (#2603): the ONE production place an operate port
 * is built, so `check:wiring` reports `createOperatePort` if this goes. Over
 * the session the Connect screen keeps, sealed, through the one instance
 * module (ADR 0036 D-3 (a)); a device signed in to nothing sends nothing.
 *
 * `undefined` where there is no `localStorage` to read a sign-in from.
 */
function buildOperatePort(): OperatePort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  // Every Operate route is sealed and signed by this device's key (#2602).
  return createOperatePort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
}

/**
 * The statements of reasons about this rider's account (#910): the ONE
 * production place a statements port is built, so `check:wiring` reports
 * `createStatementsPort` if this goes. Over the instance this device
 * connected to, through the one instance module (ADR 0036 D-3 (a)); a device
 * connected to none sends nothing. It signs a suspended rider's way-out
 * session with this device's key, as signing in does.
 *
 * `undefined` where there is no `localStorage` to read a sign-in from.
 */
function buildStatementsPort(): StatementsPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  return createStatementsPort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    ensureLocalAthlete: () =>
      ensureLocalAthlete(localStore(), unixSeconds(Math.floor(Date.now() / 1000))),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
}

/**
 * The riders this rider blocked (#1529): the ONE production place a blocks
 * port is built, so `check:wiring` reports `createBlocksPort` if this goes.
 * Over the session the Connect screen keeps, sealed and signed by this
 * device's key, through the one instance module (ADR 0036 D-3 (a)); a device
 * signed in to nothing sends nothing.
 *
 * `undefined` where there is no `localStorage` to read a sign-in from.
 */
function buildBlocksPort(): BlocksPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  return createBlocksPort({
    storage: localStorage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
}

/**
 * The game's room port (#782, #783): the ONE production place a room port is
 * built, so `check:wiring` reports `createRoomPort` if this goes. Over the
 * instance this device signed in to (`instance/instance-port.ts`), through the
 * one instance module (ADR 0036 D-3 (a)); a device signed in to none sends
 * nothing and rides alone. A joined room holds the ride controller's
 * foreground service in the Android shell, so the socket survives the screen
 * going off (#524). The page's own visibility and `online` are its app state
 * (#3750): a room looks at its link when the app comes back to the front.
 *
 * `undefined` where there is no `localStorage` to read a sign-in from.
 */
function buildRoomPort(rideController: RideController | undefined): RoomPort | undefined {
  if (typeof localStorage === 'undefined') return undefined;
  return createRoomPort({
    storage: localStorage,
    // #1210: the ticket is sealed, signed by this device's key (ADR 0047 D-7 phase 2).
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
    foreground: documentForegroundPort({ document, window }),
    ...(rideController === undefined ? {} : { keepAlive: () => rideController.keepAliveForRoom() }),
  });
}

/**
 * A rider's rooms (#784, #785): making one on your own route, joining one by
 * its code, starting a race and reading its result — the ONE production place
 * a rooms port is built, so `check:wiring` reports `createRoomsPort` if this
 * goes. Over the instance this device signed in to, through the one instance
 * module (ADR 0036 D-3 (a)); the privacy zones a route is checked against are
 * read from this device's store, before anything is sent.
 *
 * `undefined` where there is no `localStorage` to read a sign-in from.
 */
function buildRoomsPort(): RoomsPort | undefined {
  if (typeof localStorage === 'undefined') return undefined;
  return createRoomsPort({
    storage: localStorage,
    // #1210: every room route is sealed, signed by this device's key (ADR 0047 D-7 phase 2).
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
    zones: () => localStore().listPrivacyZones(LOCAL_ATHLETE),
  });
}

/**
 * Watch for a new version of the app, or not (#407).
 *
 * `undefined` wherever `registerServiceWorker` did not register one — inside
 * the Android shell (ADR 0024 D-4), and in any browser without a
 * `serviceWorker` — because there is no worker that could ever be waiting and
 * a watcher over nothing would be a control that can never fire.
 *
 * ⚠️ **The ride controller is handed in as the interlock**, which is the whole
 * of ADR 0024 D-3 rule 3: activation ends in a page reload, and a ride is the
 * one thing in this app a rider cannot redo. `rideInProgress` is the one place
 * that decides what "in progress" means, so the unload guard and this cannot
 * disagree about a paused ride.
 */
function buildUpdateWatcher(
  registered: Awaited<ReturnType<typeof registerServiceWorker>>,
  rideController: RideController | undefined,
): UpdateWatcher | undefined {
  const changes = platformControllerChanges();
  if (registered.kind !== 'registered' || changes === undefined) {
    return undefined;
  }
  return createUpdateWatcher({
    registration: registered.registration,
    controllerChanges: changes,
    recording:
      rideController === undefined
        ? undefined
        : {
            inProgress: () => rideInProgress(rideController.getSnapshot().phase),
            subscribe: (listener) => rideController.subscribe(listener),
          },
    reload: () => {
      globalThis.location.reload();
    },
  });
}

/**
 * The rider's own computer, looked up on every call rather than once — #387,
 * and since #553 the transport it goes through.
 *
 * ⚠️ **Inside the Android shell the request is Capacitor's native HTTP**, not
 * the WebView's `fetch`: validation 0002 Part AF measured the WebView blocking
 * plain `http:` to the rider's computer as mixed content, and the owner ruled
 * (#553) that it goes native, only to a private address written as numbers.
 * `camera/analysis-transport.ts` §`nativeAnalysisPort` is what holds it to
 * that. Behind the same `import()` as every other reach for
 * `@onyourleft/mobile`, so a browser downloads no line of Capacitor.
 */
async function buildRiderAnalysis(): Promise<() => ReturnType<typeof riderAnalysisPort>> {
  // The shell-or-browser choice is `riderAnalysisSource`'s, where a test can
  // see it; this passes the platform read and nothing else.
  return riderAnalysisSource(
    isNativeShell(platformCapacitor()),
    async () => (await import('@onyourleft/mobile')).capacitorAnalysisPost(),
    readAnalysisEndpoint,
  );
}

/**
 * A write-up asked of the rider's instance (#1102, ADR 0046 D-1): the ONE
 * production place it is built, so `check:wiring` reports
 * `createInstanceAnalysis` if this goes. Over the sealed session the Connect
 * screen keeps (#1192), through the one instance module (ADR 0036 D-3 (a)); a
 * device signed in to nothing is told so and sends nothing.
 *
 * The camera's consent is read at the press, as `buildRideAnalysis` reads it.
 * The recording is watched so the page lets go of a job while a ride is
 * recorded (ADR 0035 D-8), and the job carries on on the instance.
 *
 * `undefined` where there is no `localStorage` or no WebCrypto, as the
 * Connect screen's port.
 */
function buildInstanceAnalysis(
  camera: CameraController | undefined,
  rideController: RideController | undefined,
): InstanceAnalysisPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  const storage = localStorage;
  const sealed = heldSealedSession({
    storage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
  return createInstanceAnalysis({
    store: localStore(),
    athleteId: LOCAL_ATHLETE,
    connected: () => heldInstanceSession(storage) !== undefined,
    session: async () => jobSessionOf(await sealed()),
    cameraConsented: () => camera?.state().consent.local ?? false,
    now: () => unixSeconds(Math.floor(Date.now() / 1000)),
    pending: storage,
    syncBase: localStore(),
    // #1251: hosted is offered only where the instance last said it holds the
    // rider's own key and their consent naming it, and its masking list is
    // made current before every hosted job.
    hosted: {
      endpoint: () => readHostedOffer(storage, readInstanceAccount(storage)?.origin),
      sendGuard: (session) =>
        sendMaskingGuard(session.channel, session.token, () =>
          readMaskingGuard(localStore(), LOCAL_ATHLETE),
        ),
    },
    ...(rideController === undefined
      ? {}
      : {
          ride: {
            inProgress: () => rideInProgress(rideController.getSnapshot().phase),
            subscribe: (listener) => rideController.subscribe(listener),
          },
        }),
  });
}

/**
 * A hosted model service on the rider's own key, held by their instance
 * (#1251): the ONE production place its port is built, so `check:wiring`
 * reports `createHostedSettingsPort` if this goes. Over the sealed session the
 * Connect screen keeps (#1192) and the one instance module (ADR 0036 D-3 (a)):
 * every route it calls is sealed-only, so a device with no sealed session
 * sends nothing and the section says why.
 *
 * `undefined` where there is no `localStorage` or no WebCrypto, as the
 * Connect screen's port.
 */
function buildHostedSettings(): HostedSettingsPort | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  const storage = localStorage;
  return createHostedSettingsPort({
    session: heldSealedSession({
      storage,
      loadedFrom: loadedFrom(),
      signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
    }),
    storage,
    guard: () => readMaskingGuard(localStore(), LOCAL_ATHLETE),
  });
}

/**
 * The rider's instance, for the side camera's pictures (#1106): what the
 * Camera page asks about it, and the estimator that sends it a picture. The
 * ONE production place either is built.
 *
 * ⚠️ **What holds each hand-off, and the one nothing does.** The port's two
 * methods are watched by `check:wiring` (`side-instance-port.ts`), so a view
 * that stops calling one is a red run. The estimator reaches a pairing through
 * `chooseSideAnalyser`'s REQUIRED `instance` key, so leaving it out does not
 * compile. `shell/AppShell.test.tsx` holds the shell handing the port on to
 * the Camera page. **This file handing the port to the shell is held by
 * nothing but a reader**: `sidePictures` is an optional prop, as
 * `sidePairing` beside it is.
 *
 * ⚠️ **Sealed, or nothing.** Both go through the sealed session the Connect
 * screen keeps (`heldSealedSession`, #1192) and the one instance module (ADR
 * 0036 D-3 (a)): there is no plaintext call here to fall back to, so a device
 * with no sealed session sends no picture and the screen says so.
 *
 * `undefined` where there is no `localStorage` or no WebCrypto, as the
 * Connect screen's port.
 */
function buildSidePictures():
  | { readonly port: SideInstancePicturesPort; readonly estimator: () => SidePoseEstimator }
  | undefined {
  if (typeof localStorage === 'undefined' || globalThis.crypto?.subtle === undefined) {
    return undefined;
  }
  const storage = localStorage;
  const sealed = heldSealedSession({
    storage,
    loadedFrom: loadedFrom(),
    signingKey: () => ensureDeviceSigningKey(localStore(), LOCAL_ATHLETE),
  });
  // The instance signed in to NOW: what the rider agreed to is stored against
  // its address, so it does not carry over to another instance.
  const origin = (): string | undefined =>
    heldInstanceSession(storage) === undefined ? undefined : readInstanceAccount(storage)?.origin;
  return {
    port: {
      sideInstanceOrigin: origin,
      askHostedPictureService: hostedKeyServiceReader(sealed),
    },
    estimator: () =>
      instancePoseEstimator({
        // Read for every picture: switching it off stops the next one.
        choice: () => readSideInstanceChoice(origin()),
        session: async () => sidePictureSessionOf(await sealed()),
      }),
  };
}

/**
 * The camera, or nothing (#382).
 *
 * ⚠️ **`undefined` is an ordinary state and is the right answer surprisingly
 * often**: every browser without `navigator.mediaDevices` — which includes
 * every browser where the page is not a secure context, and a bundle opened
 * straight off the disk as `file://` is one. `CameraView` then renders an
 * explanation and **no control at all**, which is `DevicesView`'s rule: a
 * disabled button is removed from the tab order, so a keyboard user never
 * reaches it and never hears why.
 *
 * ⚠️ **Built once, here, and held by the shell for the life of the tab.**
 * `shell/AppShell.tsx` §`camera` says why: ADR 0029 D-5 requires the live
 * indicator to be showing wherever the rider is, so a camera whose lifetime
 * belonged to a route would go out the moment they navigated away from it.
 *
 * ⚠️ **Nothing here asks for a permission.** `CameraController` is constructed
 * with no consent and reaches the port only once the rider has agreed on the
 * Camera screen — #383's criterion that the permission is not requested at app
 * start, which no manifest can enforce and which a camera prompt on first
 * launch of a cycling app is the thing that gets an app uninstalled.
 *
 * ⚠️ **One port for both platforms, and no branch here.** Inside the Capacitor
 * shell the WebView's own `getUserMedia` is what opens the camera — Capacitor's
 * bridge answers the WebView's permission request by asking Android for the
 * runtime grant — so the browser adapter is the implementation on both.
 *
 * ⚠️ **The global is read in `camera/browser-camera.ts` rather than here**,
 * which is the one departure from this file's usual rule that it owns every
 * platform read. `camera/boundary.test.ts` says why: no camera platform name
 * may appear outside `apps/web/src/camera/`, and `navigator.mediaDevices` is
 * one of them.
 */
/**
 * The one owner of Android's secure window flag in this tab — #1061, ADR 0044
 * D-12 — built once and handed to the camera controller AND to a ride's
 * snapshots (#1063's review), so the two share one count.
 *
 * Inside the shell, `FLAG_SECURE` through `SecureWindowPlugin.java`, registered
 * in `MainActivity`; in a browser, over nothing, because a browser cannot stop
 * a screenshot — and the consent says so. Behind the same `import()` as every
 * other reach for `@onyourleft/mobile`, so a browser downloads no line of
 * Capacitor.
 */
async function buildSecureWindow(): Promise<SecureWindow> {
  // #1755: the Android shell only — the iOS app has no `SecureWindow` plugin.
  return new SecureWindow(
    await shellSecureWindowPort(platformCapacitor(), async () => import('@onyourleft/mobile')),
    documentForeground(),
  );
}

async function buildCameraController(
  analysis: () => ReturnType<typeof riderAnalysisPort>,
  secureWindow: SecureWindow,
): Promise<CameraController | undefined> {
  // ⚠️ Not called `mediaDevices`. `camera/boundary.test.ts` forbids that NAME
  // outside `apps/web/src/camera/`, and a local variable is a name — the scan
  // is deliberately about the word rather than about an import, because the
  // failure it prevents is a platform object being passed around under its own
  // name in a file that has no business holding one.
  const cameraDevices = platformMediaDevices();
  if (cameraDevices === undefined) {
    return undefined;
  }
  const port = browserCameraPort({
    devices: cameraDevices,
    grabber: canvasFrameGrabber(),
    secureContext: globalThis.isSecureContext,
  });
  // #384. The per-ride keep, over the same connection everything else uses.
  // ⚠️ Passing it is what makes a picture *able* to become durable; ADR 0029
  // D-2's default is still that it does not, because `keepThisRide` is
  // constructed off and `CameraController.turnOn` sets it off again at every
  // switch-on. A build with no local store passes nothing and cannot keep one
  // however it is called.
  const keep = keepThisRide({
    store: localStore(),
    athleteId: LOCAL_ATHLETE,
    newFrameId: () => cameraFrameId(globalThis.crypto.randomUUID()),
    now: browserClock,
  });
  // #387. The rider's own computer — `analysis` is looked up on every press
  // rather than once, so switching it off on the Camera screen stops the next
  // request. With nothing saved it answers `undefined` and nothing can be sent.
  if (!isNativeShell(platformCapacitor())) {
    // #1061, ADR 0044 D-12: the flag's owner, built over nothing in a browser
    // by `buildSecureWindow`.
    return new CameraController({ port, keep, analysis, secureWindow });
  }
  // #383. The **only** thing the shell changes is what a rider is told when
  // Android refuses: "open this device's settings" is right for a browser and
  // useless in a garage. The capture path is `browserCameraPort` on both
  // platforms, because inside the WebView that is what opens a camera — and a
  // native one would hand back the sensor's own JPEG, which is exactly what
  // ADR 0029 D-9's re-encode exists to avoid.
  //
  // Behind the same `import()` as every other reach for `@onyourleft/mobile`,
  // so a browser downloads no line of Capacitor.
  const mobile = await import('@onyourleft/mobile');
  // #1061, ADR 0044 D-12: Android's FLAG_SECURE while a camera picture is on
  // screen — `buildSecureWindow`'s, shared with a ride's snapshots.
  return new CameraController({
    port,
    keep,
    analysis,
    notices: (kind) => shellCameraNotice(kind, mobile.ANDROID_CAMERA_DENIED),
    secureWindow,
  });
}

async function render(athlete: AthleteRecord | undefined): Promise<void> {
  // #1103: a hosted key this device still holds from before is deleted before
  // anything is drawn, and the Camera page says so once.
  retireDeviceHostedKey(deviceRetiredKeyStorage());
  // Built once per tab, for the reason `buildCameraController` gives — and
  // before the platform, because the ride controller reads its presence (#390).
  const riderAnalysis = await buildRiderAnalysis();
  // #1063's review: one secure window for the tab, shared by the camera and a
  // ride's snapshots, so the snapshots hold it with no camera at all.
  const secureWindow = await buildSecureWindow();
  const camera = await buildCameraController(riderAnalysis, secureWindow);
  // #529. One per tab, like the camera: the tablet's pairing is held by the
  // port so that leaving the Camera screen to ride does not end it. None
  // where there is no WebRTC — both side-camera screens then say so.
  //
  // #530. Each pairing's pictures are looked at on THIS device by the pose
  // model in a worker, made on the first picture — so a pairing that never
  // films loads no model — and the framing reference is the local athlete's
  // (ADR 0033 D-7). ⚠️ The `analyse` option is optional, so leaving it out
  // here is well typed and `check:wiring` cannot see it (§Limits' third
  // entry): the pairing would carry pictures that nothing looked at.
  // `camera/side-link.test.ts` §"pictures" is what drives the option; this
  // line is what supplies it.
  const platform = await buildPlatform(capabilities, camera);
  const rideController = platform.rideController;
  // #1539: after the ride controller, whose recording stops a corridor read.
  const worldCorridorPort = buildWorldCorridorPort(rideController);
  // #1102: built once, after the ride controller it watches.
  const instanceAnalysis = buildInstanceAnalysis(camera, rideController);
  // #388. Each pairing's post-ride report, saved with the ride it filmed —
  // the ride controller is what says which ride that is, which is why the
  // pairing is built after it. ⚠️ `reports` is optional too, so leaving it out
  // is green in `check:wiring` for the same reason `analyse` is:
  // `camera/side-analysis.test.ts` §"the post-ride report" drives the option,
  // and this line is what supplies it.
  // With no ride controller there is no ride to save a report with, so none
  // is made.
  const sideReports =
    rideController === undefined
      ? undefined
      : sideReportKeeper({ rides: rideController, store: localStore(), athleteId: LOCAL_ATHLETE });
  // #2349. A ride the rider discarded takes the pictures they kept during it
  // (#384's "Keep the pictures from this ride"), which name no ride and are
  // already on the device. Like the keepers, it watches the ride controller,
  // so with none there is nothing to discard and none is made.
  if (rideController !== undefined) {
    discardKeptFramesWithTheRide({
      rides: rideController,
      store: localStore(),
      athleteId: LOCAL_ATHLETE,
      now: browserClock,
    });
  }
  // #1063. Each side-camera snapshot, held in this tab's memory and written
  // with the ride it joins, after that ride's save (ADR 0044 D-3) — so, like
  // the report, it needs the ride controller, and with none there is no ride
  // to keep one with and Save snapshot is not offered. ⚠️ Optional on
  // `AppShell`, so leaving it out is green in `check:wiring` (§Limits' third
  // entry): `views/SideCameraControl.test.tsx` §"#1063" drives the control
  // with a keeper over the real link, and this line is what supplies it.
  const sideSnapshots =
    rideController === undefined
      ? undefined
      : sideSnapshotKeeper({
          rides: rideController,
          store: localStore(),
          athleteId: LOCAL_ATHLETE,
          newFrameId: () => globalThis.crypto.randomUUID(),
          now: browserClock,
        });
  // #1106: built once, so every pairing asks the same sealed session.
  const sidePictures = buildSidePictures();
  const sidePairing = sideLinkAvailable()
    ? sidePairingPort({
        // #557: the tablet stays awake while it pairs and while it is paired.
        screenLock: browserScreenLockSource(platformWakeLock()),
        analyse: (control) => {
          // #553, ADR 0033 D-11: the rider's computer instead of this tablet's
          // model, only when the rider switched the side camera over to it AND
          // their computer is saved and switched on. Chosen once per pairing,
          // and re-read for every picture so switching off stops the next one.
          // #1106: or the rider's instance, sealed, when they switched the
          // side camera over to it and this device is signed in to one.
          const analyser = chooseSideAnalyser({
            onComputer: () => readSideAnalyserOnComputer(),
            computer: riderAnalysis,
            tablet: () => workerPoseEstimator(),
            onInstance: () =>
              readSideInstanceChoice(sidePictures?.port.sideInstanceOrigin()) !== undefined,
            instance: sidePictures?.estimator,
          });
          return new SideAnalysis({
            control,
            estimator: analyser.estimator,
            place: analyser.place,
            // #2175: the screen names the hosted service pictures go on to.
            hostedService:
              analyser.place === 'instance'
                ? () =>
                    sideInstanceHostedService(
                      readSideInstanceChoice(sidePictures?.port.sideInstanceOrigin()),
                    )
                : undefined,
            references: { store: localStore(), athleteId: LOCAL_ATHLETE },
            reports: sideReports,
          });
        },
      })
    : undefined;
  // Read once: two calls would be two reads of a global for one prop.
  const storage = platformStorage();
  // Built once: a port per render would make the Connect screen re-read the instance on every draw.
  const instance = buildInstancePort();
  // #955: built once, for the Connect screen's reason above.
  const moderation = buildModerationPort();
  // #2603: built once, for the Connect screen's reason above.
  const operate = buildOperatePort();
  // #910: what a moderator decided about this rider's account, and why.
  const statements = buildStatementsPort();
  // #1529: the riders this rider blocked, to undo a block by.
  const blocks = buildBlocksPort();
  // #1195: built once, so a second press joins the sync already running.
  const sync = buildSyncPort();
  // #1251: built once, for the Connect screen's reason above.
  const hostedSettings = buildHostedSettings();
  // #782: built once, for the Connect screen's reason above.
  const room = buildRoomPort(rideController);
  // #784, #785: built once, for the same reason.
  const rooms = buildRoomsPort();
  // #2710: AI bots, built once, for the same reason.
  const tactics = buildTacticsPort();
  // #946: the menus' sounds, over the ONE audio output the ride's sounds use
  // (one context for the app). The rider's choice is read at each press, so
  // Settings' switch is heard on the very next one.
  const menuSounds = createMenuSounds(sharedCueOutput(), () =>
    readMenuSoundPreference(deviceStorage()),
  );
  // #2058: the menus' music, over the same one output — its bus, its fade,
  // its mute. #2057's loop (`MENU_MUSIC_TRACK`).
  const menuMusic = createMenuMusic({
    output: sharedCueOutput(),
    track: MENU_MUSIC_TRACK,
    mix: () => readMusicAndMaster(deviceStorage()),
    createElement: () => new Audio(),
    schedule: (callback, ms) => {
      const timer = window.setTimeout(callback, ms);
      return () => {
        window.clearTimeout(timer);
      };
    },
    hidden: () => document.hidden,
    // #2253: the rider's own player, which the loop yields to — #2073's
    // `OtherPlayer`, in the Android shell only; none in a browser.
    riderPlayer: platform.otherPlayer,
    // #2357: in the Android shell only, its WebView's answer; none in a browser.
    autoplay: platform.menuMusicAutoplay,
  });
  // #2051: the Android launch splash is released two frames after the first
  // route commits, or at once if the first render throws (`shell/launch.tsx`).
  // #2053: the first-paint intro takes over from it in the same frame, and
  // animates out unless the first route is a ride route or the rider asked for
  // less motion (`shell/intro.ts`). Read then, from the route on screen.
  const launch = launchRelease(
    platform.launch,
    (callback) => {
      window.requestAnimationFrame(() => {
        callback();
      });
    },
    (failed) => {
      endIntro(document.getElementById(INTRO_ID), {
        firstRoute: matchHash(window.location.hash).route.id,
        lessMotion: window.matchMedia(LESS_MOTION_QUERY).matches,
        failed,
      });
    },
  );
  const root = createRoot(container, launchRootOptions(launch));
  const draw = (update: UpdateWatcher | undefined): void => {
    root.render(
      <StrictMode>
        <AppShell
          capabilities={capabilities}
          {...(update === undefined ? {} : { update })}
          {...(storage === undefined ? {} : { storage })}
          {...(platform.shell === undefined ? {} : { shell: platform.shell })}
          {...(platform.signal === undefined ? {} : { signal: platform.signal })}
          {...(platform.listChooser ? { listChooser: true } : {})}
          {...(platform.battery === undefined ? {} : { battery: platform.battery })}
          {...(platform.bluetoothAsk === undefined ? {} : { bluetoothAsk: platform.bluetoothAsk })}
          {...(platform.systemSettings === undefined
            ? {}
            : { systemSettings: platform.systemSettings })}
          {...(platform.steering === undefined ? {} : { steering: platform.steering })}
          nativeShell={isNativeShell(platformCapacitor())}
          shellKind={shellKind(platformCapacitor())}
          {...(camera === undefined ? {} : { camera })}
          {...(sidePairing === undefined ? {} : { sidePairing })}
          {...(sideSnapshots === undefined ? {} : { sideSnapshots })}
          rideSnapshots={buildRideSnapshotsPort(secureWindow)}
          {...(sidePictures === undefined ? {} : { sidePictures: sidePictures.port })}
          otherPlayer={platform.otherPlayer}
          settings={buildUnitsPort()}
          athleteMass={buildAthleteMassPort()}
          // ⚠️ The **stored** mass, read before the first paint, and passed on
          // undefaulted: `athlete/mass.ts` is the one place a missing one is
          // substituted, and a default applied here would be a second.
          {...(athlete?.mass === undefined ? {} : { riderMass: athlete.mass })}
          athleteKit={buildAthleteKitColourPort()}
          athleteRider={buildAthleteRiderBodyPort()}
          maskedWords={buildMaskedWordsPort()}
          calorieInputs={buildCalorieInputsPort()}
          riderText={buildRiderTextPort()}
          workoutGoals={buildWorkoutGoalsPort()}
          {...(instance === undefined ? {} : { instance })}
          {...(moderation === undefined ? {} : { moderation })}
          {...(operate === undefined ? {} : { operate })}
          {...(statements === undefined ? {} : { statements })}
          {...(blocks === undefined ? {} : { blocks })}
          {...(sync === undefined ? {} : { sync })}
          {...(hostedSettings === undefined ? {} : { hostedSettings })}
          {...(room === undefined ? {} : { room })}
          {...(rooms === undefined ? {} : { rooms })}
          {...(tactics === undefined ? {} : { tactics })}
          // #623: the stored kit colour, undefaulted — `game/bicycle.ts`
          // §`riderKitFor` is the one place a missing one becomes the house kit.
          {...(athlete?.kitColour === undefined ? {} : { kitColour: athlete.kitColour })}
          // #2839: which rider is drawn, undefaulted likewise — `game/rider-body.ts`
          // §`riderBodyFor` is the one place a missing one becomes the default.
          // ⚠️ Through `riderChoiceOf` (the owner's ruling of 2026-11-20): the
          // rider's one Female / Male choice is `calorieSex` when it is set,
          // else `riderBody`, so Settings, the game and the calorie estimate
          // read a row whose two fields disagree the same way.
          riderBody={riderChoiceOf(athlete)}
          // ⚠️ The **stored** preference, read before the first paint. The
          // fallback is `DEFAULT_UNIT_SYSTEM` and it is applied in exactly one
          // place — `AppShell`'s own default — so "a row with no setting" and
          // "no row at all" read the same, which is what they mean.
          {...(athlete?.units === undefined ? {} : { units: athlete.units })}
          rideController={rideController}
          menuSounds={menuSounds}
          menuMusic={menuMusic}
          transfer={buildTransferPort(worldCorridorPort, sideSnapshots, platform.restorationHold)}
          library={buildLibraryPort()}
          detail={buildDetailPort()}
          {...(instanceAnalysis === undefined ? {} : { instanceAnalysis })}
          analysis={buildAnalysisPort()}
          segments={buildSegmentPort()}
          match={buildMatchPort()}
          routes={buildRoutePort(worldCorridorPort)}
          // #2008, #2734: roads from the rider's instance, else from the
          // in-browser engine, else none and straight lines.
          routing={buildRouting()}
          heights={buildRouteHeights()}
          terrain={browserTerrainConfig()}
          openWorld={buildOpenWorldStartPort()}
          // #3184: read on the device only when a new route is opened.
          ridingPlace={async () => ridingPlace(localStore(), LOCAL_ATHLETE)}
          workouts={buildWorkoutPort()}
          efforts={buildEffortPort()}
          boards={buildLeaderboardPort()}
          game={buildGamePort(rideController, buildGhostPort(), worldCorridorPort)}
          gameTrainer={buildGameTrainerPort(rideController)}
          gameRenderer={loadGameRenderer}
          screenLock={browserScreenLockSource(platformWakeLock())}
          map={loadMapPort}
          basemap={browserBasemapConfig()}
        />
        {/* #2051: after `AppShell`, so its effect runs once the route has committed. */}
        <FirstRender onRendered={launch.rendered} />
      </StrictMode>,
    );
  };
  // ⚠️ **The first paint does not wait for the service worker — #418, measured.**
  // This used to `await workerRegistration` BEFORE rendering, which put the
  // round trip for `sw.js` in front of the first contentful paint of every
  // visit. On a cold first visit over a shared 1.6 Mb/s, 150 ms link with the
  // CPU throttled 4×, that await was the whole of the measurable cost:
  // median FCP 1804 ms as it was, 1700 ms rendering first (−104 ms), and
  // 1688 ms with registration ALSO deferred to `window.load` — 12 ms more,
  // inside the spread of the runs. So the render moved and the registration
  // did not: see the second comment on {@link workerRegistration} below, and
  // ADR 0024's 2026-09-21 amendment for the method and every figure.
  //
  // What the watcher and `persist()` need is the registration, and they get it
  // a moment later: the tree is drawn again with the watcher once one exists.
  // An update offer cannot be missed by arriving late — `createUpdateWatcher`
  // reads the registration's `waiting` and `installing` workers when it is
  // made, which is exactly when it was made before this change.
  draw(undefined);
  // #674: every group but Home is a chunk of its own. Loading them once the
  // browser is idle after the first paint keeps them off Home's critical path
  // and off the rider's first press of Ride, which would otherwise show
  // "Loading this page…" for React's reveal throttle (`shell/lazy-view.tsx`
  // §`lazyView`). A failure here is swallowed and asked again on the visit —
  // on every later visit too, since #871 (`lazyView` §"Why a failed view is
  // rebuilt").
  afterFirstPaint(() => {
    preloadViewGroups(VIEW_GROUPS);
  });
  // #1431: what has been in Recently deleted for 30 days is removed for good
  // each time the app opens. Nothing runs while it is closed; the list leaves
  // an expired ride out on its own until this has run. A failure is not the
  // rider's problem — the next open tries again.
  afterFirstPaint(() => {
    void localStore()
      .purgeRecentlyDeleted(LOCAL_ATHLETE, unixSeconds(Math.floor(Date.now() / 1000)))
      .catch(() => 0);
  });
  const registered = await workerRegistration;
  const update = buildUpdateWatcher(registered, rideController);
  if (registered.kind === 'registered') {
    // ⚠️ **Only once a worker registered, and ADR 0024 D-5 is why**: Chrome
    // grants persistence silently on a heuristic that includes the site having
    // been installed, which needs the manifest (#405) AND this worker (#406) —
    // so the request is made at the moment it has a chance of being granted
    // rather than on every load of every browser. In a browser that has no
    // service worker at all, `persist()` is a permission prompt arriving out of
    // nowhere, and the rides there stay on the best-effort tier with the
    // Settings panel saying so.
    //
    // Not awaited: a rider waits for no permission before the first paint, and
    // `requestPersistence` resolves on every path rather than rejecting.
    void requestPersistenceOnce(storage);
  }
  if (update !== undefined) {
    draw(update);
  }
}

/**
 * Run `work` once the browser is idle, or after two seconds whatever happens —
 * `requestIdleCallback`'s own `timeout`. Where it is absent, a plain timer.
 */
function afterFirstPaint(work: () => void): void {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(work, { timeout: 2000 });
  } else {
    window.setTimeout(work, 1000);
  }
}

/**
 * Register the service worker, so a cold start with the network off renders
 * the app (#406).
 *
 * ⚠️ **A literal import and a direct call, on purpose.** `check:wiring` cannot
 * see a call made through a string key or a non-literal dynamic import
 * (`scripts/check-wiring.mjs` §Limits), so routing this through either and
 * reading a green gate as proof it is wired would be exactly the false pass
 * #278 exists to catch. Deleting this call turns `check:wiring` red.
 *
 * ⚠️ **Started here and awaited only inside `render`**, which is already
 * asynchronous. The app has worked with no worker since it existed and must
 * carry on doing so — registration is an improvement to a *later* visit, never
 * a precondition for this one — and `registerServiceWorker` resolves on every
 * path rather than rejecting, so awaiting it cannot fail a start-up. What the
 * outcome is needed for is #407: a registration is what an update watcher
 * watches, and `RegistrationOutcome.failed` is what a future notice would
 * read.
 *
 * ⚠️ **Still at module evaluation, NOT deferred to `window.load` — #418, and
 * that was measured rather than argued.** The worry was that `install`'s
 * `cache.addAll` over the whole asset graph (27 files, 3.09 MiB uncompressed)
 * would compete for a slow link with the chunks the first paint needs. On a
 * cold first visit — a fresh Chromium profile, one shared throttled link of
 * 1.6 Mb/s down and 150 ms round trip serving gzip, the CPU throttled 4×,
 * nine runs each — it does not, measurably: the entry chunk is fetched before
 * the worker is even registered, and `load` fires before the first paint.
 * Deferring registration to `load` moved median FCP by 12 ms over simply not
 * awaiting it (1688 ms against 1700 ms) and median offline-ready by 9 ms
 * (7574 ms against 7565 ms to `navigator.serviceWorker.ready`). Both are inside
 * the runs' own spread, so neither is read as signal in either direction:
 * deferring bought nothing measurable, and the simpler code is kept. Offline-
 * ready is the number the rider #391's finding 4 names, in a basement on an
 * unreliable link, which is why it was measured at all. On a fast link (9 Mb/s, 40 ms, no CPU throttle) the two differ
 * by nothing at all (392 ms each). ADR 0024's 2026-09-21 amendment has the
 * method and every run.
 *
 * `import.meta.env.BASE_URL` rather than `/`: the worker's scope is the base
 * path this build was compiled for, so a deployment under a subdirectory
 * registers a worker that controls its own subtree and not the whole origin.
 */
const workerRegistration = registerServiceWorker({
  container: platformServiceWorkerContainer(),
  // ⚠️ ADR 0024 D-4. Asked through the one function in this client that
  // answers it, so the worker and the BLE transport cannot disagree about
  // which platform this is.
  nativeShell: isNativeShell(platformCapacitor()),
  script: `${import.meta.env.BASE_URL}sw.js`,
  scope: import.meta.env.BASE_URL,
});

/**
 * Establish this device's athlete row, then render (#184).
 *
 * The ordering, the swallowed failure and the reasons for both are in
 * `local-athlete.ts` §{@link renderAfterAthlete}, which is where they can be
 * tested — this file is the composition root and has no test, which is exactly
 * how #184 survived four milestones.
 *
 * It awaits one read and at most one write on a connection `buildLibraryPort`
 * opens anyway, so it adds no failure this start-up did not already have.
 */
void renderAfterAthlete(
  async () => ensureLocalAthlete(localStore(), unixSeconds(Math.floor(Date.now() / 1000))),
  render,
);
