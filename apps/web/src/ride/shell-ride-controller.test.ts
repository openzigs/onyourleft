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
import { seconds, unixSeconds, type UnixSeconds } from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import { cpsPowerMeter, createSimulator, hrsStrap } from '@onyourleft/sensors/simulator';
import { activityId, lapId, recordingSessionId, type RecordingSessionId } from '@onyourleft/store';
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
 * `relaunched` is the central's answer to whether iOS relaunched the app to
 * bring a ride back; it is not logged in `calls`, which are the hold's.
 */
function scriptedRestorationPlugin(
  hold: () => Promise<void> = async () => Promise.resolve(),
  heldAtLaunch: readonly string[] = [],
  relaunched: () => Promise<{ relaunched: boolean }> = async () =>
    Promise.resolve({ relaunched: false }),
): RideRestorationPlugin & { readonly calls: unknown[]; readonly held: () => readonly string[] } {
  const calls: unknown[] = [];
  let held = [...heldAtLaunch];
  return {
    calls,
    held: () => held,
    relaunched,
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

  describe('a ride recovered with its sensors still held, on a launch not told it was a relaunch', () => {
    // The central keeps a hold only on a relaunch iOS made for it, and on that
    // launch the ride is carried on (the next block). These are the exits
    // that remain when the web side is not told so (the bridge refusing
    // `relaunched`, say) and the ride is offered: each lets the hold go once
    // nothing on offer could be continued, and none before.
    const HELD = ['STRAP-UUID', 'TRAINER-UUID'];

    /** A ride left mid-way, as iOS ending the app mid-ride leaves one. */
    async function aRideIosEnded(prefix = 'ended-by-ios'): Promise<string> {
      const first = controllerOver(undefined, prefix);
      await first.start();
      first.dispose();
      return `${prefix}-1`;
    }

    function refusingSave(): RideSavePort {
      return {
        store: { putFinishedRide: async () => Promise.reject(new Error('the disk is full')) },
        newActivityId: () => activityId('never-saved'),
        newLapId: () => lapId('never-saved-lap'),
        timeZone: 'Europe/London',
      };
    }

    /** A ride the rider stopped whose save failed: offered, never continued. */
    async function aRideWhoseSaveFailed(): Promise<string> {
      const first = controllerOver(undefined, 'save-failed', refusingSave());
      await first.start();
      first.armStop();
      await first.confirmStop();
      first.dispose();
      return 'save-failed-1';
    }

    const SAVING: RideSavePort = {
      store: {
        putFinishedRide: async (ride) =>
          harness.write(async (store) => store.putFinishedRide(ride)),
      },
      newActivityId: () => activityId('recovered-ride'),
      newLapId: () => lapId('recovered-lap'),
      timeZone: 'Europe/London',
    };

    /** The app's opening with the hold still on disk, the offer made. */
    async function opened(
      rides: () => Promise<readonly string[]> = async () => [await aRideIosEnded()],
      rideSave: RideSavePort = SAVING,
    ) {
      const ids = await rides();
      const restorationPlugin = scriptedRestorationPlugin(undefined, HELD, async () =>
        Promise.reject(new Error('"RideRestoration" relaunched is not implemented')),
      );
      const iosPlugin = scriptedIosPlugin();
      const controller = controllerOver(
        shellKeepAlive(
          ios,
          shellWith(scriptedPlugin(), iosPlugin, restorationPlugin).mobile,
          restorationOf(true, remembering()),
        ),
        'after-relaunch',
        rideSave,
      );
      await controller.holdChecked;
      await settle();
      const offered = (): string[] =>
        controller.getSnapshot().recoverable.map((ride) => String(ride.id));
      const [id = ''] = ids;
      return { id, ids, offered, restorationPlugin, iosPlugin, controller };
    }

    it('keeps the hold, and carries nothing on, while the recovered ride is offered', async () => {
      const { id, offered, restorationPlugin, controller } = await opened();
      expect(offered()).toContain(id);
      expect(controller.getSnapshot().phase).toBe('idle');
      expect(restorationPlugin.calls).toEqual([]);
      expect(restorationPlugin.held()).toEqual(HELD);
      controller.dispose();
    });

    it('lets go of the hold as the app opens when the ride on offer cannot be continued', async () => {
      const { id, offered, restorationPlugin, controller } = await opened(async () => [
        await aRideWhoseSaveFailed(),
      ]);
      // Offered, to save or discard, but not to continue.
      expect(offered()).toEqual([id]);
      expect(controller.getSnapshot().recoverable.map((ride) => ride.canContinue)).toEqual([false]);
      expect(restorationPlugin.calls).toEqual(['release']);
      expect(restorationPlugin.held()).toEqual([]);
      controller.dispose();
    });

    it('releases the hold when the recovered ride is saved rather than continued', async () => {
      const { id, offered, restorationPlugin, iosPlugin, controller } = await opened();
      expect(await controller.saveRecovered(recordingSessionId(id))).toBe('saved');
      await settle();
      // Read back through the store and the ride: saved, no longer offered,
      // and the hold gone.
      const activity = await harness.write(async (store) =>
        store.getActivity(ATHLETE_A, activityId('recovered-ride')),
      );
      expect(activity).toBeDefined();
      expect(offered()).not.toContain(id);
      expect(restorationPlugin.calls).toEqual(['release']);
      expect(restorationPlugin.held()).toEqual([]);
      // Nothing was kept alive: saving is not riding.
      expect(iosPlugin.calls).toEqual([]);
      controller.dispose();
    });

    it('keeps the hold when the save fails and the ride is still there to continue', async () => {
      const { id, offered, restorationPlugin, controller } = await opened(
        undefined,
        refusingSave(),
      );
      expect(await controller.saveRecovered(recordingSessionId(id))).toBe('failed');
      await settle();
      expect(offered()).toContain(id);
      expect(restorationPlugin.calls).toEqual([]);
      expect(restorationPlugin.held()).toEqual(HELD);
      controller.dispose();
    });

    it('releases the hold when the recovered ride is discarded rather than continued', async () => {
      const { id, offered, restorationPlugin, iosPlugin, controller } = await opened();
      expect(await controller.discardRecovered(recordingSessionId(id))).toBe(true);
      await settle();
      expect(offered()).not.toContain(id);
      expect(restorationPlugin.calls).toEqual(['release']);
      expect(restorationPlugin.held()).toEqual([]);
      expect(iosPlugin.calls).toEqual([]);
      controller.dispose();
    });

    it('keeps the hold for the second of two rides on offer, and lets go once both are dealt with', async () => {
      const { ids, offered, restorationPlugin, controller } = await opened(async () => [
        await aRideIosEnded('first-ended'),
        await aRideIosEnded('second-ended'),
      ]);
      const [first = '', second = ''] = ids;
      expect(offered()).toEqual(expect.arrayContaining([first, second]));
      expect(await controller.discardRecovered(recordingSessionId(first))).toBe(true);
      await settle();
      expect(restorationPlugin.calls).toEqual([]);
      expect(restorationPlugin.held()).toEqual(HELD);
      expect(await controller.discardRecovered(recordingSessionId(second))).toBe(true);
      await settle();
      expect(restorationPlugin.calls).toEqual(['release']);
      expect(restorationPlugin.held()).toEqual([]);
      controller.dispose();
    });

    it('holds again, and releases nothing, when the recovered ride is continued', async () => {
      const { id, restorationPlugin, iosPlugin, controller } = await opened();
      expect(await controller.continueRecovered(recordingSessionId(id))).toBe(true);
      await settle();
      expect(restorationPlugin.calls).toEqual([['hold', HELD]]);
      expect(restorationPlugin.held()).toEqual(HELD);
      expect(iosPlugin.calls).toEqual(['start']);
      controller.dispose();
    });

    it('never lets go of a ride in progress when a stale offer is saved or discarded mid-ride', async () => {
      const { id, restorationPlugin, controller } = await opened();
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

    it('never lets go of a ride in progress when an offer nothing could continue is dealt with mid-ride', async () => {
      const { id, restorationPlugin, controller } = await opened(async () => [
        await aRideWhoseSaveFailed(),
      ]);
      await controller.start();
      await settle();
      expect(restorationPlugin.calls).toEqual(['release', ['hold', HELD]]);
      // Refused mid-ride; nothing on offer could be continued, and still the
      // ride being recorded keeps its hold.
      await controller.saveRecovered(recordingSessionId(id));
      expect(await controller.discardRecovered(recordingSessionId(id))).toBe(false);
      await settle();
      expect(restorationPlugin.calls).toEqual(['release', ['hold', HELD]]);
      expect(restorationPlugin.held()).toEqual(HELD);
      controller.dispose();
    });
  });

  describe('a ride iOS ended carries on recording on the relaunch it made, with no press (owner, 2026-12-01)', () => {
    const STRAP = 'STRAP-UUID';

    async function samplesOf(id: RecordingSessionId): Promise<number> {
      const recording = await harness.read(async (store) => store.recoverRecording(ATHLETE_A, id));
      return recording?.sampleCount ?? 0;
    }

    /**
     * Two openings of the app over one store and one phone memory: the ride
     * iOS ended, then the launch after it. The simulator's strap is the held
     * sensor, which the opening reconnects (#2669).
     */
    async function launchAfterARideIosEnded(relaunched: boolean) {
      const remembered = createRememberedSensors(undefined);
      remembered.remember({ id: deviceId(STRAP), name: 'Strap', role: 'heart-rate' });
      const open = (
        prefix: string,
        keepAlive: ShellKeepAlive | undefined,
        startAt?: UnixSeconds,
      ) => {
        const { transport, bench } = createSimulator({
          devices: [hrsStrap({ id: STRAP, name: 'Strap' })],
          traits: { canReconnectWithoutUserGesture: true },
          ...(startAt === undefined ? {} : { startAt }),
        });
        let sessions = 0;
        const controller = createShellRideController(keepAlive, {
          transport,
          store: checkpointStore(),
          athleteId: ATHLETE_A,
          newSessionId: () => {
            sessions += 1;
            return recordingSessionId(`${prefix}-${String(sessions)}`);
          },
          now: () => bench.now,
          remembered,
        });
        const ride = async (forSeconds: number): Promise<void> => {
          for (let second = 0; second < forSeconds; second += 1) {
            bench.advance(seconds(1));
            await controller.tick(bench.now);
          }
        };
        return { controller, ride, now: () => bench.now };
      };

      // The ride iOS ended: recording with the strap, then gone mid-ride.
      const before = open('ended-by-ios', undefined);
      await before.controller.restored;
      await before.controller.start();
      await before.ride(10);
      // iOS relaunches the app some minutes later.
      const relaunchAt = unixSeconds(before.now() + 300);
      before.controller.dispose();
      const id = recordingSessionId('ended-by-ios-1');
      const samplesBefore = await samplesOf(id);

      // The launch after it, the hold still on disk as a relaunch keeps it.
      const restorationPlugin = scriptedRestorationPlugin(undefined, [STRAP], async () =>
        Promise.resolve({ relaunched }),
      );
      const iosPlugin = scriptedIosPlugin();
      const after = open(
        'after-relaunch',
        shellKeepAlive(
          ios,
          shellWith(scriptedPlugin(), iosPlugin, restorationPlugin).mobile,
          restorationOf(true, remembered),
        ),
        relaunchAt,
      );
      await after.controller.restored;
      await after.controller.holdChecked;
      await settle();
      return { id, samplesBefore, restorationPlugin, iosPlugin, ...after };
    }

    it('records again from the relaunch, read back from the store, with nothing pressed', async () => {
      const { id, samplesBefore, restorationPlugin, iosPlugin, controller, ride } =
        await launchAfterARideIosEnded(true);
      expect(samplesBefore).toBeGreaterThan(0);
      // Carried on: recording, no longer offered, kept alive, the strap held.
      expect(controller.getSnapshot().phase).toBe('recording');
      expect(controller.getSnapshot().recoverable).toEqual([]);
      expect(iosPlugin.calls).toEqual(['start']);
      expect(restorationPlugin.calls).toEqual([['hold', [STRAP]]]);
      expect(restorationPlugin.held()).toEqual([STRAP]);
      // And the strap's samples reach the recording store again, in the same
      // recording, read back on a connection the controller never wrote on.
      await ride(10);
      expect(await samplesOf(id)).toBeGreaterThan(samplesBefore);
      controller.dispose();
    });

    it('offers the ride back, and records nothing, on a launch that is not that relaunch', async () => {
      const { id, samplesBefore, restorationPlugin, iosPlugin, controller, ride } =
        await launchAfterARideIosEnded(false);
      expect(controller.getSnapshot().phase).toBe('idle');
      expect(controller.getSnapshot().recoverable.map((offered) => offered.id)).toEqual([id]);
      expect(iosPlugin.calls).toEqual([]);
      expect(restorationPlugin.calls).toEqual([]);
      await ride(10);
      expect(await samplesOf(id)).toBe(samplesBefore);
      controller.dispose();
    });
  });

  describe('a relaunch whose own ride cannot be carried on (#1763 review)', () => {
    const STRAP = 'STRAP-UUID';

    it('leaves an older interrupted ride on offer, and records nothing, when the newest ride on offer is one that cannot continue', async () => {
      const remembered = createRememberedSensors(undefined);
      remembered.remember({ id: deviceId(STRAP), name: 'Strap', role: 'heart-rate' });
      const ride = async (
        prefix: string,
        startAt: UnixSeconds,
        stopWithFailingSave: boolean,
      ): Promise<void> => {
        const { transport, bench } = createSimulator({
          devices: [hrsStrap({ id: STRAP, name: 'Strap' })],
          traits: { canReconnectWithoutUserGesture: true },
          startAt,
        });
        const controller = createShellRideController(undefined, {
          transport,
          store: checkpointStore(),
          athleteId: ATHLETE_A,
          newSessionId: () => recordingSessionId(prefix),
          now: () => bench.now,
          remembered,
          ...(stopWithFailingSave
            ? {
                rideSave: {
                  store: {
                    putFinishedRide: async () => Promise.reject(new Error('the disk is full')),
                  },
                  newActivityId: () => activityId('never-saved'),
                  newLapId: () => lapId('never-saved-lap'),
                  timeZone: 'Europe/London',
                },
              }
            : {}),
        });
        await controller.restored;
        await controller.start();
        for (let second = 0; second < 5; second += 1) {
          bench.advance(seconds(1));
          await controller.tick(bench.now);
        }
        if (stopWithFailingSave) {
          controller.armStop();
          await controller.confirmStop();
        }
        controller.dispose();
      };
      // An older ride the rider left on offer, then the newer one whose row
      // was stopped with a save that failed: not continuable.
      await ride('older-interrupted', unixSeconds(1_000_000), false);
      await ride('newer-stopped', unixSeconds(1_001_000), true);

      const restorationPlugin = scriptedRestorationPlugin(undefined, [STRAP], async () =>
        Promise.resolve({ relaunched: true }),
      );
      const iosPlugin = scriptedIosPlugin();
      const { transport, bench } = createSimulator({
        devices: [hrsStrap({ id: STRAP, name: 'Strap' })],
        traits: { canReconnectWithoutUserGesture: true },
        startAt: unixSeconds(1_002_000),
      });
      const controller = createShellRideController(
        shellKeepAlive(
          ios,
          shellWith(scriptedPlugin(), iosPlugin, restorationPlugin).mobile,
          restorationOf(true, remembered),
        ),
        {
          transport,
          store: checkpointStore(),
          athleteId: ATHLETE_A,
          newSessionId: () => recordingSessionId('after-relaunch'),
          now: () => bench.now,
          remembered,
        },
      );
      await controller.restored;
      await controller.holdChecked;
      await settle();
      const offered = controller.getSnapshot().recoverable;
      expect(offered.map((one) => [String(one.id), one.canContinue])).toEqual([
        ['newer-stopped', false],
        ['older-interrupted', true],
      ]);
      expect(controller.getSnapshot().phase).toBe('idle');
      expect(iosPlugin.calls).toEqual([]);
      // Kept for the ride still on offer, not let go and not carried on.
      expect(restorationPlugin.calls).toEqual([]);
      controller.dispose();
    });
  });

  describe('a sensor the rider forgets', () => {
    function openWith(remembered: RememberedSensors, restorationPlugin: RideRestorationPlugin) {
      const { transport, bench } = createSimulator({
        devices: [
          hrsStrap({ id: 'STRAP-UUID', name: 'Strap' }),
          cpsPowerMeter({ id: 'METER-UUID', name: 'Meter' }),
        ],
        traits: { canReconnectWithoutUserGesture: true },
      });
      return createShellRideController(
        shellKeepAlive(
          ios,
          shellWith(scriptedPlugin(), scriptedIosPlugin(), restorationPlugin).mobile,
          restorationOf(true, remembered),
        ),
        {
          transport,
          store: checkpointStore(),
          athleteId: ATHLETE_A,
          newSessionId: () => recordingSessionId('forgetting'),
          now: () => bench.now,
          remembered,
        },
      );
    }

    it('is let go of mid-ride, so its link is not held up or asked for again', async () => {
      const remembered = createRememberedSensors(undefined);
      remembered.remember({ id: deviceId('STRAP-UUID'), name: 'Strap', role: 'heart-rate' });
      remembered.remember({ id: deviceId('METER-UUID'), name: 'Meter', role: 'power-meter' });
      const restorationPlugin = scriptedRestorationPlugin();
      const controller = openWith(remembered, restorationPlugin);
      await controller.restored;
      await controller.holdChecked;
      await controller.start();
      await settle();
      expect(restorationPlugin.held()).toEqual(['STRAP-UUID', 'METER-UUID']);

      await controller.unpair(deviceId('STRAP-UUID'));
      await settle();
      expect(restorationPlugin.held()).toEqual(['METER-UUID']);
      await controller.unpair(deviceId('METER-UUID'));
      await settle();
      // The last one forgotten: nothing held, and never a `hold([])`.
      expect(restorationPlugin.calls).toEqual([
        'release',
        ['hold', ['STRAP-UUID', 'METER-UUID']],
        ['hold', ['METER-UUID']],
        'release',
      ]);
      expect(restorationPlugin.held()).toEqual([]);
      expect(controller.getSnapshot().phase).toBe('recording');
      controller.dispose();
    });

    it('holds nothing when no ride is kept alive', async () => {
      const remembered = createRememberedSensors(undefined);
      remembered.remember({ id: deviceId('STRAP-UUID'), name: 'Strap', role: 'heart-rate' });
      const restorationPlugin = scriptedRestorationPlugin();
      const controller = openWith(remembered, restorationPlugin);
      await controller.restored;
      await controller.holdChecked;
      await controller.unpair(deviceId('STRAP-UUID'));
      await settle();
      // The opening's release only.
      expect(restorationPlugin.calls).toEqual(['release']);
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
