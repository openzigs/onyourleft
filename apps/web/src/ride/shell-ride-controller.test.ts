// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The shell → controller → plugin link for #524 (Android) and #1765 (iOS),
 * which `check:wiring` cannot follow and `main.tsx` has no harness for. Each
 * case builds the controller as `main.tsx` does,
 * `createShellRideController(shellKeepAlive(capacitor, mobile), …)`.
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
  type NotificationPermissionState,
  type RecordingServicePlugin,
  type RideKeepAlivePlugin,
} from '@onyourleft/mobile';
import { createSimulator } from '@onyourleft/sensors/simulator';
import { recordingSessionId } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { RecordingCheckpointStore } from '../recording/recorder';
import { RIDE_NOTIFICATION_REFUSED } from './controller';
import { createRememberedSensors } from './remembered-sensors';
import {
  createShellRideController,
  shellKeepAlive,
  type ShellKeepAlive,
  type ShellRecordingService,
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

/** The mobile module as `main.tsx` loads it, with only the plugins scripted. */
function shellWith(
  plugin: RecordingServicePlugin,
  iosPlugin: RideKeepAlivePlugin = scriptedIosPlugin(),
): {
  readonly mobile: ShellRecordingService;
  readonly constructed: () => number;
  readonly constructedIos: () => number;
} {
  let constructed = 0;
  let constructedIos = 0;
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
    },
    constructed: () => constructed,
    constructedIos: () => constructedIos,
  };
}

function controllerOver(keepAlive: ShellKeepAlive | undefined) {
  const { transport, bench } = createSimulator({ devices: [] });
  let sessions = 0;
  return createShellRideController(keepAlive, {
    transport,
    store: checkpointStore(),
    athleteId: ATHLETE_A,
    newSessionId: () => {
      sessions += 1;
      return recordingSessionId(`shell-ride-${String(sessions)}`);
    },
    now: () => bench.now,
    // #2669: required in the shell. A memory with no storage, holding nothing.
    remembered: createRememberedSensors(undefined),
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
    const controller = controllerOver(shellKeepAlive(android, shell.mobile));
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
    const controller = controllerOver(shellKeepAlive(android, shellWith(plugin).mobile));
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
    const controller = controllerOver(shellKeepAlive(android, shellWith(plugin).mobile));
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
    const controller = controllerOver(shellKeepAlive(ios, shell.mobile));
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
      shellKeepAlive(ios, shellWith(scriptedPlugin(), iosPlugin).mobile),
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
    expect(shellKeepAlive({ isNativePlatform: () => true }, shell.mobile)).toBeUndefined();
    expect(shellKeepAlive(undefined, shell.mobile)).toBeUndefined();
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
    const controller = controllerOver(shellKeepAlive(android, shell.mobile));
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
    const controller = controllerOver(shellKeepAlive(ios, shellWith(refusing()).mobile));
    await controller.start();
    await settle();
    expect(controller.getSnapshot().notificationNotice).toBeUndefined();
    controller.dispose();
  });

  it('says it in the Android shell, where the question was asked', async () => {
    const controller = controllerOver(shellKeepAlive(android, shellWith(refusing()).mobile));
    await controller.start();
    await settle();
    expect(controller.getSnapshot().notificationNotice).toBe(RIDE_NOTIFICATION_REFUSED);
    controller.dispose();
  });
});
