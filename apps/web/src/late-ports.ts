// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ports only a lazily loaded view uses, built after the first paint — #4147.
 *
 * `main.tsx` is the composition root, and everything it imports statically is
 * in the entry chunk: what a phone downloads, parses and compiles before Home
 * can paint. #674 (PR #868) moved every view but Home out of it, and the entry
 * chunk fell from 333 kB to 136 kB gzip. It then grew back past 200 kB, and the
 * views were not why: the ports `main.tsx` built for them were. The instance's
 * sealed session and every screen's port over it, the rooms, the side camera's
 * pairing and its analysis, and the AI write-up were a third of the app's own
 * code in that chunk, and no Home control reaches any of them.
 *
 * So they are built here, in a chunk `main.tsx` loads with a literal
 * `import()` — literal because `check:wiring` follows a literal specifier and
 * cannot follow any other (docs/agents/wiring-gate.md §4j). Each builder below
 * is still THE one production place its port is built, and `check:wiring`
 * still reports its `create…` if it goes.
 *
 * ## Why a view never reads a port that has not arrived
 *
 * `main.tsx` hands `AppShell` a stand-in for each of these at the first render
 * (`shell/late-slot.ts`), and fills it from here when this chunk arrives.
 * `AppShell` passes them to views and reads none of them itself, and every
 * view that reads one is in a group under `shell/lazy/`. `main.tsx` makes
 * every group's load wait for this chunk too (`shell/lazy-view.tsx`
 * §`viewsAlsoWaitFor`), so a view that can read a stand-in is never rendered
 * before the stand-in is filled. A chunk that does not arrive is that view's
 * "Could not load this page", as a group's own chunk is.
 *
 * ## Which exist
 *
 * Whether a port exists at all is decided in `main.tsx`, before this chunk is
 * asked for, because `AppShell` is given a stand-in or nothing at the first
 * render: the sealed ports where there is a `localStorage` to keep a sign-in in
 * and WebCrypto to sign with, the two room ports where there is a
 * `localStorage`, and the side camera's pairing where there is WebRTC. Where
 * they are absent the screens say they cannot connect here rather than
 * offering a control that cannot work, as they did before. So every builder
 * here takes the storage it needs and answers a port, never `undefined`.
 */

import { readMaskingGuard } from '@onyourleft/analysis';
import { unixSeconds } from '@onyourleft/domain';
import { ensureDeviceSigningKey, webCryptoSha256, type openActivityStore } from '@onyourleft/store';

import type { riderAnalysisPort } from './camera/analysis-transport';
import {
  instancePoseEstimator,
  readSideInstanceChoice,
  sideInstanceHostedService,
  sidePictureSessionOf,
} from './camera/instance-pose';
import { poseWorker, workerPoseEstimator } from './camera/pose-estimator';
import type { CameraController } from './camera/session';
import { chooseSideAnalyser, readSideAnalyserOnComputer } from './camera/side-analyser';
import { SideAnalysis } from './camera/side-analysis';
import type { SidePoseEstimator } from './camera/side-analysis-port';
import type { SideInstancePicturesPort } from './camera/side-instance-port';
import { sidePairingPort } from './camera/side-link';
import type { SidePairingPort } from './camera/side-pairing-port';
import type { SideReportKeepingPort } from './camera/side-report-port';
import { loadPoseNoticesDocument } from './credits/notices-document';
import { raceRouteOf } from './detail/race-consent';
import { createModelTacticsPort, type ModelTacticsPort } from './game/lap-race/model-tactics-port';
import { browserScreenLockSource, platformWakeLock } from './game/hud/wake-lock';
import { createBlocksPort, type BlocksPort } from './instance/blocks-port';
import { createEventsPort, type EventsPort } from './instance/events-port';
import { createGhostPort, type GhostPort } from './instance/ghost-port';
import { hostedKeyServiceReader } from './instance/hosted-service';
import type { LoadedFrom } from './instance/instance-pin';
import {
  createInstancePort,
  heldInstanceSession,
  heldSealedSession,
  type InstancePort,
} from './instance/instance-port';
import { createLeaderboardPort, type LeaderboardPort } from './instance/leaderboard-port';
import { createModerationPort, type ModerationPort } from './instance/moderation-port';
import { createOperatePort, type OperatePort } from './instance/operate-port';
import { createPacerPort, type PacerPort } from './instance/pacer-port';
import { readInstanceAccount } from './instance/sign-in';
import { createStatementsPort, type StatementsPort } from './instance/statements-port';
import { createSyncPort, type SyncPort } from './instance/sync-port';
import { ensureLocalAthlete, LOCAL_ATHLETE } from './local-athlete';
import { documentForegroundPort } from './net/foreground-port';
import { createRoomPort, type RoomPort } from './net/room-port';
import { createRoomsPort, type RoomsPort } from './net/rooms-port';
import { rideInProgress, type RideController } from './ride/controller';
import { loadBuiltInCourse } from './rooms/built-in-course';
import {
  createHostedSettingsPort,
  readHostedOffer,
  sendMaskingGuard,
} from './ride-analysis/hosted-settings';
import type { HostedSettingsPort } from './ride-analysis/hosted-settings-port';
import { createInstanceAnalysis } from './ride-analysis/instance-analysis';
import type { InstanceAnalysisPort } from './ride-analysis/instance-analysis-port';
import { jobSessionOf } from './ride-analysis/instance-job';
import { rideSummaryOf } from './ride-analysis/ride-summary';

/** What `main.tsx` built first, and what every port here is built over. */
export interface LateShared {
  /** The tab's one store, `main.tsx` §`localStore`. */
  readonly store: () => ReturnType<typeof openActivityStore>;
  /** Where this copy of the app was loaded from (#1192, ADR 0047 D-11). */
  readonly loadedFrom: LoadedFrom;
  readonly camera: CameraController | undefined;
  readonly rideController: RideController | undefined;
  /** The rider's own computer, looked up on every call (#387, #553). */
  readonly riderAnalysis: () => ReturnType<typeof riderAnalysisPort>;
  /** Each side-camera pairing's post-ride report keeper (#388); none with no ride controller. */
  readonly sideReports: SideReportKeepingPort | undefined;
}

/** {@link LateShared}, and the `localStorage` a sign-in is kept in. */
interface LateContext extends LateShared {
  readonly storage: Storage;
}

/** The ports over the sealed session: built where there is `localStorage` and WebCrypto. */
export interface SealedPorts {
  readonly instance: InstancePort;
  readonly moderation: ModerationPort;
  readonly operate: OperatePort;
  readonly statements: StatementsPort;
  readonly blocks: BlocksPort;
  readonly sync: SyncPort;
  readonly hostedSettings: HostedSettingsPort;
  readonly instanceAnalysis: InstanceAnalysisPort;
  readonly sidePictures: SideInstancePicturesPort;
  readonly boards: LeaderboardPort;
  readonly ghosts: GhostPort;
  readonly pacers: PacerPort;
  readonly tactics: ModelTacticsPort;
  readonly events: EventsPort;
}

/** The room ports: built where there is `localStorage`. */
export interface StoredPorts {
  readonly room: RoomPort;
  readonly rooms: RoomsPort;
}

/** Which parts `main.tsx` decided exist — see the file header's "Which exist". */
export interface LateParts {
  /** `localStorage`, where WebCrypto is present too: the sealed ports are built over it. */
  readonly sealed: Storage | undefined;
  /** `localStorage`: the room ports are built over it. */
  readonly stored: Storage | undefined;
  /** Whether there is WebRTC for the side camera's pairing. */
  readonly sidePairing: boolean;
}

/** What this chunk builds; each part only where `main.tsx` asked for it. */
export interface LatePorts {
  readonly sealed: SealedPorts | undefined;
  readonly stored: StoredPorts | undefined;
  readonly sidePairing: SidePairingPort | undefined;
}

/** Every port here, once, for the parts `main.tsx` decided exist. */
export function buildLatePorts(shared: LateShared, parts: LateParts): LatePorts {
  const context = parts.sealed === undefined ? undefined : { ...shared, storage: parts.sealed };
  const roomContext = parts.stored === undefined ? undefined : { ...shared, storage: parts.stored };
  // #1106: built once, so every pairing asks the same sealed session.
  const sidePictures = context === undefined ? undefined : buildSidePictures(context);
  // #4283: built before the sync port, which sweeps through it after every sync.
  const boards = context === undefined ? undefined : buildLeaderboardPort(context);
  return {
    sealed:
      context === undefined || sidePictures === undefined || boards === undefined
        ? undefined
        : {
            // Built once: a port per render would make the Connect screen re-read the instance on every draw.
            instance: buildInstancePort(context),
            // #955: built once, for the Connect screen's reason above.
            moderation: buildModerationPort(context),
            // #2603: built once, for the Connect screen's reason above.
            operate: buildOperatePort(context),
            // #910: what a moderator decided about this rider's account, and why.
            statements: buildStatementsPort(context),
            // #1529: the riders this rider blocked, to undo a block by.
            blocks: buildBlocksPort(context),
            // #1195: built once, so a second press joins the sync already running.
            sync: buildSyncPort(context, boards),
            // #1251: built once, for the Connect screen's reason above.
            hostedSettings: buildHostedSettings(context),
            // #1102: built once, after the ride controller it watches.
            instanceAnalysis: buildInstanceAnalysis(context),
            sidePictures: sidePictures.port,
            boards,
            ghosts: buildGhostPort(context),
            pacers: buildPacerPort(context),
            // #2710: AI bots, built once, for the same reason.
            tactics: buildTacticsPort(context),
            // #5132: built once, so the navigation's answer stands for its five minutes.
            events: buildEventsPort(context),
          },
    stored:
      roomContext === undefined
        ? undefined
        : {
            // #782: built once, for the Connect screen's reason above.
            room: buildRoomPort(roomContext),
            // #784, #785: built once, for the same reason.
            rooms: buildRoomsPort(roomContext),
          },
    sidePairing: parts.sidePairing ? buildSidePairing(shared, sidePictures) : undefined,
  };
}

/** The side camera's pictures to the rider's instance: the port, and the estimator a pairing uses. */
interface SidePictures {
  readonly port: SideInstancePicturesPort;
  readonly estimator: () => SidePoseEstimator;
}

/**
 * The tablet's side-camera pairing (#529), one per tab, like the camera: the
 * pairing is held by the port so that leaving the Camera screen to ride does
 * not end it. None where there is no WebRTC — both side-camera screens then
 * say so.
 *
 * #530. Each pairing's pictures are looked at on THIS device by the pose model
 * in a worker, made on the first picture — so a pairing that never films loads
 * no model — and the framing reference is the local athlete's (ADR 0033 D-7).
 * ⚠️ The `analyse` option is optional, so leaving it out here is well typed and
 * `check:wiring` cannot see it (§Limits' third entry): the pairing would carry
 * pictures that nothing looked at. `camera/side-link.test.ts` §"pictures" is
 * what drives the option; this function is what supplies it.
 *
 * #388. ⚠️ `reports` is optional too, so leaving it out is green in
 * `check:wiring` for the same reason `analyse` is:
 * `camera/side-analysis.test.ts` §"the post-ride report" drives the option,
 * and this function is what supplies it.
 */
function buildSidePairing(c: LateShared, sidePictures: SidePictures | undefined): SidePairingPort {
  return sidePairingPort({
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
        computer: c.riderAnalysis,
        tablet: () =>
          workerPoseEstimator(() => {
            // #4777: the runtime's licence texts are fetched and kept with it,
            // so that Credits can show them offline from here on. Not waited
            // for: the model does not need them, and Credits says when it has none.
            loadPoseNoticesDocument().catch(() => undefined);
            return poseWorker();
          }),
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
        references: { store: c.store(), athleteId: LOCAL_ATHLETE },
        reports: c.sideReports,
      });
    },
  });
}

/**
 * AI bots in a lap race (#2710, ADR 0071): the ONE production place the
 * tactics port is built, so `check:wiring` reports `createModelTacticsPort` if
 * this goes. Over the sealed session the Connect screen keeps (#1192) and the
 * one instance module (ADR 0036 D-3 (a)): the tactics routes are sealed-only,
 * so a device with no sealed session sends nothing, and its races are seeded.
 */
function buildTacticsPort(c: LateContext): ModelTacticsPort {
  const sealed = heldSealedSession({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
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

/**
 * The Connect screen's port (#777): the ONE production place an instance port
 * is built, so `check:wiring` reports `createInstancePort` if this goes.
 */
function buildInstancePort(c: LateContext): InstancePort {
  return createInstancePort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    ensureLocalAthlete: () =>
      ensureLocalAthlete(c.store(), unixSeconds(Math.floor(Date.now() / 1000))),
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
  });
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
 * review).
 */
function buildSyncPort(c: LateContext, boards: LeaderboardPort): SyncPort {
  return createSyncPort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
    store: c.store,
    athleteId: LOCAL_ATHLETE,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    rideSummary: rideSummaryOf(c.store(), LOCAL_ATHLETE),
    newDocumentId: () => globalThis.crypto.randomUUID(),
    // #331: the race offer is decided here, against this device's zones.
    raceRoute: raceRouteOf(c.store(), LOCAL_ATHLETE, webCryptoSha256),
    // #4283: what a zone added since now covers comes off the instance.
    afterSync: () => boards.sweepZones(),
  });
}

/**
 * The trainer game's way to the AI pacer (#2712, ADR 0072): the ONE production
 * place a pacer port is built, so `check:wiring` reports `createPacerPort` if
 * this goes. Over the sealed session the Connect screen keeps, through the one
 * instance module (ADR 0036 D-3 (a)); a device with no instance is offered no
 * AI pacer and sends nothing.
 */
function buildPacerPort(c: LateContext): PacerPort {
  return createPacerPort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
  });
}

/**
 * The trainer game's way to another rider's ghost (#331): the ONE production
 * place a ghost port is built, so `check:wiring` reports `createGhostPort` if
 * this goes. Over the sealed session the Connect screen keeps, through the one
 * instance module (ADR 0036 D-3 (a)); a device with no instance is offered no
 * such ghost and sends nothing.
 */
function buildGhostPort(c: LateContext): GhostPort {
  return createGhostPort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
  });
}

/**
 * The segment screens' way to the rider's instance's segments and boards
 * (#68): the ONE production place a leaderboard port is built, so
 * `check:wiring` reports `createLeaderboardPort` if this goes. Over the sealed
 * session the Connect screen keeps, through the one instance module (ADR 0036
 * D-3 (a)); a device with no instance is offered none of it and sends nothing.
 */
function buildLeaderboardPort(c: LateContext): LeaderboardPort {
  return createLeaderboardPort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
    store: c.store,
    athleteId: LOCAL_ATHLETE,
  });
}

/**
 * The Moderation screen's port (#955): the ONE production place a moderation
 * port is built, so `check:wiring` reports `createModerationPort` if this goes.
 * Over the session the Connect screen keeps, through the one instance module
 * (ADR 0036 D-3 (a)); a device signed in to nothing sends nothing.
 */
function buildModerationPort(c: LateContext): ModerationPort {
  // Every moderator route is sealed and signed by this device's key (#1192).
  return createModerationPort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
  });
}

/**
 * The Operate area's port (#2603): the ONE production place an operate port
 * is built, so `check:wiring` reports `createOperatePort` if this goes. Over
 * the session the Connect screen keeps, sealed, through the one instance
 * module (ADR 0036 D-3 (a)); a device signed in to nothing sends nothing.
 */
function buildOperatePort(c: LateContext): OperatePort {
  // Every Operate route is sealed and signed by this device's key (#2602).
  return createOperatePort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
  });
}

/**
 * The statements of reasons about this rider's account (#910): the ONE
 * production place a statements port is built, so `check:wiring` reports
 * `createStatementsPort` if this goes. Over the instance this device
 * connected to, through the one instance module (ADR 0036 D-3 (a)); a device
 * connected to none sends nothing. It signs a suspended rider's way-out
 * session with this device's key, as signing in does.
 */
function buildStatementsPort(c: LateContext): StatementsPort {
  return createStatementsPort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    ensureLocalAthlete: () =>
      ensureLocalAthlete(c.store(), unixSeconds(Math.floor(Date.now() / 1000))),
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
  });
}

/**
 * The riders this rider blocked (#1529): the ONE production place a blocks
 * port is built, so `check:wiring` reports `createBlocksPort` if this goes.
 * Over the session the Connect screen keeps, sealed and signed by this
 * device's key, through the one instance module (ADR 0036 D-3 (a)); a device
 * signed in to nothing sends nothing.
 */
function buildBlocksPort(c: LateContext): BlocksPort {
  return createBlocksPort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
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
 */
function buildRoomPort(c: LateContext): RoomPort {
  const { rideController } = c;
  return createRoomPort({
    storage: c.storage,
    // #1210: the ticket is sealed, signed by this device's key (ADR 0047 D-7 phase 2).
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
    foreground: documentForegroundPort({ document, window }),
    ...(rideController === undefined ? {} : { keepAlive: () => rideController.keepAliveForRoom() }),
  });
}

/**
 * The group rides planned on the rider's instance (#5132, ADR 0128): the ONE
 * production place the port is built. Sealed only, through the one instance
 * module, and a device signed in to nothing sends nothing.
 */
function buildEventsPort(c: LateContext): EventsPort {
  return createEventsPort({
    storage: c.storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
  });
}

/**
 * A rider's rooms (#784, #785): making one on your own route, joining one by
 * its code, starting a race and reading its result — the ONE production place
 * a rooms port is built, so `check:wiring` reports `createRoomsPort` if this
 * goes. Over the instance this device signed in to, through the one instance
 * module (ADR 0036 D-3 (a)); the privacy zones a route is checked against are
 * read from this device's store, before anything is sent.
 */
function buildRoomsPort(c: LateContext): RoomsPort {
  return createRoomsPort({
    storage: c.storage,
    // #1210: every room route is sealed, signed by this device's key (ADR 0047 D-7 phase 2).
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
    zones: () => c.store().listPrivacyZones(LOCAL_ATHLETE),
    // #4590, ADR 0115: a room on a built-in course is read from this bundle.
    builtInCourse: (id) => loadBuiltInCourse(id),
  });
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
 */
function buildInstanceAnalysis(c: LateContext): InstanceAnalysisPort {
  const { storage, camera, rideController } = c;
  const sealed = heldSealedSession({
    storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
  });
  return createInstanceAnalysis({
    store: c.store(),
    athleteId: LOCAL_ATHLETE,
    connected: () => heldInstanceSession(storage) !== undefined,
    session: async () => jobSessionOf(await sealed()),
    cameraConsented: () => camera?.state().consent.local ?? false,
    now: () => unixSeconds(Math.floor(Date.now() / 1000)),
    pending: storage,
    syncBase: c.store(),
    // #1251: hosted is offered only where the instance last said it holds the
    // rider's own key and their consent naming it, and its masking list is
    // made current before every hosted job.
    hosted: {
      endpoint: () => readHostedOffer(storage, readInstanceAccount(storage)?.origin),
      sendGuard: (session) =>
        sendMaskingGuard(session.channel, session.token, () =>
          readMaskingGuard(c.store(), LOCAL_ATHLETE),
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
 */
function buildHostedSettings(c: LateContext): HostedSettingsPort {
  const { storage } = c;
  return createHostedSettingsPort({
    session: heldSealedSession({
      storage,
      loadedFrom: c.loadedFrom,
      signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
    }),
    storage,
    guard: () => readMaskingGuard(c.store(), LOCAL_ATHLETE),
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
 */
function buildSidePictures(c: LateContext): SidePictures {
  const { storage } = c;
  const sealed = heldSealedSession({
    storage,
    loadedFrom: c.loadedFrom,
    signingKey: () => ensureDeviceSigningKey(c.store(), LOCAL_ATHLETE),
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
