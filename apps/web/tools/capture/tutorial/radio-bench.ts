// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The made-up trainer and heart rate strap a tutorial pairs — #5009.
 *
 * This runs in the page the capture tool opens, before the app's own code
 * (`radio-script.ts`), and puts the sensors package's scripted Web Bluetooth
 * stack where `navigator.bluetooth` is. Everything above that is the app's own:
 * its Devices screen, its ride controller, its transport and its words. So a
 * tutorial shows what a rider's screen says when a trainer is missing, will not
 * connect, belongs to another app or drops out, and nothing in the app is told
 * to say it.
 *
 * ⚠️ **It is in no build of the app**, the capture tool's among them: the tool
 * hands it to the browser as text. {@link CAPTURE_RADIO_MARK} begins each
 * device's id, and `../capture-stays-out.ts` fails a build that carries it.
 *
 * ⚠️ The browser's own list of devices is the browser's window and not the
 * page's, so no film of the page can show it: a press of *Pair* picks the
 * made-up device at once, or fails as {@link DeviceState} says. Where a tutorial
 * draws a list of its own in its place (`tutorial-cards.ts`), the app is kept
 * waiting as the browser would keep it, from {@link CaptureRadio.openList} until
 * {@link CaptureRadio.closeList} (#5010).
 */

import {
  canonicalUuid,
  FITNESS_MACHINE_CONTROL_POINT,
  FITNESS_MACHINE_FEATURE,
  FITNESS_MACHINE_SERVICE,
  FITNESS_MACHINE_STATUS,
  HEART_RATE_MEASUREMENT,
  HEART_RATE_SERVICE,
  INDOOR_BIKE_DATA,
  SUPPORTED_POWER_RANGE,
  SUPPORTED_RESISTANCE_LEVEL_RANGE,
} from '@onyourleft/sensors/protocol';
import type { BluetoothPort } from '@onyourleft/sensors/web-bluetooth';
import { createFakeBluetooth, domError } from '@onyourleft/sensors/web-bluetooth/testing';

/** What each made-up device's id begins with. Mirrored by `../capture-stays-out.ts`, which cannot import this. */
export const CAPTURE_RADIO_MARK = 'oyl-capture-radio:';

/** The names the made-up devices advertise: no maker's, and nobody's. */
export const TRAINER_NAME = 'Demo trainer';
export const STRAP_NAME = 'Demo strap';

/**
 * What a made-up device does, from the moment a step says so:
 *
 * - `ready`: it is in the list, connects, and sends readings;
 * - `not-listed`: the browser's list closes with nothing chosen;
 * - `blocked`: the browser will not let the app look for devices;
 * - `refused`: it is chosen, and the connection does not come up;
 * - `held`: it connects and sends readings, and another app has control of it;
 * - `lost`: the link drops, and the device is out of reach until it is `ready`.
 */
export type DeviceState = 'ready' | 'not-listed' | 'blocked' | 'refused' | 'held' | 'lost';

/** What a step changes; a device it does not name stays as it was. Both start `ready`. */
export interface BluetoothChange {
  readonly trainer?: DeviceState;
  readonly strap?: Exclude<DeviceState, 'held'>;
  /** #5011: `off` is Bluetooth switched off on the device the app is on. It starts `on`. */
  readonly radio?: 'on' | 'off';
  /**
   * #5011: how the made-up rider pedals. They start `steady`. `slow` is legs too
   * slow for a held target; `still` is not pedalling yet, or a trainer that has
   * gone to sleep: it stays connected and sends nothing.
   */
  readonly legs?: 'steady' | 'slow' | 'still';
}

/** What the capture tool drives it with, as `window.__oylCaptureRadio`. */
export interface CaptureRadio {
  readonly bluetooth: BluetoothPort;
  change(change: BluetoothChange): void;
  /** The next press of *Pair* waits for {@link closeList}. */
  openList(): void;
  /**
   * The device called `name` is chosen from the list the app is waiting on, or
   * with none, the list is closed. Throws where the app is not waiting, or asked
   * for another kind of device.
   */
  closeList(name?: string): void;
  /** One turn of the made-up devices' clock, {@link TICK_MS} of it. */
  tick(): void;
}

/** How often the devices are run: a control request is answered within it. */
export const TICK_MS = 100;
/** A reading every this many ticks, as a trainer and a strap send one about once a second. */
const TICKS_PER_READING = 10;
/** How long a refused connection takes to fail, in ticks. */
const TICKS_TO_REFUSE = 8;

/** FTMS control point: Response Code, and the two results used here. */
const RESPONSE = 0x80;
const REQUEST_CONTROL = 0x00;
const SUCCESS = 0x01;
const CONTROL_NOT_PERMITTED = 0x05;
/** FTMS control point requests that change what the trainer holds: Reset, Set Target Power, Stop or Pause. */
const RESET = 0x01;
const TARGET_POWER = 0x05;
const STOP = 0x08;
/** FTMS machine status: Control Permission Lost. */
const PERMISSION_LOST = 0xff;

const u16 = (value: number): [number, number] => [value & 0xff, (value >>> 8) & 0xff];

/** The turns a minute of {@link BluetoothChange.legs}, where they turn. */
const TURNS = { steady: 87, slow: 42 } as const;

/**
 * Reading `n` of the trainer, from 0: a rider going steadily, the same on every
 * run. `held` is the power the app has it hold, in watts: it is then what is read.
 */
export function trainerReading(
  n: number,
  held?: number,
  legs: keyof typeof TURNS = 'steady',
): Uint8Array {
  const sway = Math.sin(n / 5);
  const speed = Math.round((29.4 + 0.5 * sway) * 100);
  const cadence = Math.round(TURNS[legs] + 2 * Math.sin(n / 3)) * 2;
  const power = Math.round(held === undefined ? 182 + 7 * sway : Math.max(0, held + 2 * sway));
  // Flags: cadence and power beside the speed every reading has.
  return Uint8Array.from([0x44, 0x00, ...u16(speed), ...u16(cadence), ...u16(power)]);
}

/** Reading `n` of the strap: 128 beats a minute and a little either side. */
export function strapReading(n: number): Uint8Array {
  return Uint8Array.from([0, Math.round(128 + 3 * Math.sin(n / 7))]);
}

/** The made-up devices, by the name a script calls them. */
export type DeviceKey = 'trainer' | 'strap';

const NAMES: Readonly<Record<DeviceKey, string>> = { trainer: TRAINER_NAME, strap: STRAP_NAME };

/** The made-up devices over the scripted stack; nothing moves until {@link CaptureRadio.tick}. */
export function createCaptureRadio(): CaptureRadio {
  const ids: Readonly<Record<DeviceKey, string>> = {
    trainer: `${CAPTURE_RADIO_MARK}trainer`,
    strap: `${CAPTURE_RADIO_MARK}strap`,
  };
  const { bluetooth, bench } = createFakeBluetooth({
    devices: [
      {
        id: ids.trainer,
        name: TRAINER_NAME,
        services: [
          {
            uuid: FITNESS_MACHINE_SERVICE,
            characteristics: [
              INDOOR_BIKE_DATA,
              FITNESS_MACHINE_CONTROL_POINT,
              FITNESS_MACHINE_STATUS,
              SUPPORTED_POWER_RANGE,
              SUPPORTED_RESISTANCE_LEVEL_RANGE,
              FITNESS_MACHINE_FEATURE,
            ],
            readValues: {
              // 0 W to 2000 W by 5 W, and Power Target plus Simulation offered.
              [SUPPORTED_POWER_RANGE]: Uint8Array.from([0, 0, 0xd0, 0x07, 5, 0]),
              [SUPPORTED_RESISTANCE_LEVEL_RANGE]: Uint8Array.from([0, 0, 200, 0, 5, 0]),
              [FITNESS_MACHINE_FEATURE]: Uint8Array.from([0x82, 0, 0, 0, 0x08, 0x20, 0, 0]),
            },
            properties: { [FITNESS_MACHINE_CONTROL_POINT]: 'indicate' },
          },
        ],
      },
      {
        id: ids.strap,
        name: STRAP_NAME,
        services: [{ uuid: HEART_RATE_SERVICE, characteristics: [HEART_RATE_MEASUREMENT] }],
      },
    ],
  });
  const trainer = bench.device(ids.trainer);
  const strap = bench.device(ids.strap);
  const state: Record<DeviceKey, DeviceState> = { trainer: 'ready', strap: 'ready' };
  let legs: NonNullable<BluetoothChange['legs']> = 'steady';
  /** The power the app has asked the trainer to hold, in watts. */
  let held: number | undefined;
  let ticks = 0;
  /** Control requests answered so far, of those the trainer was sent. */
  let answered = 0;
  /** When the connection now being refused was first seen, in ticks. */
  let refusing: number | undefined;
  /** Whether the next request waits for the drawn list, and the one that is waiting. */
  let listed = false;
  let waiting:
    { readonly key: DeviceKey | undefined; readonly close: (chosen: boolean) => void } | undefined;

  /** Which made-up device a request for `options` is after, if either. */
  const wanted = (
    options: Parameters<BluetoothPort['requestDevice']>[0],
  ): DeviceKey | undefined => {
    const filters = options !== undefined && 'filters' in options ? options.filters : [];
    const services = filters.flatMap((filter) => filter.services ?? []).map(canonicalUuid);
    if (services.includes(FITNESS_MACHINE_SERVICE)) return 'trainer';
    return services.includes(HEART_RATE_SERVICE) ? 'strap' : undefined;
  };

  const answerControl = (): void => {
    if (!trainer.notifying(FITNESS_MACHINE_SERVICE, FITNESS_MACHINE_CONTROL_POINT)) return;
    const writes = trainer.writes(FITNESS_MACHINE_SERVICE, FITNESS_MACHINE_CONTROL_POINT);
    for (; answered < writes.length; answered += 1) {
      const [asked = REQUEST_CONTROL, low = 0, high = 0] = writes[answered] ?? [];
      if (state.trainer !== 'held') {
        if (asked === TARGET_POWER) held = low + high * 256;
        if (asked === STOP || asked === RESET) held = undefined;
      }
      trainer.notify(
        FITNESS_MACHINE_SERVICE,
        FITNESS_MACHINE_CONTROL_POINT,
        Uint8Array.from([
          RESPONSE,
          asked,
          state.trainer === 'held' ? CONTROL_NOT_PERMITTED : SUCCESS,
        ]),
      );
    }
  };

  const refuseConnections = (): void => {
    if (bench.held.length === 0) {
      refusing = undefined;
      return;
    }
    refusing ??= ticks;
    if (ticks - refusing < TICKS_TO_REFUSE) return;
    for (const connect of [...bench.held]) connect.fail(domError('NetworkError'));
  };

  return {
    bluetooth: {
      ...bluetooth,
      requestDevice: async (options) => {
        const key = wanted(options);
        const chosen =
          !listed ||
          (await new Promise<boolean>((close) => {
            listed = false;
            waiting = { key, close };
          }));
        const asked = key === undefined || !chosen ? 'not-listed' : state[key];
        if (asked === 'blocked') {
          bench.setChooser({ kind: 'fail', error: domError('NotAllowedError') });
        } else if (asked === 'not-listed' || asked === 'lost') {
          bench.setChooser({ kind: 'cancel' });
        } else {
          bench.setChooser({ kind: 'first-match' });
        }
        if (asked === 'refused') bench.hold('connect');
        else bench.release('connect');
        return bluetooth.requestDevice(options);
      },
    },
    openList: () => {
      listed = true;
    },
    closeList: (name) => {
      if (waiting === undefined) throw new Error('tutorial: the app is not choosing a device');
      const { key, close } = waiting;
      if (name !== undefined && (key === undefined || NAMES[key] !== name)) {
        throw new Error(`tutorial: the app did not ask for ${name}`);
      }
      waiting = undefined;
      close(name !== undefined);
    },
    change: (change) => {
      if (change.radio !== undefined) bench.setAvailability(change.radio === 'on');
      legs = change.legs ?? legs;
      for (const key of ['trainer', 'strap'] as const) {
        const next = change[key];
        if (next === undefined) continue;
        state[key] = next;
        const device = key === 'trainer' ? trainer : strap;
        if (next === 'lost' && device.connected) device.drop();
      }
      if (
        change.trainer === 'held' &&
        trainer.notifying(FITNESS_MACHINE_SERVICE, FITNESS_MACHINE_STATUS)
      ) {
        trainer.notify(
          FITNESS_MACHINE_SERVICE,
          FITNESS_MACHINE_STATUS,
          Uint8Array.from([PERMISSION_LOST]),
        );
      }
    },
    tick: () => {
      ticks += 1;
      answerControl();
      refuseConnections();
      if (ticks % TICKS_PER_READING !== 0) return;
      const n = ticks / TICKS_PER_READING;
      if (legs !== 'still' && trainer.notifying(FITNESS_MACHINE_SERVICE, INDOOR_BIKE_DATA)) {
        trainer.notify(FITNESS_MACHINE_SERVICE, INDOOR_BIKE_DATA, trainerReading(n, held, legs));
      }
      if (strap.notifying(HEART_RATE_SERVICE, HEART_RATE_MEASUREMENT)) {
        strap.notify(HEART_RATE_SERVICE, HEART_RATE_MEASUREMENT, strapReading(n));
      }
    },
  };
}
