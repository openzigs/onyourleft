// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The Devices screen inside the Android shell (#284).
 *
 * ⚠️ **A separate file from `DevicesView.test.tsx` on purpose.** #284's third
 * acceptance criterion is that a browser's behaviour is unchanged, *"proved by
 * the existing `DevicesView` and `bluetooth-support` tests still passing
 * untouched"* — and a criterion about a file not changing is not worth much if
 * the change lands inside it.
 *
 * The port here is the **real** `capacitorShellSupport` over the **real**
 * `permissionNotice` and `mayShowDeviceList`, with only the plugin's answer
 * scripted. Stubbing the port would assert that this component renders what it
 * is given, which is the one thing #284 was never in doubt about.
 */

import { act } from 'react';
import { deviceId, type TransportAvailability } from '@onyourleft/sensors';
import {
  createCapacitorTransport,
  mayShowDeviceList,
  openCapacitorSettings,
  permissionNotice,
  readCapacitorSignal,
  recordingServiceKeepAlive,
  recordingServiceNotificationPermission,
} from '@onyourleft/mobile';
import { scriptedPort, type ScriptedPort, type ScriptedStack } from '@onyourleft/mobile/testing';
import { unixSeconds } from '@onyourleft/domain';
import { createIndoorBikeDataProfile } from '@onyourleft/sensors/protocol';
import { athleteId, recordingSessionId } from '@onyourleft/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { tabbableElements } from '../a11y/audit';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { capacitorShellSupport, SHELL_ANSWER_TIMEOUT } from '../support/shell-support';
import type { ShellSupportPort } from '../support/shell-support-port';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';
import { createRideController, type RideController, type RideSnapshot } from '../ride/controller';
import { idleSnapshot, stubRideController } from '../ride/testing';
import {
  createRememberedSensors,
  transportSeed,
  type RememberedSensorStorage,
} from '../ride/remembered-sensors';
import { createShellRideController } from '../ride/shell-ride-controller';

import { NOT_FOUND } from '../ride/pairing-words';
import type { SignalStrengthPort } from '../ride/signal-port';
import { BLUETOOTH_WHY, BLUETOOTH_WHY_IOS, LOOK_FOR_DEVICES } from '../support/bluetooth-ask';
import type { BluetoothAskPort } from '../support/bluetooth-ask-port';
import type { SystemSettingsPort } from '../support/system-settings-port';

import { DevicesView, IOS_FORCE_QUIT, PHONE_RECONNECTS } from './DevicesView';

/**
 * What a WebView reports, which is the wrong answer and is why #284 exists.
 *
 * Android System WebView does expose `navigator.bluetooth` in recent Chromium,
 * and this fixture makes it answer `false` — so the *browser* verdict here is
 * `adapter-unavailable`, "Bluetooth is switched off", with no mention of a
 * permission. Every assertion below that names the plugin's answer would also
 * pass if the screen read this one, unless it names wording only the plugin
 * produces. They do.
 */
/** The Android shell's notice — #1762 made the platform an argument. */
const androidNotice = (availability: TransportAvailability) =>
  permissionNotice(availability, 'android');

const WEBVIEW: CapabilityProbe = {
  bluetooth: {
    getAvailability: async () => Promise.resolve(false),
    requestDevice: async () => Promise.reject(new Error('no chooser in a WebView')),
  },
  secureContext: true,
};

function shellPort(...answers: readonly TransportAvailability[]): {
  readonly port: ShellSupportPort;
  readonly availability: ReturnType<typeof vi.fn<() => Promise<TransportAvailability>>>;
} {
  const availability = vi.fn<() => Promise<TransportAvailability>>();
  for (const answer of answers) {
    availability.mockResolvedValueOnce(answer);
  }
  availability.mockResolvedValue(answers[answers.length - 1] ?? { kind: 'available' });
  return {
    port: capacitorShellSupport({ availability, notice: androidNotice, mayShowDeviceList }),
    availability,
  };
}

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function open(port: ShellSupportPort): Promise<Mounted> {
  const result = await mount(<DevicesView capabilities={WEBVIEW} shell={port} />);
  await settle();
  mounted = result;
  return result;
}

/** Every control whose name suggests it starts a pairing flow. */
function pairingControls(root: ParentNode): Element[] {
  return [...root.querySelectorAll('button, a[href], [role="button"]')].filter((element) =>
    /pair|connect|add (a )?(sensor|device)|scan/i.test(element.textContent ?? ''),
  );
}

describe('criterion 1 — the answer comes from the plugin, not from the WebView', () => {
  it('asks the plugin', async () => {
    const { port, availability } = shellPort({ kind: 'available' });
    await open(port);
    expect(availability).toHaveBeenCalledTimes(1);
  });

  it('says the phone can pair even though the WebView’s own radio answer is no', async () => {
    const { port } = shellPort({ kind: 'available' });
    const { container } = await open(port);
    // The browser probe on this fixture resolves to `adapter-unavailable`, so
    // this assertion fails the moment the screen reads `navigator.bluetooth`
    // again — which is the defect, in one line.
    expect(container.textContent).toContain('Bluetooth is available');
    expect(container.textContent).toContain('This phone can pair sensors');
    expect(container.textContent).not.toContain('this browser');
  });

  it('never tells a rider on a phone to open a different browser', async () => {
    // The browser notice's remedy for every unusable state. On a phone running
    // the shell it is not merely unhelpful, it is wrong: there is no other
    // browser to open, and the thing that refused is the plugin.
    for (const kind of ['not-permitted', 'adapter-unavailable', 'unsupported'] as const) {
      const { port } = shellPort({ kind });
      const { container } = await open(port);
      expect(container.textContent).not.toMatch(/Safari|Firefox|chrome:\/\/flags/i);
      mounted?.unmount();
      mounted = undefined;
    }
  });
});

describe('criterion 2 — a refused permission and a switched-off radio are told apart', () => {
  it('names the permission, and where to grant it', async () => {
    const { port } = shellPort({ kind: 'not-permitted' });
    const { container } = await open(port);
    const text = container.textContent ?? '';
    expect(text).toContain('On Your Left needs Bluetooth permission');
    // The action `permissionNotice` carries, turned into something a rider can
    // follow — the shell can offer no button for it, so it is prose or nothing.
    expect(text).toMatch(/Settings/);
    expect(text).toMatch(/Nearby devices/i);
  });

  it('names the radio, and does not send that rider to app settings', async () => {
    const { port } = shellPort({ kind: 'adapter-unavailable' });
    const { container } = await open(port);
    const text = container.textContent ?? '';
    expect(text).toContain('Bluetooth is switched off');
    expect(text).not.toMatch(/Nearby devices/i);
  });

  it('offers a re-check for both, and it is reachable by keyboard', async () => {
    for (const kind of ['not-permitted', 'adapter-unavailable'] as const) {
      const { port } = shellPort({ kind });
      const { container } = await open(port);
      const button = container.querySelector('button');
      expect(button, `no re-check offered for ${kind}`).not.toBeNull();
      expect(tabbableElements(container)).toContain(button);
      mounted?.unmount();
      mounted = undefined;
    }
  });

  it('re-reads the plugin when the rider says they have fixed it', async () => {
    // The defect this catches is the read that cannot see the write: the rider
    // grants the permission outside the app and comes back, and a screen
    // serving its first answer leaves them on the page that sent them away.
    const { port, availability } = shellPort({ kind: 'not-permitted' }, { kind: 'available' });
    const { container } = await open(port);
    expect(container.textContent).toContain('On Your Left needs Bluetooth permission');

    container.querySelector('button')?.click();
    await settle();

    expect(availability).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('This phone can pair sensors');
    expect(container.textContent).not.toContain('On Your Left needs Bluetooth permission');
  });

  it('offers no re-check on a phone with no Bluetooth Low Energy at all', async () => {
    const { port } = shellPort({ kind: 'unsupported' });
    const { container } = await open(port);
    expect(container.textContent).toContain('This device cannot use Bluetooth sensors');
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });
});

describe('#48 criterion 1 still holds on the shell branch', () => {
  it('renders no pairing control in any unusable state — not a disabled one, none', async () => {
    for (const kind of ['not-permitted', 'adapter-unavailable', 'unsupported'] as const) {
      const { port } = shellPort({ kind });
      const { container } = await open(port);
      expect(pairingControls(container), `pairing control offered for ${kind}`).toEqual([]);
      expect(container.querySelectorAll('button[disabled]')).toHaveLength(0);
      expect(container.textContent).toContain('there is nothing to list');
      mounted?.unmount();
      mounted = undefined;
    }
  });

  it('does not claim pairing is impossible before the plugin has answered', async () => {
    const port: ShellSupportPort = {
      readShellSupport: () => new Promise(() => undefined),
    };
    const result = await mount(<DevicesView capabilities={WEBVIEW} shell={port} />);
    mounted = result;

    const text = result.container.textContent ?? '';
    expect(text).not.toMatch(/cannot be paired/i);
    expect(text).toContain('Asking this phone about Bluetooth');
    expect(pairingControls(result.container)).toHaveLength(0);
  });
});

describe('#659 — inside the shell, Devices pairs through the Capacitor transport', () => {
  /** What `main.tsx` §`buildPlatform` builds inside the shell, over a scripted plugin. */
  function shellPlatform(stack: ScriptedStack = {}): {
    readonly port: ShellSupportPort;
    readonly plugin: ScriptedPort;
    readonly controller: RideController;
    /** #1435: the signal port, built as `main.tsx` builds it — over the same plugin. */
    readonly signal: SignalStrengthPort;
  } {
    const plugin = scriptedPort(stack);
    const transport = createCapacitorTransport({
      platform: 'android',
      plugin,
      profiles: [createIndoorBikeDataProfile()],
      now: () => unixSeconds(0),
    });
    return {
      plugin,
      signal: { readSignal: async (id) => readCapacitorSignal(plugin, id) },
      port: capacitorShellSupport({
        availability: async () => transport.availability(),
        notice: androidNotice,
        mayShowDeviceList,
      }),
      controller: createRideController({
        transport,
        store: {
          putRecordingSession: (record) => Promise.resolve(record.id),
          appendRecordingChunk: () => Promise.resolve(0),
          readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
          recoverRecording: () => Promise.resolve(undefined),
          deleteRecordingSession: () => Promise.resolve(false),
        },
        athleteId: athleteId('shell'),
        newSessionId: () => recordingSessionId('shell-ride'),
        now: () => unixSeconds(0),
      }),
    };
  }

  function button(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll('button')].find(
      (each) => each.textContent?.trim() === label,
    );
    if (found === undefined) throw new Error(`no button labelled "${label}"`);
    return found;
  }

  it('pairs, says so in words, and forgets — with the plugin’s availability answer still the gate (#284)', async () => {
    const { port, plugin, controller } = shellPlatform();
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={port} controller={controller} />,
    );
    await settle();
    // The WebView says no Bluetooth; the plugin says yes, and the plugin wins.
    expect(plugin.calls).toContain('isEnabled');

    await activateWithKeyboard(button('Pair a smart trainer'));
    await settle();
    expect(document.body.textContent).toContain('Scripted Trainer: Connected');

    await activateWithKeyboard(button('Forget Scripted Trainer'));
    await settle();
    expect(plugin.calls.filter((call) => call.startsWith('disconnect')).length).toBeGreaterThan(1);
    const trainerRow = document.querySelector('.oyl-pairing__row .oyl-pairing__state');
    expect(trainerRow?.textContent).toBe('Not paired');
    controller.dispose();
  });

  it.each([
    [-60, 'Signal strong'],
    [-78, 'Signal fair'],
    [-92, 'Signal weak — bring the phone closer to it'],
  ])(
    'shows a paired device’s signal strength in words — %s dBm reads "%s" (#1435)',
    async (rssi, words) => {
      const { port, plugin, controller, signal } = shellPlatform({ rssi });
      mounted = await mount(
        <DevicesView capabilities={WEBVIEW} shell={port} controller={controller} signal={signal} />,
      );
      await settle();
      // Nothing connected, so nothing is asked.
      expect(plugin.calls.filter((call) => call.startsWith('readRssi'))).toEqual([]);

      await activateWithKeyboard(button('Pair a smart trainer'));
      await settle();
      await settle();

      expect(plugin.calls).toContain('readRssi:AA:BB:CC:DD:EE:FF');
      const row = document.querySelector('.oyl-pairing__row');
      expect(row?.textContent).toContain(words);
      // Only the reading the radio gave: one sentence, not every band's.
      const said = ['Signal strong', 'Signal fair', 'Signal weak'].filter((one) =>
        row?.textContent?.includes(one),
      );
      expect(said).toHaveLength(1);
      controller.dispose();
    },
  );

  it('shows no signal line where the platform gives no reading (#1435)', async () => {
    const { port, controller, signal } = shellPlatform({
      rssiRejectsWith: new Error('Reading RSSI failed.'),
    });
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={port} controller={controller} signal={signal} />,
    );
    await settle();
    await activateWithKeyboard(button('Pair a smart trainer'));
    await settle();
    await settle();

    expect(document.body.textContent).toContain('Scripted Trainer: Connected');
    expect(document.body.textContent).not.toContain('Signal');
    controller.dispose();
  });

  it('says a chooser that closed empty is "not found", with the fix, and not the plugin’s words (#1435)', async () => {
    const { port, controller } = shellPlatform({ chooserRejectsWith: 'No device found.' });
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={port} controller={controller} />,
    );
    await settle();
    await activateWithKeyboard(button('Pair a smart trainer'));
    await settle();

    const text = document.body.textContent ?? '';
    expect(text).toContain(NOT_FOUND);
    expect(text).not.toContain('no device was chosen');
    controller.dispose();
  });

  it('says visibly that a phone reconnects by itself, and claims no limit it does not have (#2669)', async () => {
    const { port, controller } = shellPlatform();
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={port} controller={controller} />,
    );
    await settle();
    const visible = [...document.querySelectorAll('p')].filter(
      (p) => p.closest('details') === null,
    );
    expect(visible.some((p) => p.textContent === PHONE_RECONNECTS)).toBe(true);
    // The browser's sentence, which was the shell's too until #2669, is not.
    expect(document.body.textContent).not.toContain('There is no silent reconnect');
    expect(document.body.textContent).not.toContain(
      'Recording does not continue in the background',
    );
    // #1763: iOS's force-quit limit is the iOS app's alone.
    expect(document.body.textContent).not.toContain(IOS_FORCE_QUIT);
    controller.dispose();
  });

  it('offers no pairing control in any unusable state, even with a controller', async () => {
    for (const kind of ['not-permitted', 'adapter-unavailable', 'unsupported'] as const) {
      const { port } = shellPort({ kind });
      const stub = stubRideController(idleSnapshot());
      mounted = await mount(
        <DevicesView capabilities={WEBVIEW} shell={port} controller={stub.controller} />,
      );
      await settle();
      expect(pairingControls(mounted.container), `pairing control offered for ${kind}`).toEqual([]);
      mounted.unmount();
      mounted = undefined;
    }
  });
});

describe('#2669 — the sensors a phone remembers, on the Devices screen', () => {
  /** The device's own storage, which outlives the app. */
  function deviceStorage(): RememberedSensorStorage {
    const rows = new Map<string, string>();
    return {
      getItem: (key) => rows.get(key) ?? null,
      setItem: (key, value) => void rows.set(key, value),
      removeItem: (key) => void rows.delete(key),
    };
  }

  /** One opening of the app, as `main.tsx` §`buildPlatform` builds the shell. */
  function openApp(device: RememberedSensorStorage, stack: ScriptedStack = {}) {
    const plugin = scriptedPort(stack);
    const remembered = createRememberedSensors(device);
    const transport = createCapacitorTransport({
      platform: 'android',
      plugin,
      profiles: [createIndoorBikeDataProfile()],
      now: () => unixSeconds(0),
      remembered: transportSeed(remembered),
    });
    const service = {
      start: async () => Promise.resolve(),
      stop: async () => Promise.resolve(),
      notificationPermission: async () => Promise.resolve({ state: 'granted' as const }),
      requestNotificationPermission: async () => Promise.resolve({ state: 'granted' as const }),
    };
    const controller = createShellRideController(
      {
        keepAlive: recordingServiceKeepAlive(service),
        notificationPermission: recordingServiceNotificationPermission(service),
      },
      {
        transport,
        store: {
          putRecordingSession: (record) => Promise.resolve(record.id),
          appendRecordingChunk: () => Promise.resolve(0),
          readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
          recoverRecording: () => Promise.resolve(undefined),
          deleteRecordingSession: () => Promise.resolve(false),
        },
        athleteId: athleteId('shell'),
        newSessionId: () => recordingSessionId('shell-ride'),
        now: () => unixSeconds(0),
        remembered,
      },
    );
    const port = capacitorShellSupport({
      availability: async () => transport.availability(),
      notice: androidNotice,
      mayShowDeviceList,
    });
    return { plugin, controller, port };
  }

  function button(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll('button')].find(
      (each) => each.textContent?.trim() === label,
    );
    if (found === undefined) throw new Error(`no button labelled "${label}"`);
    return found;
  }

  it('lists a sensor paired before the app was closed, connected, with no chooser, and Forget lets it go for good', async () => {
    const device = deviceStorage();
    const first = openApp(device);
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={first.port} controller={first.controller} />,
    );
    await settle();
    await activateWithKeyboard(button('Pair a smart trainer'));
    await settle();
    expect(document.body.textContent).toContain('Scripted Trainer: Connected');
    mounted.unmount();
    first.controller.dispose();

    // The app opened again: a plugin that would refuse any chooser.
    const second = openApp(device, { chooserRejectsWith: new Error('requestDevice cancelled.') });
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={second.port} controller={second.controller} />,
    );
    await settle();
    expect(document.body.textContent).toContain('Scripted Trainer: Connected');
    expect(second.plugin.calls).not.toContain('requestDevice');

    await activateWithKeyboard(button('Forget Scripted Trainer'));
    await settle();
    const trainerRow = document.querySelector('.oyl-pairing__row .oyl-pairing__state');
    expect(trainerRow?.textContent).toBe('Not paired');
    mounted.unmount();
    second.controller.dispose();

    // And the next time the app opens, it is not reconnected.
    const third = openApp(device);
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={third.port} controller={third.controller} />,
    );
    await settle();
    expect(document.querySelector('.oyl-pairing__row .oyl-pairing__state')?.textContent).toBe(
      'Not paired',
    );
    expect(third.plugin.calls.some((call) => call.startsWith('getDevices'))).toBe(false);
    third.controller.dispose();
  });

  it('says a remembered sensor that is not back yet is reconnecting, with a Forget beside it', async () => {
    const device = deviceStorage();
    const first = openApp(device);
    await first.controller.pair('trainer');
    await settle();
    first.controller.dispose();

    const second = openApp(device, { connectRejectsWith: new Error('Connection timeout.') });
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={second.port} controller={second.controller} />,
    );
    await settle();
    expect(document.body.textContent).toContain('Scripted Trainer: Reconnecting…');
    expect(document.body.textContent).not.toContain('forget it and pair it again');
    expect(button('Forget Scripted Trainer')).toBeDefined();
    second.controller.dispose();
  });
});

describe('#1435 — signal strength is read only while nothing drives a trainer', () => {
  const TRAINER = {
    id: deviceId('kickr'),
    name: 'KICKR 1F2A',
    role: 'trainer',
    capabilities: ['power'],
    state: 'connected',
  } as const;

  async function openWith(snapshot: RideSnapshot): Promise<ReturnType<typeof vi.fn>> {
    const { port } = shellPort({ kind: 'available' });
    const readSignal = vi.fn<SignalStrengthPort['readSignal']>(async () => Promise.resolve(-60));
    const stub = stubRideController(snapshot);
    mounted = await mount(
      <DevicesView
        capabilities={WEBVIEW}
        shell={port}
        controller={stub.controller}
        signal={{ readSignal }}
      />,
    );
    await settle();
    await settle();
    return readSignal;
  }

  it('reads it for a connected device while the trainer is idle', async () => {
    const readSignal = await openWith({ ...idleSnapshot(), sensors: [TRAINER] });

    expect(readSignal).toHaveBeenCalledWith(deviceId('kickr'));
    expect(document.body.textContent).toContain('Signal strong');
  });

  it('asks the radio nothing while a ride is under way', async () => {
    const readSignal = await openWith({
      ...idleSnapshot(),
      phase: 'recording',
      sensors: [TRAINER],
    });

    expect(readSignal).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('Signal');
  });

  it('asks the radio nothing while this app holds trainer control', async () => {
    const idle = idleSnapshot();
    const readSignal = await openWith({
      ...idle,
      sensors: [TRAINER],
      trainer: { ...idle.trainer, paired: true, controllable: true, hasControl: true },
    });

    expect(readSignal).not.toHaveBeenCalled();
  });

  it('stops asking the remaining devices once the screen is closed mid-round', async () => {
    const { port } = shellPort({ kind: 'available' });
    let release: (dbm: number) => void = () => undefined;
    const readSignal = vi.fn<SignalStrengthPort['readSignal']>(
      async () => new Promise<number>((resolve) => (release = resolve)),
    );
    const second = {
      ...TRAINER,
      id: deviceId('strap'),
      name: 'Strap',
      role: 'heart-rate',
    } as const;
    const stub = stubRideController({ ...idleSnapshot(), sensors: [TRAINER, second] });
    mounted = await mount(
      <DevicesView
        capabilities={WEBVIEW}
        shell={port}
        controller={stub.controller}
        signal={{ readSignal }}
      />,
    );
    await settle();
    expect(readSignal).toHaveBeenCalledTimes(1);

    mounted.unmount();
    mounted = undefined;
    release(-60);
    await settle();
    await settle();

    expect(readSignal).toHaveBeenCalledTimes(1);
  });

  it('does not say another app has control while this app holds it', async () => {
    const idle = idleSnapshot();
    await openWith({
      ...idle,
      sensors: [TRAINER],
      trainer: {
        ...idle.trainer,
        paired: true,
        controllable: true,
        hasControl: true,
        lost: 'permission-lost',
      },
    });

    expect(document.body.textContent).not.toContain('another app');
  });

  it('asks nothing about a device that is not connected', async () => {
    const readSignal = await openWith({
      ...idleSnapshot(),
      sensors: [{ ...TRAINER, state: 'disconnected' }],
    });

    expect(readSignal).not.toHaveBeenCalled();
  });
});

describe('the browser branch is still reachable', () => {
  it('reads the browser probe when no shell port is supplied', async () => {
    // The other half of criterion 3, asserted here rather than by editing
    // `DevicesView.test.tsx`: with no port, the WebView fixture's own answer
    // is what renders, wording and all.
    const result = await mount(<DevicesView capabilities={WEBVIEW} />);
    await settle();
    mounted = result;
    expect(result.container.textContent).toContain('Bluetooth is switched off');
    expect(result.container.textContent).toContain('This browser supports Bluetooth');
  });
});

/**
 * #322 — the plugin is asked and never answers.
 *
 * ⚠️ **Fake timers and the REAL constants, deliberately.** Every other file in
 * this change injects a scheduler so a deadline can be fired by hand, which is
 * the right shape for a unit and blind to the one thing that actually broke:
 * two deadlines in two packages, `apps/mobile`'s `INITIALIZE_ANSWER_WINDOW` and
 * `apps/web`'s `SHELL_ANSWER_TIMEOUT`, which have to expire in that order for
 * the button this screen offers to reach the plugin at all. Nothing injects
 * them here — `DevicesView` takes no scheduler and must not — so both run on
 * the global clock and the ordering is observed rather than asserted from two
 * numbers.
 *
 * The whole chain is real: `createCapacitorTransport` over `scriptedPort`, the
 * real `capacitorShellSupport`, the real `permissionNotice`, the real hook.
 * Only the plugin's silence is scripted, and it is the silence that was
 * measured on the device.
 */
describe('the plugin is asked and never answers (#322)', () => {
  /** The port `main.tsx` builds, over a plugin that receives and never replies. */
  function overSilentPlugin(stack: ScriptedStack): {
    readonly port: ShellSupportPort;
    readonly plugin: ScriptedPort;
  } {
    const plugin = scriptedPort(stack);
    const transport = createCapacitorTransport({
      platform: 'android',
      plugin,
      profiles: [],
      now: () => unixSeconds(0),
    });
    return {
      plugin,
      port: capacitorShellSupport({
        availability: async () => transport.availability(),
        notice: androidNotice,
        mayShowDeviceList,
      }),
    };
  }

  /** Let both packages' deadlines run, on one clock, in whatever order they fall. */
  async function waitOutTheDeadline(): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHELL_ANSWER_TIMEOUT * 1000);
    });
  }

  beforeEach(() => {
    // `shouldAdvanceTime` keeps `settle()`'s own zero-length timer working,
    // which is what lets the rest of this file's helpers be reused unchanged.
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops saying "Checking" and says the phone has not answered', async () => {
    // The defect, in one test. On the device this screen read "Checking: Asking
    // this phone about Bluetooth" at 0 s, 5 s, 15 s, 30 s and 45 s.
    const { port } = overSilentPlugin({ initializeNeverAnswers: true });
    const result = await mount(<DevicesView capabilities={WEBVIEW} shell={port} />);
    mounted = result;
    expect(result.container.textContent).toContain('Asking this phone about Bluetooth');

    await waitOutTheDeadline();

    const text = result.container.textContent ?? '';
    expect(text).toContain('This phone has not answered about Bluetooth');
    expect(text).not.toContain('Asking this phone about Bluetooth');
  });

  it('does not report a silence as a refusal, or as a phone with no radio', async () => {
    // #322's fourth criterion. `unsupported` is the screen with no retry on it
    // and `not-permitted` sends a rider to a Settings page that will not help;
    // being wrong in either direction here is worse than saying nothing.
    const { port } = overSilentPlugin({ initializeNeverAnswers: true });
    const result = await mount(<DevicesView capabilities={WEBVIEW} shell={port} />);
    mounted = result;
    await waitOutTheDeadline();

    const text = result.container.textContent ?? '';
    expect(text).toContain('Nothing has been refused');
    expect(text).not.toContain('On Your Left needs Bluetooth permission');
    expect(text).not.toContain('This device cannot use Bluetooth sensors');
    expect(text).not.toContain('Bluetooth is switched off');
  });

  it('lists no sensors, and claims nothing about them either', async () => {
    const { port } = overSilentPlugin({ initializeNeverAnswers: true });
    const result = await mount(<DevicesView capabilities={WEBVIEW} shell={port} />);
    mounted = result;
    await waitOutTheDeadline();

    expect(pairingControls(result.container)).toEqual([]);
    // Not "Sensors cannot be paired on this phone" — that is a verdict, and no
    // verdict was given.
    expect(result.container.textContent).toContain('The check did not finish');
    expect(result.container.textContent).not.toMatch(/cannot be paired on this phone/i);
  });

  it('offers a re-check that REACHES THE PLUGIN, rather than a dead promise', async () => {
    // ⚠️ The half that needs both packages. `ensureInitialized` memoises the
    // in-flight initialisation so two callers racing cost one platform call —
    // and before #322 it kept memoising one that never settled, so this button
    // attached the rider to the same dead promise every time they pressed it.
    // A screen that said "check again" and could not was #48 criterion 1's
    // silently non-functional control, reached from underneath.
    const { port, plugin } = overSilentPlugin({ initializeNeverAnswers: true });
    const result = await mount(<DevicesView capabilities={WEBVIEW} shell={port} />);
    mounted = result;
    await waitOutTheDeadline();
    expect(plugin.calls.filter((call) => call === 'initialize')).toHaveLength(1);

    const recheck = [...result.container.querySelectorAll('button')].find((button) =>
      /check again/i.test(button.textContent ?? ''),
    );
    expect(recheck, 'no re-check offered for an unanswered check').toBeDefined();
    await act(async () => {
      recheck?.click();
      await Promise.resolve();
    });

    expect(plugin.calls.filter((call) => call === 'initialize')).toHaveLength(2);
  });

  it('adopts the answer when the plugin finally speaks', async () => {
    // A rider reading Android's permission dialog is not a hang, and the first
    // `initialize()` is the call that raises it. The deadline can be short
    // because being early costs nothing: the real answer replaces the message.
    let silent = true;
    const plugin = scriptedPort();
    const transport = createCapacitorTransport({
      platform: 'android',
      plugin: {
        ...plugin,
        initialize: async (): Promise<void> => {
          if (silent) {
            return new Promise<void>(() => undefined);
          }
          return plugin.initialize();
        },
      },
      profiles: [],
      now: () => unixSeconds(0),
    });
    const port = capacitorShellSupport({
      availability: async () => transport.availability(),
      notice: androidNotice,
      mayShowDeviceList,
    });

    const result = await mount(<DevicesView capabilities={WEBVIEW} shell={port} />);
    mounted = result;
    await waitOutTheDeadline();
    expect(result.container.textContent).toContain('This phone has not answered about Bluetooth');

    silent = false;
    const recheck = [...result.container.querySelectorAll('button')].find((button) =>
      /check again/i.test(button.textContent ?? ''),
    );
    await act(async () => {
      recheck?.click();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.container.textContent).toContain('This phone can pair sensors');
  });
});

/**
 * #1436 — Bluetooth is asked for in context, after one sentence saying why,
 * and a denial offers the way to Android's settings.
 *
 * The chain is the production one: `createCapacitorTransport` over the scripted
 * plugin, the real `capacitorShellSupport`, the real `permissionNotice`, and
 * the settings port built as `main.tsx` builds it — so "Android asked" is read
 * as the plugin's own `initialize` call, which is where its dialog comes from.
 */
describe('#1436 — Bluetooth is asked for in context, and a denial has a way out', () => {
  function overPlugin(stack: ScriptedStack = {}): {
    readonly port: ShellSupportPort;
    readonly plugin: ScriptedPort;
    readonly settings: SystemSettingsPort;
  } {
    const plugin = scriptedPort(stack);
    const transport = createCapacitorTransport({
      platform: 'android',
      plugin,
      profiles: [],
      now: () => unixSeconds(0),
    });
    return {
      plugin,
      port: capacitorShellSupport({
        availability: async () => transport.availability(),
        notice: androidNotice,
        mayShowDeviceList,
      }),
      settings: {
        openSystemSettings: async (page) => openCapacitorSettings(plugin, page, 'android'),
      },
    };
  }

  function memoryAsk(asked = false): BluetoothAskPort & { readonly noted: () => number } {
    let noted = 0;
    let remembered = asked;
    return {
      askedBefore: () => remembered,
      noteAsked: () => {
        noted += 1;
        remembered = true;
      },
      noted: () => noted,
    };
  }

  function button(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll('button')].find(
      (each) => each.textContent?.trim() === label,
    );
    if (found === undefined) throw new Error(`no button labelled "${label}"`);
    return found;
  }

  it('says why before Android asks, and asks nothing until the rider presses', async () => {
    const { port, plugin } = overPlugin();
    const ask = memoryAsk();
    mounted = await mount(<DevicesView capabilities={WEBVIEW} shell={port} bluetoothAsk={ask} />);
    await settle();

    expect(document.body.textContent).toContain(BLUETOOTH_WHY);
    // Android's dialog is raised by `initialize()`. Not called: not asked.
    expect(plugin.calls).not.toContain('initialize');

    await activateWithKeyboard(button(LOOK_FOR_DEVICES));
    await settle();

    expect(plugin.calls).toContain('initialize');
    expect(ask.noted()).toBe(1);
    expect(document.body.textContent).not.toContain(BLUETOOTH_WHY);
    expect(document.body.textContent).toContain('This phone can pair sensors');
  });

  it('reads on open for a rider who has pressed through before', async () => {
    const { port, plugin } = overPlugin();
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={port} bluetoothAsk={memoryAsk(true)} />,
    );
    await settle();

    expect(plugin.calls).toContain('initialize');
    expect(document.body.textContent).not.toContain(BLUETOOTH_WHY);
  });

  it('after a denial says what no longer works and opens the app’s page in Settings', async () => {
    const { port, plugin, settings } = overPlugin({
      initializeRejectsWith: new Error('Permission denied.'),
    });
    mounted = await mount(
      <DevicesView
        capabilities={WEBVIEW}
        shell={port}
        bluetoothAsk={memoryAsk(true)}
        settings={settings}
      />,
    );
    await settle();

    const text = document.body.textContent ?? '';
    expect(text).toContain('On Your Left needs Bluetooth permission');
    expect(text).toContain('cannot be found');

    await activateWithKeyboard(button('Open app settings'));
    await settle();

    expect(plugin.calls).toContain('openAppSettings');
    expect(plugin.calls).not.toContain('openBluetoothSettings');
    // And "Check again" stays beside it, for the rider who comes back.
    expect(button('Check again for Bluetooth on this phone')).toBeDefined();
  });

  it('sends a rider whose radio is off to Bluetooth settings', async () => {
    const { port, plugin, settings } = overPlugin({ enabled: false });
    mounted = await mount(
      <DevicesView
        capabilities={WEBVIEW}
        shell={port}
        bluetoothAsk={memoryAsk(true)}
        settings={settings}
      />,
    );
    await settle();

    await activateWithKeyboard(button('Open Bluetooth settings'));
    await settle();

    expect(plugin.calls).toContain('openBluetoothSettings');
  });

  it('offers no settings button where none can be opened', async () => {
    const { port } = overPlugin({ initializeRejectsWith: new Error('Permission denied.') });
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={port} bluetoothAsk={memoryAsk(true)} />,
    );
    await settle();

    expect(document.body.textContent).toContain('On Your Left needs Bluetooth permission');
    expect([...document.querySelectorAll('button')].map((each) => each.textContent)).not.toContain(
      'Open app settings',
    );
  });
});

/**
 * #3239 — inside the iOS app, nothing on the Devices screen names Android.
 * The chain is #1436's and #322's: the real transport over the scripted
 * plugin, the real `capacitorShellSupport` and the real hook, read as the
 * rendered page, with a Capacitor global that says it is the iOS app.
 */
describe('#3239 — the iOS app’s Devices screen says nothing of Android', () => {
  const IOS = { isNativePlatform: () => true, getPlatform: () => 'ios' };

  function overPlugin(stack: ScriptedStack = {}): ShellSupportPort {
    const plugin = scriptedPort(stack);
    const transport = createCapacitorTransport({
      platform: 'ios',
      plugin,
      profiles: [],
      now: () => unixSeconds(0),
    });
    return capacitorShellSupport({
      availability: async () => transport.availability(),
      notice: (availability) => permissionNotice(availability, 'ios'),
      mayShowDeviceList,
    });
  }

  const asking: BluetoothAskPort = { askedBefore: () => false, noteAsked: () => undefined };
  const askedBefore: BluetoothAskPort = { askedBefore: () => true, noteAsked: () => undefined };

  beforeEach(() => {
    vi.stubGlobal('Capacitor', IOS);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('says why before the iPhone or iPad asks', async () => {
    mounted = await mount(
      <DevicesView capabilities={WEBVIEW} shell={overPlugin()} bluetoothAsk={asking} />,
    );
    await settle();
    const text = document.body.textContent ?? '';
    expect(text).toContain(BLUETOOTH_WHY_IOS);
    expect(text).toContain('Before your iPhone or iPad asks');
    expect(text).not.toContain(BLUETOOTH_WHY);
    expect(text).not.toMatch(/Android/);
  });

  it('sends a rider whose radio is off to Control Center or Settings, in iOS’s words', async () => {
    mounted = await mount(
      <DevicesView
        capabilities={WEBVIEW}
        shell={overPlugin({ enabled: false })}
        bluetoothAsk={askedBefore}
      />,
    );
    await settle();
    const text = document.body.textContent ?? '';
    expect(text).toContain(
      'Switch Bluetooth on — in Control Center, or in Settings under Bluetooth. Then check again.',
    );
    expect(text).not.toMatch(/Android/);
  });

  it('after a denial names the permission as iOS’s Settings does', async () => {
    mounted = await mount(
      <DevicesView
        capabilities={WEBVIEW}
        shell={overPlugin({ initializeRejectsWith: new Error('Permission denied.') })}
        bluetoothAsk={askedBefore}
      />,
    );
    await settle();
    const text = document.body.textContent ?? '';
    expect(text).toContain(
      'Open Settings on this iPhone or iPad, find On Your Left in the app list, and allow Bluetooth. Then check again.',
    );
    expect(text).not.toContain('Nearby devices');
    // #1762 gave `permissionNotice` its iOS wording, so now no Android at all.
    expect(text).not.toMatch(/Android/);
  });

  it('says visibly that a swiped-away app is not opened again — #1763', async () => {
    // Restoration brings a ride back after iOS ends the app, never after the
    // rider does, and the copy must not claim otherwise.
    mounted = await mount(
      <DevicesView
        capabilities={WEBVIEW}
        shell={overPlugin()}
        bluetoothAsk={askedBefore}
        controller={stubRideController(idleSnapshot()).controller}
      />,
    );
    await settle();
    expect(document.body.textContent).toContain('Your trainer and sensors');
    const visible = [...document.querySelectorAll('p')].filter(
      (p) => p.closest('details') === null,
    );
    expect(visible.map((p) => p.textContent)).toEqual(
      expect.arrayContaining([PHONE_RECONNECTS, IOS_FORCE_QUIT]),
    );
  });

  it('says the device has not answered, in iOS’s words, when the plugin never replies', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mounted = await mount(
      <DevicesView
        capabilities={WEBVIEW}
        shell={overPlugin({ initializeNeverAnswers: true })}
        bluetoothAsk={askedBefore}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHELL_ANSWER_TIMEOUT * 1000);
    });
    const text = document.body.textContent ?? '';
    expect(text).toContain('This device has not answered about Bluetooth');
    expect(text).toContain('swipe it up and out of the app switcher');
    expect(text).not.toMatch(/Android/);
  });
});

/**
 * #1762 — CoreBluetooth's four authorisation states, each read as the rendered
 * Devices screen of the iOS app. The chain is the one `main.tsx` builds: the
 * real transport with `platform: 'ios'`, the real `permissionNotice` and
 * `openCapacitorSettings` for iOS, over the scripted plugin answering as the
 * plugin's iOS code does (`DeviceManager.swift` 8.3.0).
 */
describe('#1762 — each iOS Bluetooth authorisation state renders its notice', () => {
  const IOS = { isNativePlatform: () => true, getPlatform: () => 'ios' };
  /** What the plugin's iOS `initialize()` rejects with for `.unauthorized`. */
  const UNAUTHORIZED = 'BLE permission denied';

  function overIosPlugin(stack: ScriptedStack = {}): {
    readonly port: ShellSupportPort;
    readonly plugin: ScriptedPort;
    readonly settings: SystemSettingsPort;
  } {
    const plugin = scriptedPort(stack);
    const transport = createCapacitorTransport({
      platform: 'ios',
      plugin,
      profiles: [],
      now: () => unixSeconds(0),
    });
    return {
      plugin,
      port: capacitorShellSupport({
        availability: async () => transport.availability(),
        notice: (availability) => permissionNotice(availability, 'ios'),
        mayShowDeviceList,
      }),
      settings: { openSystemSettings: async (page) => openCapacitorSettings(plugin, page, 'ios') },
    };
  }

  const asking: BluetoothAskPort = { askedBefore: () => false, noteAsked: () => undefined };
  const askedBefore: BluetoothAskPort = { askedBefore: () => true, noteAsked: () => undefined };

  function button(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll('button')].find(
      (each) => each.textContent?.trim() === label,
    );
    if (found === undefined) throw new Error(`no button labelled "${label}"`);
    return found;
  }

  async function openWith(
    built: ReturnType<typeof overIosPlugin>,
    ask: BluetoothAskPort,
  ): Promise<string> {
    mounted = await mount(
      <DevicesView
        capabilities={WEBVIEW}
        shell={built.port}
        bluetoothAsk={ask}
        settings={built.settings}
      />,
    );
    await settle();
    return document.body.textContent ?? '';
  }

  beforeEach(() => {
    vi.stubGlobal('Capacitor', IOS);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('not determined: says why first, and raises no iOS prompt until the rider presses', async () => {
    const built = overIosPlugin();
    const text = await openWith(built, asking);

    expect(text).toContain(BLUETOOTH_WHY_IOS);
    // `initialize()` creates the CBCentralManager, which is what raises the
    // prompt: not called, not asked.
    expect(built.plugin.calls).not.toContain('initialize');

    await activateWithKeyboard(button(LOOK_FOR_DEVICES));
    await settle();
    expect(built.plugin.calls).toContain('initialize');
  });

  it('denied: says Bluetooth is off for this app, and its button opens the app’s page in Settings', async () => {
    const built = overIosPlugin({ initializeRejectsWith: new Error(UNAUTHORIZED) });
    const text = await openWith(built, askedBefore);

    expect(text).toContain('On Your Left needs Bluetooth permission');
    expect(text).toContain('Bluetooth is turned off for On Your Left in Settings');
    expect(text).not.toMatch(/Android|Nearby devices/);

    await activateWithKeyboard(button('Open app settings'));
    await settle();
    expect(built.plugin.calls).toContain('openAppSettings');
    expect(built.plugin.calls).not.toContain('openBluetoothSettings');
  });

  it('restricted: the same answer from iOS, and the notice names Screen Time', async () => {
    // iOS reports denied and restricted alike as `.unauthorized`, so the
    // rendered sentence is what has to cover a restriction the rider cannot
    // lift from Settings for this app alone.
    const built = overIosPlugin({ initializeRejectsWith: new Error(UNAUTHORIZED) });
    const text = await openWith(built, askedBefore);

    expect(text).toContain('Screen Time or a device profile restricts it');
  });

  it('allowed: no notice, and the screen says it can pair', async () => {
    const text = await openWith(overIosPlugin(), askedBefore);

    expect(text).toContain('can pair sensors');
    expect(text).not.toContain('needs Bluetooth permission');
  });

  it('allowed with the radio off: its button opens Settings, never the Android-only Bluetooth page', async () => {
    const built = overIosPlugin({ enabled: false });
    const text = await openWith(built, askedBefore);

    expect(text).toContain('Bluetooth is switched off');
    await activateWithKeyboard(button('Open Settings'));
    await settle();
    expect(built.plugin.calls).toContain('openAppSettings');
    expect(built.plugin.calls).not.toContain('openBluetoothSettings');
  });
});

/**
 * #3605 — a sensor this phone knows, held by another device. In spike #3602
 * an iPad could not reach a trainer still held by an Android tablet: retrieval
 * gave nothing and `connect` failed "Device not found". Each shape is driven
 * through the real Capacitor transport over the scripted plugin, the real
 * shell ride controller and the real Devices screen, on both platforms' traits.
 */
describe('#3605 — the Devices screen says a sensor may be held by another device', () => {
  const TRAINER_HELD =
    'This trainer may be connected to another device or app. Disconnect it there (or turn ' +
    'the trainer off and on), then try again.';

  /** The device's own storage, which outlives the app. */
  function deviceStorage(): RememberedSensorStorage {
    const rows = new Map<string, string>();
    return {
      getItem: (key) => rows.get(key) ?? null,
      setItem: (key, value) => void rows.set(key, value),
      removeItem: (key) => void rows.delete(key),
    };
  }

  /** One opening of the app on `platform`, as `main.tsx` §`buildPlatform` builds it. */
  function openApp(
    platform: 'android' | 'ios',
    device: RememberedSensorStorage,
    stack: ScriptedStack = {},
  ) {
    const plugin = scriptedPort(stack);
    const remembered = createRememberedSensors(device);
    const transport = createCapacitorTransport({
      platform,
      plugin,
      profiles: [createIndoorBikeDataProfile()],
      now: () => unixSeconds(0),
      remembered: transportSeed(remembered),
    });
    const service = {
      start: async () => Promise.resolve(),
      stop: async () => Promise.resolve(),
      notificationPermission: async () => Promise.resolve({ state: 'granted' as const }),
      requestNotificationPermission: async () => Promise.resolve({ state: 'granted' as const }),
    };
    const controller = createShellRideController(
      {
        keepAlive: recordingServiceKeepAlive(service),
        notificationPermission: recordingServiceNotificationPermission(service),
      },
      {
        transport,
        store: {
          putRecordingSession: (record) => Promise.resolve(record.id),
          appendRecordingChunk: () => Promise.resolve(0),
          readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
          recoverRecording: () => Promise.resolve(undefined),
          deleteRecordingSession: () => Promise.resolve(false),
        },
        athleteId: athleteId('shell'),
        newSessionId: () => recordingSessionId('shell-ride'),
        now: () => unixSeconds(0),
        remembered,
      },
    );
    const port = capacitorShellSupport({
      availability: async () => transport.availability(),
      notice: (availability) => permissionNotice(availability, platform),
      mayShowDeviceList,
    });
    return { plugin, controller, port, remembered };
  }

  function button(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll('button')].find(
      (each) => each.textContent?.trim() === label,
    );
    if (found === undefined) throw new Error(`no button labelled "${label}"`);
    return found;
  }

  /** The sentence the screen's *Pairing* notice shows, or nothing. */
  function notice(): string | undefined {
    const label = [...document.querySelectorAll('.oyl-status__label')].find(
      (each) => each.textContent === 'Pairing: ',
    );
    const text = label?.parentElement?.textContent;
    return text === undefined || text === null
      ? undefined
      : text.slice(text.indexOf('Pairing: ') + 'Pairing: '.length);
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe.each(['android', 'ios'] as const)('on the %s traits', (platform) => {
    beforeEach(() => {
      vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform });
    });

    it('retrieval of a remembered sensor answers nothing: the notice, and it stays remembered', async () => {
      const device = deviceStorage();
      const first = openApp(platform, device);
      await first.controller.pair('trainer');
      await settle();
      first.controller.dispose();

      // The app opened again, and the stack retrieves nothing for the id.
      const second = openApp(platform, device, { retrievable: new Set() });
      mounted = await mount(
        <DevicesView capabilities={WEBVIEW} shell={second.port} controller={second.controller} />,
      );
      await settle();

      expect(second.plugin.calls.some((call) => call.startsWith('getDevices'))).toBe(true);
      expect(second.plugin.calls.some((call) => call.startsWith('connect'))).toBe(false);
      expect(notice()).toBe(TRAINER_HELD);
      // The kind, never the device: no name and no id in a sentence a log can keep.
      expect(notice()).not.toContain('Scripted Trainer');
      expect(notice()).not.toContain('AA:BB');
      // Nothing let go: the next opening asks for it again.
      expect(second.remembered.list().map((one) => one.role)).toEqual(['trainer']);
      second.controller.dispose();
    });

    it('a stale id of a kind whose other id came back says nothing', async () => {
      const device = deviceStorage();
      const first = openApp(platform, device);
      await first.controller.pair('trainer');
      await settle();
      const live = first.remembered.list()[0]!.id;
      // The same trainer, re-paired under a new id: the old one is never retrievable again.
      first.remembered.remember({ id: deviceId('STALE-ID'), name: 'Old', role: 'trainer' });
      first.controller.dispose();

      const second = openApp(platform, device, { retrievable: new Set([live]) });
      mounted = await mount(
        <DevicesView capabilities={WEBVIEW} shell={second.port} controller={second.controller} />,
      );
      await settle();

      expect(second.plugin.calls.some((call) => call.startsWith('connect'))).toBe(true);
      expect(notice()).toBeUndefined();
      second.controller.dispose();
    });

    it.each([
      ['a connect that timed out', 'Connection timeout'],
      [
        'the platform’s "not found"',
        "Device not found. Call 'requestDevice', 'requestLEScan' or 'getDevices' first.",
      ],
      ['the platform’s "busy"', 'Device busy'],
    ])('a Pair whose link failed as %s says the notice', async (_shape, said) => {
      const app = openApp(platform, deviceStorage(), {
        connectRejectsWith: new Error(said),
      });
      mounted = await mount(
        <DevicesView capabilities={WEBVIEW} shell={app.port} controller={app.controller} />,
      );
      await settle();
      await activateWithKeyboard(button('Pair a smart trainer'));
      await settle();

      expect(app.plugin.calls.some((call) => call.startsWith('connect'))).toBe(true);
      expect(notice()).toBe(TRAINER_HELD);
      expect(document.body.textContent).not.toContain(said);
      app.controller.dispose();
    });

    it('names the kind of sensor that was being paired', async () => {
      const app = openApp(platform, deviceStorage(), {
        connectRejectsWith: new Error('Connection timeout.'),
      });
      mounted = await mount(
        <DevicesView capabilities={WEBVIEW} shell={app.port} controller={app.controller} />,
      );
      await settle();
      await activateWithKeyboard(button('Pair a heart rate strap'));
      await settle();

      expect(notice()).toMatch(/^This heart rate strap may be connected to another device or app/);
      app.controller.dispose();
    });
  });
});
