// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The native shell's ride controller — the one that keeps the process
 * alive** ([#524](https://github.com/openzigs/onyourleft/issues/524); on iOS,
 * [#1765](https://github.com/openzigs/onyourleft/issues/1765)).
 *
 * ## Why this is a module and not four lines in `main.tsx`
 *
 * `keepAlive` and `notificationPermission` are OPTIONAL options on
 * `createRideController`, because a browser has neither. An optional option
 * nobody supplies is the third entry in `check-wiring.mjs` §Limits, and
 * `main.tsx` has no test harness: until this module, a `main.tsx` that stopped
 * handing the shell's controller its keep-alive was green in
 * `check:wiring` and in every test — which is #524's own defect, one line
 * further up. So the shell's controller is built HERE, where both halves are
 * held:
 *
 * - **`check:wiring`** watches `ride/`, so a `main.tsx` that stopped calling
 *   {@link createShellRideController} or {@link shellKeepAlive} is a red
 *   `WIRE001`/`WIRE002` on this file.
 * - **`shell-ride-controller.test.ts`** drives the controller this builds,
 *   through the REAL `@onyourleft/mobile` adapters, down to a scripted
 *   `RecordingServicePlugin` (Android) or `RideKeepAlivePlugin` (iOS), and
 *   reads that a ride's start and stop reach the plugin's `start` and `stop`.
 *
 * What neither can see is `main.tsx` calling this on the browser path instead
 * of the shell's, or not at all behind a branch that is never taken; the shell
 * branch is `isNativeShell`, which the browser gate cannot enter. That residue
 * is validation 0002 A5, on a phone, and #1767's 2-hour run on iOS.
 *
 * ## Why the mobile module is a parameter
 *
 * `main.tsx` reaches `@onyourleft/mobile` only through an `import()` behind
 * `isNativeShell`, so a browser downloads no line of Capacitor
 * (`camera/shell-camera.test.ts` §"a browser downloads no line of Capacitor").
 * A static import here would undo that for every visitor. The TYPE is named,
 * which the compiler erases; the functions arrive as the loaded module.
 */

import type * as Mobile from '@onyourleft/mobile';
import type { TransportTraits } from '@onyourleft/sensors';
import type { RecordingSessionId } from '@onyourleft/store';

import { shellKind, type CapacitorGlobal } from '../support/capacitor';
import {
  createRideController,
  type RideController,
  type RideControllerOptions,
} from './controller';
import type { RideKeepAlivePort } from './keep-alive-port';
import { transportSeed, type RememberedSensors } from './remembered-sensors';

/** What the shell's controller needs from `@onyourleft/mobile`, in either shell. */
export type ShellRecordingService = Pick<
  typeof Mobile,
  | 'capacitorRecordingServicePlugin'
  | 'recordingServiceKeepAlive'
  | 'recordingServiceNotificationPermission'
  | 'capacitorRideKeepAlivePlugin'
  | 'rideKeepAlive'
  | 'capacitorRideRestorationPlugin'
  | 'rideRestoration'
>;

/**
 * What the iOS keep-alive needs to hold the ride's sensors for CoreBluetooth
 * state restoration — #1763: the transport's traits, which say whether this
 * platform can bring a ride's links back after the app was ended, and the
 * sensors this phone remembers, which are the ones it reconnects to (#2669).
 */
export interface ShellRestoration {
  readonly traits: Pick<TransportTraits, 'canRestoreConnectionsInBackground'>;
  readonly remembered: RememberedSensors;
}

/**
 * The two options a shell adds to its ride controller, and only a shell, and
 * on iOS the release of a restoration hold no ride is keeping — #1763.
 */
export type ShellKeepAlive = Pick<RideControllerOptions, 'keepAlive' | 'notificationPermission'> & {
  /**
   * #1763: let go of the sensors held for state restoration, unless the ride
   * controller is keeping the process alive. `createShellRideController`
   * calls it where the ride controller has nothing to keep alive and so never
   * calls `letRideSleep`, once no recovered ride on offer could be continued:
   * as the app opens, and after a recovered ride is saved or discarded.
   *
   * ⚠️ The relaunch case. iOS relaunches the app for a held sensor after
   * ending it mid-ride (`RideRestorationCentral.swift` keeps the hold on that
   * launch), and the ride comes back as a recovered one, which the opening
   * carries on when it is the one the hold named (`relaunchedSession`).
   * Should that not happen and the rider
   * save or discard it instead, this lets the strap and the trainer go;
   * without it every later relaunch for them would keep the hold again.
   */
  readonly releaseHold?: () => void;
  /**
   * #1763: hold again with the remembered sensors as they are now, while a
   * ride is kept alive. Called after the rider forgets a sensor mid-ride, so
   * the restoring central lets go of it rather than holding its link up, and
   * asking for it again after it drops, until the ride ends.
   */
  readonly holdAgain?: () => void;
  /**
   * #1763: let go of the sensors held for restoration, and of the recording
   * the hold names, whatever is kept alive. *Erase everything* calls it: the
   * recording it names is gone, and a relaunch must not find its id.
   */
  readonly forgetHold?: () => void;
  /**
   * #1763: where the hold reads the recording it names, which
   * `createShellRideController` gives as its controller's
   * `recordingSession`. Read as each hold is sent; none until it is given.
   */
  readonly nameRecording?: (recording: () => RecordingSessionId | undefined) => void;
  /**
   * #1763: hold again, while kept alive, if the recording the hold names has
   * changed since it was sent: a ride started, or continued, in a joined
   * room whose hold named none.
   */
  readonly holdIfRenamed?: () => void;
  /**
   * #1763, the owner's ruling of 2026-12-01: the recording whose hold iOS
   * relaunched the app to bring back. On that launch, and only on it, that
   * recovered ride, and no other, carries on recording with no press: on each
   * load of the web view in that process while the hold still names it
   * (#3630). `undefined` on any other launch, for a hold that named no
   * recording, once the hold is let go of or names another, and on a refusal.
   */
  readonly relaunchedSession?: () => Promise<string | undefined>;
};

/**
 * The ride controller inside a native shell: `options` plus the shell's
 * keep-alive, {@link shellKeepAlive}. With `undefined` — a native shell that
 * names no known platform — the controller asks nothing, as a browser's does.
 *
 * The keep-alive is spread after `options`, whose type has neither key, so
 * nothing in `options` can replace it.
 *
 * ⚠️ **And the remembered sensors, which are REQUIRED here** — #2669. On
 * `RideControllerOptions` they are optional, because a browser has none, so
 * a `main.tsx` that stopped passing them would be green in `check:wiring` for
 * the reason this module exists. Required, it is a type error. The sensors
 * are reconnected as the controller is built, which is the app opening:
 * `restoreRemembered` asks the transport for nothing when none are kept.
 */
export function createShellRideController(
  keepAlive: ShellKeepAlive | undefined,
  options: Omit<RideControllerOptions, 'keepAlive' | 'notificationPermission' | 'remembered'> & {
    readonly remembered: RememberedSensors;
  },
): ShellRideController {
  const {
    releaseHold,
    holdAgain,
    forgetHold,
    nameRecording,
    holdIfRenamed,
    relaunchedSession,
    ...ports
  } = keepAlive ?? {};
  // #1763's review: asked first, whatever the opening goes on to find.
  // #3630: the central tells every load of the web view in the relaunched
  // process, while its hold still names the recording, so a page loaded again
  // after its content process ended in the background carries the ride on
  // too, rather than offering it back (`RideRestoration.relaunch(_:after:)`).
  const relaunch: Promise<string | undefined> =
    relaunchedSession === undefined ? Promise.resolve(undefined) : relaunchedSession();
  const controller = createRideController({ ...options, ...ports });
  const restored = controller.restoreRemembered();
  const forget = forgetHold ?? ((): void => undefined);
  if (releaseHold === undefined) {
    return Object.assign(controller, {
      restored,
      holdChecked: Promise.resolve(),
      forgetHold: forget,
    });
  }
  // The hold names the recording being written, read as each hold is sent.
  nameRecording?.(() => controller.getSnapshot().recordingSession);
  // A ride started or continued while a joined room already held the
  // sensors, under no recording: hold again, naming it.
  if (holdIfRenamed !== undefined) {
    const start = controller.start.bind(controller);
    controller.start = async () => {
      await start();
      holdIfRenamed();
    };
  }
  const continuable = () => controller.getSnapshot().recoverable.filter((ride) => ride.canContinue);
  // #1763: one rule for every way the hold can outlive its ride. It is let go
  // only once no ride on offer could be continued: a continuable ride may
  // still be carried on, and continuing it needs its sensors held. So a save
  // that failed, a discard Recently deleted could not keep, or dealing with
  // one of two rides on offer, keeps the hold for the ride still there.
  const releaseUnlessContinuable = (): void => {
    if (continuable().length === 0) {
      releaseHold();
    }
  };
  // The recovered-ride exits, which leave the ride controller's phase `idle`
  // and so never reach `letRideSleep`. Each re-reads the offer before it
  // answers. One refused mid-ride is kept by the hold's own guard.
  const saveRecovered = controller.saveRecovered.bind(controller);
  const discardRecovered = controller.discardRecovered.bind(controller);
  const continueRecovered = controller.continueRecovered.bind(controller);
  controller.continueRecovered = async (id) => {
    const continued = await continueRecovered(id);
    holdIfRenamed?.();
    return continued;
  };
  controller.saveRecovered = async (id) => {
    const saved = await saveRecovered(id);
    releaseUnlessContinuable();
    return saved;
  };
  controller.discardRecovered = async (id) => {
    const gone = await discardRecovered(id);
    releaseUnlessContinuable();
    return gone;
  };
  // A sensor the rider forgets mid-ride is let go of by the restoring central
  // too: it is held again with what the rider left.
  if (holdAgain !== undefined) {
    const unpair = controller.unpair.bind(controller);
    controller.unpair = async (id) => {
      await unpair(id);
      holdAgain();
    };
  }
  // As the app opens. With no ride the rider could continue, nothing will
  // ever be kept alive, so nothing will ever let the hold go: it goes now. A
  // store that will not read offers nothing, so it releases too.
  // `relaunchedSession` never rejects (`holdingSensors`).
  //
  // ⚠️ When iOS relaunched the app to bring back the ride it ended, that ride
  // and no other is carried on recording with no press (the owner's ruling
  // of 2026-12-01 on #1763): the recovered ride whose id the hold named, and
  // only if it can be continued. Continued, which brings it back paused with
  // the gap kept as a pause, then resumed, so samples reach the recording
  // store again from the relaunch. It asks the trainer for nothing: a
  // recovered ride carries no workout and no target, and ERG stays the
  // rider's act in the foreground (D-15, #1764).
  //
  // Anything else is offered back as before: any launch but that relaunch, a
  // relaunch for a joined room's hold (which names no recording), an older
  // interrupted ride on offer beside or instead of the named one, and a named
  // ride that cannot be continued. The hold is then kept while a ride on offer
  // could be continued, and let go of otherwise.
  const holdChecked = Promise.all([controller.refreshRecoverable(), relaunch]).then(
    async ([, session]) => {
      const ended =
        session === undefined
          ? undefined
          : continuable().find((ride) => String(ride.id) === session);
      if (ended !== undefined && (await controller.continueRecovered(ended.id))) {
        await controller.resume();
        return;
      }
      releaseUnlessContinuable();
    },
  );
  return Object.assign(controller, { restored, holdChecked, forgetHold: forget });
}

/**
 * The keep-alive of the shell this is — #524, #1755, #1765.
 *
 * - **Android**: `RecordingService.java`'s `connectedDevice` foreground
 *   service (#524) and the notification permission its notification needs
 *   (#526), both over ONE `RecordingService` plugin, as `MainActivity`
 *   registers one.
 * - **iOS**: `RideKeepAlivePlugin.swift` (#1765), spike S1's V1. There is no
 *   notification to ask about, so no `notificationPermission`, and the iOS
 *   app never says Android's refusal (#3239). And, where the transport's
 *   traits say connections are restored in the background (#1763), the ride's
 *   sensors held for restoration while it is kept alive: {@link holdingSensors}.
 * - **A native shell that names no known platform**: `undefined`. Each plugin
 *   is registered by one shell only, and a call to one the shell lacks fails
 *   inside the bridge (`support/capacitor.ts` §`shellKind`).
 */
export function shellKeepAlive(
  capacitor: CapacitorGlobal | undefined,
  mobile: ShellRecordingService,
  restoration: ShellRestoration,
): ShellKeepAlive | undefined {
  switch (shellKind(capacitor)) {
    case 'android': {
      const recordingService = mobile.capacitorRecordingServicePlugin();
      return {
        keepAlive: mobile.recordingServiceKeepAlive(recordingService),
        notificationPermission: mobile.recordingServiceNotificationPermission(recordingService),
      };
    }
    case 'ios': {
      const keepAlive = mobile.rideKeepAlive(mobile.capacitorRideKeepAlivePlugin());
      // #1763 (and #1762's deferred criterion): the reconnect path reads the
      // trait. A transport that cannot restore its links holds nothing.
      if (!restoration.traits.canRestoreConnectionsInBackground) {
        return { keepAlive };
      }
      const restore = mobile.rideRestoration(mobile.capacitorRideRestorationPlugin());
      return holdingSensors(keepAlive, restore, restoration.remembered);
    }
    case undefined:
      return undefined;
  }
}

/**
 * The iOS keep-alive, which also holds the ride's sensors for CoreBluetooth
 * state restoration while the ride is kept alive — #1763. The held sensors are
 * the remembered ones (#2669) as the ride starts, which are the ones the app
 * reconnects to when iOS relaunches it.
 *
 * ⚠️ **The keep-alive is asked first and nothing is awaited before it**
 * (`controller.ts` §`syncKeepAlive`, #531's review). A refused hold is
 * swallowed: it leaves a ride that iOS will not bring back after ending the
 * app, which is a degraded ride and not the "keep the screen on" that
 * `keepAliveFailed` tells the rider, since the screen being on does not stop
 * iOS reclaiming memory.
 *
 * ⚠️ A sensor paired for the first time DURING the ride is not held until the
 * next ride: the list is read as the ride is kept alive, once.
 */
function holdingSensors(
  keepAlive: RideKeepAlivePort,
  restore: Mobile.RideRestoration,
  remembered: RememberedSensors,
): Required<
  Pick<
    ShellKeepAlive,
    | 'keepAlive'
    | 'releaseHold'
    | 'holdAgain'
    | 'forgetHold'
    | 'nameRecording'
    | 'holdIfRenamed'
    | 'relaunchedSession'
  >
> {
  const sensors = transportSeed(remembered);
  /** The recording the controller is writing, which each hold names. */
  let recording = (): RecordingSessionId | undefined => undefined;
  /**
   * The recording the last hold sent named; nothing since the last release.
   * Wrapped, because a hold that named no recording (a room's) is one sent.
   */
  let sent: { readonly named: RecordingSessionId | undefined } | undefined;
  const release = (): void => {
    sent = undefined;
    void Promise.resolve()
      .then(async () => restore.release())
      .catch(() => undefined);
  };
  // Whether the ride controller is keeping the process alive, and so has the
  // sensors held. ⚠️ Not only a ride in progress: `controller.ts`
  // §`syncKeepAlive` keeps it alive for a ride (`recording`, `paused`), for
  // the writes of one that is `finishing`, and for a joined group-ride room
  // (#782), so a room joined with no ride holds the sensors too. That is the
  // span `letRideSleep` ends, and so the span `releaseHold` must not cut
  // short. A room's hold names no recording, so a relaunch for it carries no
  // ride on, and the opening lets it go unless a ride on offer could be
  // continued by the rider.
  let keptAlive = false;
  /** Hold the remembered sensors as they are now; nothing, when there are none. */
  const holdTheSensors = (held: boolean): void => {
    // After the keep-alive, and nothing it does can reach the ride: a throw
    // reading the list is caught with a refused hold.
    void Promise.resolve()
      .then(async () => {
        const ids = sensors().map((sensor) => sensor.id);
        if (ids.length > 0) {
          // Read now, not as the keep-alive was asked: by this turn the
          // controller has its recorder (`controller.ts` §`start`).
          const named = recording();
          sent = { named };
          await restore.hold(ids, named);
        } else if (held) {
          // The rider forgot the last one: hold nothing. Never `hold([])`
          // before a hold, which would start a central, and a central
          // raises the Bluetooth prompt unasked.
          sent = undefined;
          await restore.release();
        }
      })
      .catch(() => undefined);
  };
  const port: RideKeepAlivePort = {
    keepRideAlive: async () => {
      keptAlive = true;
      const kept = keepAlive.keepRideAlive();
      holdTheSensors(false);
      return kept;
    },
    letRideSleep: async () => {
      keptAlive = false;
      const slept = keepAlive.letRideSleep();
      release();
      return slept;
    },
  };
  return {
    keepAlive: port,
    releaseHold: () => {
      if (!keptAlive) release();
    },
    holdAgain: () => {
      if (keptAlive) holdTheSensors(true);
    },
    // Whatever is kept alive: the recording the hold named may be erased.
    forgetHold: release,
    nameRecording: (read) => {
      recording = read;
    },
    // Only once a hold was sent: one still on its way reads the recording
    // as it goes, and is never sent twice.
    holdIfRenamed: () => {
      if (keptAlive && sent !== undefined && sent.named !== recording()) {
        holdTheSensors(true);
      }
    },
    relaunchedSession: async () => restore.relaunchedSession().catch(() => undefined),
  };
}

/**
 * The shell's ride controller, and its restore of the remembered sensors as
 * the app opens — #2672, so the steering controller is reconnected after them
 * and inside what they leave of the budget (`shell-steering-controller.ts`).
 * `restoreRemembered` never rejects, so neither does this.
 */
export type ShellRideController = RideController & {
  readonly restored: Promise<void>;
  /**
   * #1763: settled once the app's opening has decided whether to let go of a
   * restoration hold left from a ride iOS ended (see `releaseHold`). Never
   * rejects; resolved at once where nothing is held.
   */
  readonly holdChecked: Promise<void>;
  /**
   * #1763: let go of any restoration hold and the recording it names, for
   * *Erase everything* (`transfer/erase-device.ts`). Does nothing where
   * nothing is held.
   */
  readonly forgetHold: () => void;
};
