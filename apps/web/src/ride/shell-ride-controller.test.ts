// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The shell → controller → plugin link for #524 (Android) and #1765 (iOS),
 * which `check:wiring` cannot follow and `main.tsx` has no harness for. Each
 * case builds the controller as `main.tsx` does,
 * `createShellRideController(shellKeepAlive(capacitor, mobile, restoration), …)`.
 *
 * ⚠️ The adapters are the REAL ones from `@onyourleft/mobile`; only the
 * Capacitor plugin at the bottom is scripted, because `registerPlugin` answers
 * nothing outside a device. So a ride's start and stop are read where the Java
 * or the Swift would receive them — as `RecordingServicePlugin.start` and
 * `.stop`, or `RideKeepAlivePlugin.start` and `.stop` — and the
 * test fails if any link above that is cut: the module no longer handing the
 * controller a keep-alive, the adapter no longer calling the plugin, or the
 * controller no longer asking.
 */

import {
  recordingServiceKeepAlive,
  recordingServiceNotificationPermission,
  rideKeepAlive,
  rideRestoration,
  type NotificationPermissionState,
  type RecordingServicePlugin,
  type RideKeepAlivePlugin,
  type RideRestorationPlugin,
} from '@onyourleft/mobile';
import { deviceId } from '@onyourleft/sensors';
import { createSimulator } from '@onyourleft/sensors/simulator';
import { activityId, lapId, recordingSessionId } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { RecordingCheckpointStore } from '../recording/recorder';
import { RIDE_NOTIFICATION_REFUSED, type RideSavePort } from './controller';
import { createRememberedSensors, type RememberedSensors } from './remembered-sensors';
import {
  createShellRideController,
  shellKeepAlive,
  type ShellKeepAlive,
  type ShellRecordingService,
  type ShellRestoration,
} from './shell-ride-controller';

const android = { isNativePlatform: () => true, getPlatform: () => 'android' };
const ios = { isNativePlatform: () => true, getPlatform: () => 'ios' };

let harness: StoreHarness;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  await harness.destroy();
});

function checkpointStore(): RecordingCheckpointStore {
  return {
    putRecordingSession: async (record) =>
      harness.write(async (store) => store.putRecordingSession(record)),
    appendRecordingChunk: async (chunk) =>
      harness.write(async (store) => store.appendRecordingChunk(chunk)),
    readRecordingSessions: async (owner) =>
      harness.write(async (store) => store.readRecordingSessions(owner)),
    recoverRecording: async (owner, id) =>
      harness.write(async (store) => store.recoverRecording(owner, id)),
    deleteRecordingSession: async (owner, id) =>
      harness.write(async (store) => store.deleteRecordingSession(owner, id)),
  };
}

/** `RecordingServicePlugin` as the bridge would answer, logging every call. */
function scriptedPlugin(
  answer: {
    readonly start?: () => Promise<void>;
    readonly permission?: NotificationPermissionState;
  } = {},
): RecordingServicePlugin & { readonly calls: string[] } {
  const calls: string[] = [];
  const state = answer.permission ?? 'granted';
  return {
    calls,
    start: () => {
      calls.push('start');
      return answer.start === undefined ? Promise.resolve() : answer.start();
    },
    stop: () => {
      calls.push('stop');
      return Promise.resolve();
    },
    notificationPermission: () => {
      calls.push('check');
      return Promise.resolve({ state });
    },
    requestNotificationPermission: () => {
      calls.push('request');
      return Promise.resolve({ state: 'granted' });
    },
  };
}

/** `RideKeepAlivePlugin.swift` as the bridge would answer, logging every call. */
function scriptedIosPlugin(
  backgroundModes: readonly string[] = ['bluetooth-central'],
): RideKeepAlivePlugin & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    start: () => {
      calls.push('start');
      return Promise.resolve({ backgroundModes: [...backgroundModes] });
    },
    stop: () => {
      calls.push('stop');
      return Promise.resolve();
    },
  };
}

/**
 * `RideRestorationPlugin` as the bridge would answer, logging every call — #1763.
 * `held` is what `RideRestorationCentral.swift` keeps on disk: `heldAtLaunch`
 * names what a launch iOS made for the central starts with, as that launch keeps it.
 */
function scriptedRestorationPlugin(
  hold: () => Promise<void> = async () => Promise.resolve(),
  heldAtLaunch: readonly string[] = [],
): RideRestorationPlugin & { readonly calls: unknown[]; readonly held: () => readonly string[] } {
  const calls: unknown[] = [];
  let held = [...heldAtLaunch];
  return {
    calls,
    held: () => held,
    hold: async (options) => {
      calls.push(['hold', options.ids]);
      await hold();
      held = [...options.ids];
    },
    release: () => {
      calls.push('release');
      held = [];
      return Promise.resolve();
    },
  };
}

/** The mobile module as `main.tsx` loads it, with only the plugins scripted. */
function shellWith(
  plugin: RecordingServicePlugin,
  iosPlugin: RideKeepAlivePlugin = scriptedIosPlugin(),
  restorationPlugin: RideRestorationPlugin = scriptedRestorationPlugin(),
): {
  readonly mobile: ShellRecordingService;
  readonly constructed: () => number;
  readonly constructedIos: () => number;
  readonly constructedRestoration: () => number;
} {
  let constructed = 0;
  let constructedIos = 0;
  let constructedRestoration = 0;
  return {
    mobile: {
      capacitorRecordingServicePlugin: () => {
        constructed += 1;
        return plugin;
      },
      recordingServiceKeepAlive,
      recordingServiceNotificationPermission,
      capacitorRideKeepAlivePlugin: () => {
        constructedIos += 1;
        return iosPlugin;
      },
      rideKeepAlive,
      capacitorRideRestorationPlugin: () => {
        constructedRestoration += 1;
        return restorationPlugin;
      },
      rideRestoration,
    },
    constructed: () => constructed,
    constructedIos: () => constructedIos,
    constructedRestoration: () => constructedRestoration,
  };
}

/**
 * What `main.tsx` hands `shellKeepAlive` beside the module — #1763: the
 * transport's restoration trait and the remembered sensors.
 */
function restorationOf(
  canRestoreConnectionsInBackground: boolean,
  remembered: RememberedSensors = createRememberedSensors(undefined),
): ShellRestoration {
  return { traits: { canRestoreConnectionsInBackground }, remembered };
}

/** Restoration as the iOS transport declares it since #1763. */
const RESTORING = restorationOf(true);

function controllerOver(
  keepAlive: ShellKeepAlive | undefined,
  sessionPrefix = 'shell-ride',
  rideSave?: RideSavePort,
) {
  const { transport, bench } = createSimulator({ devices: [] });
  let sessions = 0;
  return createShellRideController(keepAlive, {
    transport,
    store: checkpointStore(),
    athleteId: ATHLETE_A,
    newSessionId: () => {
      sessions += 1;
      return recordingSessionId(`${sessionPrefix}-${String(sessions)}`);
    },
    now: () => bench.now,
    // #2669: required in the shell. A memory with no storage, holding nothing.
    remembered: createRememberedSensors(undefined),
    ...(rideSave === undefined ? {} : { rideSave }),
  });
}

/** Let fire-and-forget calls and the permission question settle. */
async function settle(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

describe('#524 — the shell’s ride controller reaches RecordingServicePlugin', () => {
  it('starts the service when a ride starts, keeps it through a pause, and stops it once', async () => {
    const plugin = scriptedPlugin();
    const shell = shellWith(plugin);
    const controller = controllerOver(shellKeepAlive(android, shell.mobile, RESTORING));
    await settle();
    expect(plugin.calls).toEqual([]);

    await controller.start();
    await settle();
    expect(plugin.calls.filter((call) => call === 'start')).toEqual(['start']);

    await controller.pause();
    await controller.resume();
    await settle();
    expect(plugin.calls.filter((call) => call === 'start' || call === 'stop')).toEqual(['start']);

    controller.armStop();
    await controller.confirmStop();
    controller.dispose();
    await settle();
    expect(plugin.calls.filter((call) => call === 'start' || call === 'stop')).toEqual([
      'start',
      'stop',
    ]);
    // One plugin for the service and its notification, as `MainActivity` registers one.
    expect(shell.constructed()).toBe(1);
    expect(shell.constructedIos()).toBe(0);
  });

  it('asks the notification question of the same plugin — #526', async () => {
    const plugin = scriptedPlugin({ permission: 'prompt' });
    const controller = controllerOver(shellKeepAlive(android, shellWith(plugin).mobile, RESTORING));
    await controller.start();
    await settle();
    // The service first and never behind the dialog; a grant re-starts it.
    expect(plugin.calls).toEqual(['start', 'check', 'request', 'start']);
    controller.dispose();
  });

  it('records the ride when the plugin refuses to start the service', async () => {
    const plugin = scriptedPlugin({
      start: () =>
        Promise.reject(
          new Error(
            'The Bluetooth permission is not granted, so the recording service cannot start',
          ),
        ),
    });
    const controller = controllerOver(shellKeepAlive(android, shellWith(plugin).mobile, RESTORING));
    await controller.start();
    await settle();
    expect(controller.getSnapshot().phase).toBe('recording');
    controller.armStop();
    await controller.confirmStop();
    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(plugin.calls.filter((call) => call === 'start' || call === 'stop')).toEqual([
      'start',
      'stop',
    ]);
    controller.dispose();
  });
});

describe('#1765 — the iOS app’s ride controller reaches RideKeepAlivePlugin', () => {
  it('starts the keep-alive when a ride starts, keeps it through a pause, and stops it once', async () => {
    const recordingService = scriptedPlugin();
    const iosPlugin = scriptedIosPlugin();
    const shell = shellWith(recordingService, iosPlugin);
    const controller = controllerOver(shellKeepAlive(ios, shell.mobile, RESTORING));
    await settle();
    expect(iosPlugin.calls).toEqual([]);

    await controller.start();
    await settle();
    expect(iosPlugin.calls).toEqual(['start']);
    // Read back through the ride: recording, and the keep-alive not refused.
    expect(controller.getSnapshot().phase).toBe('recording');
    expect(controller.getSnapshot().keepAliveFailed).toBe(false);

    await controller.pause();
    await controller.resume();
    await settle();
    expect(iosPlugin.calls).toEqual(['start']);

    controller.armStop();
    await controller.confirmStop();
    controller.dispose();
    await settle();
    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(iosPlugin.calls).toEqual(['start', 'stop']);
    // #1755: Android's `RecordingService` is never built in the iOS app.
    expect(shell.constructedIos()).toBe(1);
    expect(shell.constructed()).toBe(0);
    expect(recordingService.calls).toEqual([]);
  });

  it('records the ride, and tells the rider, in a build that does not declare bluetooth-central', async () => {
    const iosPlugin = scriptedIosPlugin([]);
    const controller = controllerOver(
      shellKeepAlive(ios, shellWith(scriptedPlugin(), iosPlugin).mobile, RESTORING),
    );
    await controller.start();
    await settle();
    expect(controller.getSnapshot().phase).toBe('recording');
    // #647: the refusal is the rider's "keep the screen on", not a lost ride.
    expect(controller.getSnapshot().keepAliveFailed).toBe(true);
    controller.armStop();
    await controller.confirmStop();
    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(iosPlugin.calls).toEqual(['start', 'stop']);
    controller.dispose();
  });

  it('gives a native shell that names no known platform no keep-alive, and builds no plugin', async () => {
    const shell = shellWith(scriptedPlugin());
    expect(
      shellKeepAlive({ isNativePlatform: () => true }, shell.mobile, RESTORING),
    ).toBeUndefined();
    expect(shellKeepAlive(undefined, shell.mobile, RESTORING)).toBeUndefined();
    expect(shell.constructed()).toBe(0);
    expect(shell.constructedIos()).toBe(0);
    // And that controller records with nothing to ask, as a browser's does.
    const controller = controllerOver(undefined);
    await controller.start();
    await settle();
    expect(controller.getSnapshot().phase).toBe('recording');
    expect(controller.getSnapshot().keepAliveFailed).toBe(false);
    controller.dispose();
  });

  it('still starts the service, and not the iOS plugin, in the Android shell', async () => {
    const plugin = scriptedPlugin();
    const iosPlugin = scriptedIosPlugin();
    const shell = shellWith(plugin, iosPlugin);
    const controller = controllerOver(shellKeepAlive(android, shell.mobile, RESTORING));
    await controller.start();
    await settle();
    expect(plugin.calls.filter((call) => call === 'start')).toEqual(['start']);
    expect(iosPlugin.calls).toEqual([]);
    expect(shell.constructed()).toBe(1);
    expect(shell.constructedIos()).toBe(0);
    controller.dispose();
  });
});

/**
 * #1763: the iOS keep-alive holds the ride's sensors for CoreBluetooth state
 * restoration — the reconnect path reading `canRestoreConnectionsInBackground`
 * (#1762's deferred criterion). Read where the Swift would receive it, as
 * `RideRestorationPlugin.hold` and `.release`.
 */
describe('#1763 — the iOS ride holds its sensors for state restoration', () => {
  function remembering(): RememberedSensors {
    const remembered = createRememberedSensors(undefined);
    remembered.remember({ id: deviceId('STRAP-UUID'), name: 'Strap', role: 'heart-rate' });
    remembered.remember({ id: deviceId('TRAINER-UUID'), name: 'Trainer', role: 'trainer' });
    // The steering controller is not a ride sensor, and is not held.
    remembered.remember({ id: deviceId('PAD-UUID'), name: 'Pad', role: 'controller' });
    return remembered;
  }

  it('holds the remembered sensors while the ride is kept alive, and releases them once it ends', async () => {
    const restorationPlugin = scriptedRestorationPlugin();
    const iosPlugin = scriptedIosPlugin();
    const shell = shellWith(scriptedPlugin(), iosPlugin, restorationPlugin);
    const controller = controllerOver(
      shellKeepAlive(ios, shell.mobile, restorationOf(true, remembering())),
    );
    await controller.holdChecked;
    await settle();
    // Opening with no ride to continue lets go of any hold left from before.
    expect(restorationPlugin.calls).toEqual(['release']);

    await controller.start();
    await settle();
    expect(restorationPlugin.calls).toEqual(['release', ['hold', ['STRAP-UUID', 'TRAINER-UUID']]]);
    expect(iosPlugin.calls).toEqual(['start']);

    await controller.pause();
    await controller.resume();
    controller.armStop();
    await controller.confirmStop();
    controller.dispose();
    await settle();
    expect(restorationPlugin.calls).toEqual([
      'release',
      ['hold', ['STRAP-UUID', 'TRAINER-UUID']],
      'release',
    ]);
    expect(restorationPlugin.held()).toEqual([]);
    expect(iosPlugin.calls).toEqual(['start', 'stop']);
    expect(shell.constructedRestoration()).toBe(1);
  });

  it('asks for no hold on a ride with no remembered sensors, which would raise the Bluetooth prompt', async () => {
    const restorationPlugin = scriptedRestorationPlugin();
    const shell = shellWith(scriptedPlugin(), scriptedIosPlugin(), restorationPlugin);
    const controller = controllerOver(shellKeepAlive(ios, shell.mobile, restorationOf(true)));
    await controller.holdChecked;
    await controller.start();
    await settle();
    controller.armStop();
    await controller.confirmStop();
    controller.dispose();
    await settle();
    // The opening's release and the ride's; never a hold.
    expect(restorationPlugin.calls).toEqual(['release', 'release']);
  });

  it('holds nothing where the transport says its links are not restored', async () => {
    const restorationPlugin = scriptedRestorationPlugin();
    const iosPlugin = scriptedIosPlugin();
    const shell = shellWith(scriptedPlugin(), iosPlugin, restorationPlugin);
    const controller = controllerOver(
      shellKeepAlive(ios, shell.mobile, restorationOf(false, remembering())),
    );
    await controller.start();
    await settle();
    controller.armStop();
    await controller.confirmStop();
    controller.dispose();
    await settle();
    // The keep-alive still runs; restoration is never built, let alone asked.
    expect(iosPlugin.calls).toEqual(['start', 'stop']);
    expect(restorationPlugin.calls).toEqual([]);
    expect(shell.constructedRestoration()).toBe(0);
  });

  it('records the ride, and does not tell the rider to keep the screen on, when the hold is refused', async () => {
    const restorationPlugin = scriptedRestorationPlugin(async () =>
      Promise.reject(new Error('"RideRestoration" plugin is not implemented on ios')),
    );
    const controller = controllerOver(
      shellKeepAlive(
        ios,
        shellWith(scriptedPlugin(), scriptedIosPlugin(), restorationPlugin).mobile,
        restorationOf(true, remembering()),
      ),
    );
    await controller.start();
    await settle();
    expect(controller.getSnapshot().phase).toBe('recording');
    expect(controller.getSnapshot().keepAliveFailed).toBe(false);
    controller.dispose();
  });

  it('records the ride when reading the remembered sensors throws', async () => {
    const throwing: RememberedSensors = {
      ...remembering(),
      list: () => {
        throw new Error('storage refused');
      },
    };
    const restorationPlugin = scriptedRestorationPlugin();
    const controller = controllerOver(
      shellKeepAlive(
        ios,
        shellWith(scriptedPlugin(), scriptedIosPlugin(), restorationPlugin).mobile,
        restorationOf(true, throwing),
      ),
    );
    await controller.holdChecked;
    await controller.start();
    await settle();
    expect(controller.getSnapshot().phase).toBe('recording');
    expect(controller.getSnapshot().keepAliveFailed).toBe(false);
    // The opening's release only: no hold was asked for.
    expect(restorationPlugin.calls).toEqual(['release']);
    controller.dispose();
  });

  describe('a ride iOS ended, recovered after the relaunch it made for the central', () => {
    const HELD = ['STRAP-UUID', 'TRAINER-UUID'];

    /** A ride left mid-way, as iOS ending the app mid-ride leaves one. */
    async function aRideIosEnded(): Promise<string> {
      const first = controllerOver(undefined, 'ended-by-ios');
      await first.start();
      first.dispose();
      return 'ended-by-ios-1';
    }

    /** The app's opening after that relaunch, the hold still on disk. */
    async function relaunched() {
      const id = await aRideIosEnded();
      const restorationPlugin = scriptedRestorationPlugin(undefined, HELD);
      const iosPlugin = scriptedIosPlugin();
      const controller = controllerOver(
        shellKeepAlive(
          ios,
          shellWith(scriptedPlugin(), iosPlugin, restorationPlugin).mobile,
          restorationOf(true, remembering()),
        ),
        'after-relaunch',
        {
          store: {
            putFinishedRide: async (ride) =>
              harness.write(async (store) => store.putFinishedRide(ride)),
          },
          newActivityId: () => activityId('recovered-ride'),
          newLapId: () => lapId('recovered-lap'),
          timeZone: 'Europe/London',
        },
      );
      await controller.holdChecked;
      await settle();
      const offered = controller.getSnapshot().recoverable.map((ride) => String(ride.id));
      return { id, offered, restorationPlugin, iosPlugin, controller };
    }

    it('keeps the hold while the recovered ride is offered', async () => {
      const { id, offered, restorationPlugin, controller } = await relaunched();
      expect(offered).toContain(id);
      expect(restorationPlugin.calls).toEqual([]);
      expect(restorationPlugin.held()).toEqual(HELD);
      controller.dispose();
    });

    it('releases the hold when the recovered ride is saved rather than continued', async () => {
      const { id, restorationPlugin, iosPlugin, controller } = await relaunched();
      expect(await controller.saveRecovered(recordingSessionId(id))).toBe('saved');
      await settle();
      // Read back through the store and the ride: saved, no longer offered,
      // and the hold gone.
      const activity = await harness.write(async (store) =>
        store.getActivity(ATHLETE_A, activityId('recovered-ride')),
      );
      expect(activity).toBeDefined();
      expect(controller.getSnapshot().recoverable.map((ride) => String(ride.id))).not.toContain(id);
      expect(restorationPlugin.calls).toEqual(['release']);
      expect(restorationPlugin.held()).toEqual([]);
      // Nothing was kept alive: saving is not riding.
      expect(iosPlugin.calls).toEqual([]);
      controller.dispose();
    });

    it('releases the hold when the recovered ride is discarded rather than continued', async () => {
      const { id, restorationPlugin, iosPlugin, controller } = await relaunched();
      expect(await controller.discardRecovered(recordingSessionId(id))).toBe(true);
      await settle();
      expect(controller.getSnapshot().recoverable.map((ride) => String(ride.id))).not.toContain(id);
      expect(restorationPlugin.calls).toEqual(['release']);
      expect(restorationPlugin.held()).toEqual([]);
      expect(iosPlugin.calls).toEqual([]);
      controller.dispose();
    });

    it('holds again, and releases nothing, when the recovered ride is continued', async () => {
      const { id, restorationPlugin, iosPlugin, controller } = await relaunched();
      expect(await controller.continueRecovered(recordingSessionId(id))).toBe(true);
      await settle();
      expect(restorationPlugin.calls).toEqual([['hold', HELD]]);
      expect(restorationPlugin.held()).toEqual(HELD);
      expect(iosPlugin.calls).toEqual(['start']);
      controller.dispose();
    });

    it('never lets go of a ride in progress when a stale offer is saved or discarded mid-ride', async () => {
      const { id, restorationPlugin, controller } = await relaunched();
      await controller.start();
      await settle();
      expect(controller.getSnapshot().phase).toBe('recording');
      // Refused mid-ride, as the ride controller refuses both.
      await controller.saveRecovered(recordingSessionId(id));
      expect(await controller.discardRecovered(recordingSessionId(id))).toBe(false);
      await settle();
      expect(restorationPlugin.calls).toEqual([['hold', HELD]]);
      expect(restorationPlugin.held()).toEqual(HELD);
      controller.dispose();
    });
  });

  it('lets go of a hold left from before as the app opens with no ride to continue', async () => {
    const restorationPlugin = scriptedRestorationPlugin(undefined, ['STRAP-UUID']);
    const controller = controllerOver(
      shellKeepAlive(
        ios,
        shellWith(scriptedPlugin(), scriptedIosPlugin(), restorationPlugin).mobile,
        restorationOf(true, remembering()),
      ),
    );
    await controller.holdChecked;
    await settle();
    expect(controller.getSnapshot().recoverable).toEqual([]);
    expect(restorationPlugin.calls).toEqual(['release']);
    expect(restorationPlugin.held()).toEqual([]);
    controller.dispose();
  });

  it('never builds the iOS restoration in the Android shell', async () => {
    const shell = shellWith(scriptedPlugin());
    const controller = controllerOver(shellKeepAlive(android, shell.mobile, RESTORING));
    await controller.start();
    await settle();
    expect(shell.constructedRestoration()).toBe(0);
    controller.dispose();
  });
});

/**
 * #3239: `RIDE_NOTIFICATION_REFUSED` names Android's notification, and the iOS
 * app never says it, because it asks no notification question at all: its
 * keep-alive is `RideKeepAlive` (#1765), which has none. Read back as the
 * ride's own snapshot.
 */
describe('#3239 — the iOS app never says Android’s notification refusal', () => {
  /** A plugin whose rider says no to the notification. */
  function refusing(): RecordingServicePlugin {
    return {
      start: async () => Promise.resolve(),
      stop: async () => Promise.resolve(),
      notificationPermission: async () => Promise.resolve({ state: 'prompt' }),
      requestNotificationPermission: async () => Promise.resolve({ state: 'denied' }),
    };
  }

  it('records with no notification notice in the iOS app', async () => {
    const controller = controllerOver(shellKeepAlive(ios, shellWith(refusing()).mobile, RESTORING));
    await controller.start();
    await settle();
    expect(controller.getSnapshot().notificationNotice).toBeUndefined();
    controller.dispose();
  });

  it('says it in the Android shell, where the question was asked', async () => {
    const controller = controllerOver(
      shellKeepAlive(android, shellWith(refusing()).mobile, RESTORING),
    );
    await controller.start();
    await settle();
    expect(controller.getSnapshot().notificationNotice).toBe(RIDE_NOTIFICATION_REFUSED);
    controller.dispose();
  });
});
