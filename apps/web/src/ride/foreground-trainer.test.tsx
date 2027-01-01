// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #1764 — in the iOS app, no ERG target, grade or draft reaches the trainer
 * while the app is in the background (D-15 on #15).
 *
 * ⚠️ **Everything here is the production chain but the plugin at the bottom**,
 * as in `shell-reconnect.test.ts`: the shell's controller, the Capacitor
 * transport built for iOS, `openCapacitorTrainer` over the mobile package's own
 * FTMS reads and channel, wrapped by {@link trainerForShell} exactly as
 * `main.tsx` wraps it. What is asserted is `ScriptedPort.writes`, every byte
 * written to the control point, because the claim is about what reaches the
 * machine.
 */

import { gradePercent, seconds, thresholdShare, unixSeconds, watts } from '@onyourleft/domain';
import {
  createCapacitorFitnessMachineChannel,
  createCapacitorTransport,
  readCapacitorFitnessMachine,
  readCapacitorResolvedUuids,
  recordingServiceKeepAlive,
  recordingServiceNotificationPermission,
  type CapacitorPlatform,
  type RecordingServicePlugin,
} from '@onyourleft/mobile';
import { scriptedPort, type ScriptedPort } from '@onyourleft/mobile/testing';
import {
  createIndoorBikeDataProfile,
  FITNESS_MACHINE_CONTROL_POINT,
  FITNESS_MACHINE_FEATURE,
  FITNESS_MACHINE_SERVICE,
  INDOOR_BIKE_DATA,
  SUPPORTED_POWER_RANGE,
} from '@onyourleft/sensors/protocol';
import { athleteId, recordingSessionId, workoutId } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { mount, settle as settleView, type Mounted } from '../testing/mount';
import { noRecordingStore } from '../testing/no-recording-store';
import { FLAT_ROAD, MISSED_IN_BACKGROUND, RELEASE_FLAT_ROAD } from '../workout/session';
import { documentInForeground, trainerForShell } from './foreground-trainer';
import { TargetHeldBack } from './held-back';
import { createRememberedSensors, transportSeed } from './remembered-sensors';
import { createShellRideController } from './shell-ride-controller';
import { openCapacitorTrainer, type OpenTrainer } from './trainer';
import { WorkoutPanel } from './WorkoutPanel';

const KICKR = { deviceId: '6B1D2C3E-4F50-4A61-8B72-93A4B5C6D7E8', name: 'KICKR 1F2A' } as const;
/** 0 W to 2000 W in 5 W steps. */
const POWER_RANGE = new DataView(Uint8Array.from([0, 0, 0xd0, 0x07, 5, 0]).buffer);
/** Power target and simulation supported. */
const FEATURES = new DataView(Uint8Array.from([0x82, 0, 0, 0, 0x08, 0x20, 0, 0]).buffer);
/** Indoor Bike Data: 10 km/h, 90 rpm, 150 W. */
const PEDALLING = new DataView(
  Uint8Array.from([0x44, 0x00, 0xe8, 0x03, 0xb4, 0x00, 0x96, 0x00]).buffer,
);

/**
 * Two blocks at a 250 W threshold: 20 s at 0.8 (200 W), then 600 s at 1.0
 * (250 W). The boundary at 20 s is the one the background spans.
 */
const TWO_STEPS = {
  id: workoutId('two-steps'),
  createdBy: athleteId('ios'),
  name: 'Two steps',
  workout: {
    name: 'Two steps',
    blocks: [
      { kind: 'steady' as const, seconds: seconds(20), target: thresholdShare(0.8) },
      { kind: 'steady' as const, seconds: seconds(600), target: thresholdShare(1) },
    ],
  },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};

/** A plugin whose trainer answers every control point write with Success. */
function answeringTrainer(): ScriptedPort {
  const port = scriptedPort({
    chooses: KICKR,
    reads: {
      [`${FITNESS_MACHINE_SERVICE}|${SUPPORTED_POWER_RANGE}`]: POWER_RANGE,
      [`${FITNESS_MACHINE_SERVICE}|${FITNESS_MACHINE_FEATURE}`]: FEATURES,
    },
  });
  const recorded = port.write.bind(port);
  return Object.assign(port, {
    write: async (id: string, service: string, characteristic: string, value: DataView) => {
      await recorded(id, service, characteristic, value);
      if (characteristic === FITNESS_MACHINE_CONTROL_POINT) {
        const opCode = value.getUint8(0);
        queueMicrotask(() => {
          port.notify(
            FITNESS_MACHINE_SERVICE,
            FITNESS_MACHINE_CONTROL_POINT,
            new DataView(Uint8Array.from([0x80, opCode, 0x01]).buffer),
          );
        });
      }
    },
  });
}

/** One opening of the app, as `main.tsx` builds it for `shell`. */
function openApp(shell: CapacitorPlatform) {
  let clock = unixSeconds(1_757_000_000);
  let visible: DocumentVisibilityState = 'visible';
  const plugin = answeringTrainer();
  const storage = new Map<string, string>();
  const remembered = createRememberedSensors({
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => void storage.set(key, value),
    removeItem: (key) => void storage.delete(key),
  });
  const transport = createCapacitorTransport({
    platform: shell,
    plugin,
    profiles: [createIndoorBikeDataProfile()],
    now: () => clock,
    remembered: transportSeed(remembered),
  });
  const service: RecordingServicePlugin = {
    start: async () => Promise.resolve(),
    stop: async () => Promise.resolve(),
    notificationPermission: async () => Promise.resolve({ state: 'granted' }),
    requestNotificationPermission: async () => Promise.resolve({ state: 'granted' }),
  };
  const controller = createShellRideController(
    {
      keepAlive: recordingServiceKeepAlive(service),
      notificationPermission: recordingServiceNotificationPermission(service),
    },
    {
      transport,
      store: noRecordingStore(),
      athleteId: athleteId('ios'),
      newSessionId: () => recordingSessionId('ios-ride'),
      now: () => clock,
      openTrainer: trainerForShell(
        openCapacitorTrainer({
          readMachine: async (id) => readCapacitorFitnessMachine(plugin, id),
          openChannel: (id) => createCapacitorFitnessMachineChannel(plugin, id),
          resolvedUuids: async (id) => readCapacitorResolvedUuids(plugin, id),
        }),
        shell,
        // The production signal, over a page whose visibility the test moves.
        documentInForeground({
          get visibilityState() {
            return visible;
          },
        }),
      ),
      remembered,
    },
  );
  return {
    plugin,
    controller,
    /** The app leaves the screen, or comes back to it. */
    show: (state: DocumentVisibilityState) => {
      visible = state;
    },
    /** Move the clock on by `by` seconds and tick, as the throttled timer does. */
    advance: async (by: number): Promise<void> => {
      clock = unixSeconds(clock + by);
      await controller.tick(clock);
      await settle();
    },
  };
}

async function settle(): Promise<void> {
  for (let index = 0; index < 40; index += 1) {
    await Promise.resolve();
  }
}

/** Every control point write since `from`, as opcodes. */
function controlPointOpcodes(plugin: ScriptedPort, from = 0): number[] {
  return plugin.writes
    .slice(from)
    .filter((write) => write.characteristic === FITNESS_MACHINE_CONTROL_POINT)
    .map((write) => write.value.getUint8(0));
}

/** `0x05` Set Target Power writes since `from`, in watts. */
function targetsWritten(plugin: ScriptedPort, from = 0): number[] {
  return plugin.writes
    .slice(from)
    .filter(
      (write) =>
        write.characteristic === FITNESS_MACHINE_CONTROL_POINT && write.value.getUint8(0) === 0x05,
    )
    .map((write) => write.value.getInt16(1, true));
}

/** Pair, take control, start the ride and the workout; its first step lands. */
async function rideTheFirstStep(app: ReturnType<typeof openApp>): Promise<number> {
  await app.controller.pair('trainer');
  await settle();
  await app.controller.requestTrainerControl();
  await settle();
  await app.controller.start();
  expect(app.controller.startWorkout(TWO_STEPS, watts(250))).toBe(true);
  app.plugin.notify(FITNESS_MACHINE_SERVICE, INDOOR_BIKE_DATA, PEDALLING);
  await app.advance(1);
  // The control: in the foreground the first step's target reaches the machine.
  expect(targetsWritten(app.plugin)).toEqual([200]);
  return app.plugin.writes.length;
}

/**
 * Ride from the first step into the second with the app in the background,
 * ticking every two seconds as iOS throttles a hidden page's timers (spike
 * 0044 §5: about 0.5 Hz while locked), and pedalling throughout.
 */
async function acrossTheBoundaryInTheBackground(app: ReturnType<typeof openApp>): Promise<void> {
  app.show('hidden');
  for (let tick = 0; tick < 15; tick += 1) {
    app.plugin.notify(FITNESS_MACHINE_SERVICE, INDOOR_BIKE_DATA, PEDALLING);
    await app.advance(2);
  }
}

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

describe('#1764 — the iOS app sends no trainer command from the background', () => {
  it('writes nothing to the control point while a step boundary passes in the background', async () => {
    const app = openApp('ios');
    const before = await rideTheFirstStep(app);

    await acrossTheBoundaryInTheBackground(app);

    // Thirty seconds hidden, a step boundary crossed: not one byte.
    expect(controlPointOpcodes(app.plugin, before)).toEqual([]);
    // And the workout did move on: the boundary was crossed, not frozen.
    expect(app.controller.getSnapshot().workout?.elapsedSeconds).toBeGreaterThan(20);
    app.controller.dispose();
  });

  it('on return sends the CURRENT step’s target exactly once, and no replay of the first', async () => {
    const app = openApp('ios');
    await rideTheFirstStep(app);
    await acrossTheBoundaryInTheBackground(app);
    const returned = app.plugin.writes.length;

    app.show('visible');
    for (let tick = 0; tick < 5; tick += 1) {
      app.plugin.notify(FITNESS_MACHINE_SERVICE, INDOOR_BIKE_DATA, PEDALLING);
      await app.advance(1);
    }

    // 250 W is the second step's, inside the trainer's reported range; the
    // first step's 200 W is not sent again, and nothing is sent twice.
    expect(targetsWritten(app.plugin, returned)).toEqual([250]);
    expect(controlPointOpcodes(app.plugin, returned)).toEqual([0x05]);
    app.controller.dispose();
  });

  it('tells the rider, on return, that the steps were not applied meanwhile', async () => {
    const app = openApp('ios');
    await rideTheFirstStep(app);
    await acrossTheBoundaryInTheBackground(app);
    app.show('visible');
    app.plugin.notify(FITNESS_MACHINE_SERVICE, INDOOR_BIKE_DATA, PEDALLING);
    await app.advance(1);

    const snapshot = app.controller.getSnapshot();
    mounted = await mount(
      <WorkoutPanel
        trainer={snapshot.trainer}
        workout={snapshot.workout}
        onStart={() => undefined}
        onEnd={() => undefined}
      />,
    );
    await settleView();
    expect(document.body.textContent).toContain(MISSED_IN_BACKGROUND);
    app.controller.dispose();
  });

  it('still lets the trainer go from the background: a release is never held', async () => {
    const app = openApp('ios');
    const before = await rideTheFirstStep(app);
    app.show('hidden');

    app.controller.endWorkout();
    await settle();

    // The #2348 step-down to the floor (0 W here), then `0x08` Stop.
    expect(controlPointOpcodes(app.plugin, before)).toEqual([0x05, 0x08]);
    expect(targetsWritten(app.plugin, before)).toEqual([0]);
    expect(app.controller.getSnapshot().trainer.releaseFault).toBeUndefined();
    app.controller.dispose();
  });
});

describe('#1764 — a release from the background eases first, as it does in the foreground', () => {
  it('a game ride let go from the background on a climb: its flat road, then the Stop', async () => {
    const app = openApp('ios');
    await app.controller.pair('trainer');
    await settle();
    await app.controller.requestTrainerControl();
    await settle();
    await app.controller.start();
    const game = app.controller.simulationControl();
    if (game === undefined) throw new Error('no gradient handle');
    await game.setSimulationParameters({ grade: gradePercent(6) });
    await settle();
    const before = app.plugin.writes.length;
    app.show('hidden');

    await game.letGo();
    await settle();

    // Not held: the release's own flat road, `RELEASE_FLAT_ROAD`, at grade 0.
    expect(controlPointOpcodes(app.plugin, before)).toEqual([0x11, 0x08]);
    const flat = app.plugin.writes.slice(before).find((write) => write.value.getUint8(0) === 0x11);
    expect(flat?.value.getInt16(3, true)).toBe(0);
    expect(app.controller.getSnapshot().trainer.releaseFault).toBeUndefined();
    app.controller.dispose();
  });

  it('a release still walking up from a descent when the app leaves the screen: the flat road and the Stop then', async () => {
    const app = openApp('ios');
    await app.controller.pair('trainer');
    await settle();
    await app.controller.requestTrainerControl();
    await settle();
    await app.controller.start();
    const game = app.controller.simulationControl();
    if (game === undefined) throw new Error('no gradient handle');
    await game.setSimulationParameters({ grade: gradePercent(-9) });
    await app.advance(2);
    const before = app.plugin.writes.length;
    void game.letGo();
    await settle();
    await app.advance(1);

    app.show('hidden');
    await app.advance(1);

    // No step of the walk is sent from the background: the release's own flat road is.
    const grades = app.plugin.writes
      .slice(before)
      .filter((write) => write.value.getUint8(0) === 0x11)
      .map((write) => write.value.getInt16(3, true) / 100);
    expect(grades).toEqual([-7, -5, 0]);
    expect(controlPointOpcodes(app.plugin, before)).toEqual([0x11, 0x11, 0x11, 0x08]);
    expect(app.controller.getSnapshot().trainer.releaseFault).toBeUndefined();
    app.controller.dispose();
  });
});

describe('#1764 — Android is unchanged', () => {
  it('keeps writing a step boundary’s target with the page hidden, as its foreground service allows', async () => {
    const app = openApp('android');
    const before = await rideTheFirstStep(app);

    await acrossTheBoundaryInTheBackground(app);

    expect(targetsWritten(app.plugin, before)).toEqual([250]);
    app.controller.dispose();
  });
});

describe('the gate itself', () => {
  it('holds a gradient and a resistance as well as a target, with the hold named', async () => {
    const calls: string[] = [];
    const client = {
      setTargetPower: async () => {
        calls.push('power');
        return Promise.resolve(watts(1));
      },
      setSimulationParameters: async () => {
        calls.push('gradient');
        return Promise.resolve();
      },
      setTargetResistance: async () => {
        calls.push('resistance');
        return Promise.resolve(1);
      },
    };
    const open = (async () =>
      Promise.resolve({
        choice: { kind: 'none' },
        connection: { control: client, canSetPower: true, canSimulate: true, powerRange: {} },
      })) as unknown as OpenTrainer;
    let foreground = false;
    const attachment = await trainerForShell(
      open,
      'ios',
      () => foreground,
    )(KICKR.deviceId as never);
    const control = attachment.connection?.control;
    if (control === undefined) throw new Error('no client');

    const outcomes = await Promise.allSettled([
      control.setTargetPower(watts(200)),
      control.setSimulationParameters({} as never),
      control.setTargetResistance(1 as never),
    ]);
    expect(calls).toEqual([]);
    for (const outcome of outcomes) {
      expect(outcome.status).toBe('rejected');
      const reason = (outcome as PromiseRejectedResult).reason as unknown;
      expect(reason).toBeInstanceOf(TargetHeldBack);
      expect((reason as TargetHeldBack).hold).toBe('in-background');
    }

    foreground = true;
    await control.setSimulationParameters({} as never);
    expect(calls).toEqual(['gradient']);
  });

  it('lets the release’s flat road through from the background, and no other gradient', async () => {
    const sent: unknown[] = [];
    const client = {
      setSimulationParameters: async (parameters: unknown, procedure: unknown) => {
        sent.push([parameters, procedure]);
        return Promise.resolve();
      },
    };
    const open = (async () =>
      Promise.resolve({
        choice: { kind: 'none' },
        connection: { control: client, canSetPower: true, canSimulate: true, powerRange: {} },
      })) as unknown as OpenTrainer;
    const attachment = await trainerForShell(open, 'ios', () => false)(KICKR.deviceId as never);
    const control = attachment.connection?.control;
    if (control === undefined) throw new Error('no client');

    await expect(control.setSimulationParameters({ grade: 0 } as never)).rejects.toBeInstanceOf(
      TargetHeldBack,
    );
    // A workout's free stretch is the same road, and is held as before (D-15).
    await expect(control.setSimulationParameters(FLAT_ROAD)).rejects.toBeInstanceOf(TargetHeldBack);
    const procedure = { answerWithinSeconds: 1 as never };
    await control.setSimulationParameters(RELEASE_FLAT_ROAD, procedure);
    // The one object, and the release's deadline, passed on as they came.
    expect(sent).toStrictEqual([[RELEASE_FLAT_ROAD, procedure]]);
  });

  it('reads a page as in the foreground only while it is visible', () => {
    expect(documentInForeground({ visibilityState: 'visible' })()).toBe(true);
    expect(documentInForeground({ visibilityState: 'hidden' })()).toBe(false);
  });
});
