// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike #3602's JavaScript half. **THROWAWAY: this file lives on the branch
 * `spike/issue-3602-ask-probe` and is never merged.** The protocol it serves is
 * `docs/spikes/0045-*.md` §3.
 *
 * Driven by hand from Safari Web Inspector as `__ask`:
 *
 * - `await __ask.status()`: the OS, whether AccessorySetupKit is there, the
 *   Bluetooth authorisation, and the accessories ASK has authorised.
 * - `await __ask.pick(['ftms'])`, `pick(['hr'])`, …: the ASK picker (row 1).
 *   `pick(kinds, { filter: true })` is the iOS 26.1 filtered picker.
 * - `await __ask.handoff(id)`: the existing BLE plugin, given ASK's identifier,
 *   initialises, retrieves, connects, lists services and subscribes to the first
 *   data characteristic it finds (row 2). Counts arrivals; never logs a value.
 * - `await __ask.requestControl(id)`: **the one trainer write of the spike**, an
 *   FTMS Request Control (op code 0x00). It sets no resistance and no target. Run
 *   it only at the bike, as the explicit step §3 names (row 2).
 * - `await __ask.arm(id)`, `disarm()`, `log()`, `clearLog()`: row 3's native log.
 */

interface CapacitorBridge {
  nativePromise(plugin: string, method: string, options?: object): Promise<Record<string, unknown>>;
  addListener(
    plugin: string,
    event: string,
    callback: (data: Record<string, unknown>) => void,
  ): { remove(): Promise<void> };
}

const PROBE = 'AccessorySetupProbe';
const BLE = 'BluetoothLe';

const base = (short: string): string => `0000${short}-0000-1000-8000-00805f9b34fb`;

/** Data characteristics, first match wins: HR measurement, CP measurement, indoor bike, CSC. */
const DATA = [
  { service: '180d', characteristic: '2a37' },
  { service: '1818', characteristic: '2a63' },
  { service: '1826', characteristic: '2ad2' },
  { service: '1816', characteristic: '2a5b' },
] as const;

function bridge(): CapacitorBridge | undefined {
  return (globalThis as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
}

async function call(plugin: string, method: string, options: object = {}): Promise<unknown> {
  const cap = bridge();
  if (cap === undefined) {
    throw new Error('not in the native shell');
  }
  return cap.nativePromise(plugin, method, options);
}

const note = (text: string): Promise<unknown> => call(PROBE, 'note', { text });

/** Listens under both spellings the plugin's key could take, and counts. */
function count(id: string, service: string, characteristic: string): () => number {
  let arrivals = 0;
  const cap = bridge();
  for (const key of [
    `notification|${id}|${base(service)}|${base(characteristic)}`,
    `notification|${id}|${service}|${characteristic}`,
  ]) {
    cap?.addListener(BLE, key, () => {
      arrivals += 1;
    });
  }
  return () => arrivals;
}

export function installAskProbe(): void {
  if (bridge() === undefined) {
    return;
  }
  const probe = {
    status: () => call(PROBE, 'status'),
    pick: (kinds?: string[], options: { filter?: boolean; immediate?: boolean } = {}) =>
      call(PROBE, 'showPicker', { ...(kinds === undefined ? {} : { kinds }), ...options }),
    remove: (bluetoothIdentifier: string) => call(PROBE, 'remove', { bluetoothIdentifier }),

    async handoff(id: string): Promise<Record<string, unknown>> {
      const steps: Record<string, unknown> = {};
      const step = async (name: string, run: () => Promise<unknown>): Promise<unknown> => {
        const started = performance.now();
        try {
          const result = await run();
          steps[name] = { ok: true, ms: Math.round(performance.now() - started) };
          return result;
        } catch (error) {
          steps[name] = { ok: false, error: String(error) };
          throw error;
        }
      };
      try {
        await step('initialize', () => call(BLE, 'initialize', {}));
        const found = (await step('getDevices', () =>
          call(BLE, 'getDevices', { deviceIds: [id] }),
        )) as { devices?: unknown[] };
        steps.retrieved = found.devices?.length ?? 0;
        await step('connect', () => call(BLE, 'connect', { deviceId: id, timeout: 15000 }));
        const services = (await step('getServices', () =>
          call(BLE, 'getServices', { deviceId: id }),
        )) as { services?: { uuid: string }[] };
        const offered = (services.services ?? []).map((one) => one.uuid.toLowerCase());
        steps.services = offered;
        const data = DATA.find((one) => offered.some((uuid) => uuid.includes(one.service)));
        if (data !== undefined) {
          const arrivals = count(id, data.service, data.characteristic);
          await step('startNotifications', () =>
            call(BLE, 'startNotifications', {
              deviceId: id,
              service: base(data.service),
              characteristic: base(data.characteristic),
            }),
          );
          await new Promise((resolve) => setTimeout(resolve, 10_000));
          steps.notificationsIn10s = arrivals();
        }
      } catch {
        // `steps` already holds the failure.
      }
      await note(`handoff ${JSON.stringify(steps)}`);
      return steps;
    },

    /** FTMS Request Control (0x00): takes control, sets nothing. At the bike only. */
    async requestControl(id: string): Promise<Record<string, unknown>> {
      const responses = count(id, '1826', '2ad9');
      const result: Record<string, unknown> = {};
      try {
        await call(BLE, 'startNotifications', {
          deviceId: id,
          service: base('1826'),
          characteristic: base('2ad9'),
        });
        await call(BLE, 'write', {
          deviceId: id,
          service: base('1826'),
          characteristic: base('2ad9'),
          value: '00',
        });
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        result.written = true;
        result.indications = responses();
      } catch (error) {
        result.error = String(error);
      }
      await note(`requestControl ${JSON.stringify(result)}`);
      return result;
    },

    arm: (bluetoothIdentifier: string) => call(PROBE, 'arm', { bluetoothIdentifier }),
    disarm: () => call(PROBE, 'disarm'),
    log: async () => ((await call(PROBE, 'log')) as { text: string }).text,
    clearLog: () => call(PROBE, 'clearLog'),
  };
  (globalThis as unknown as { __ask: typeof probe }).__ask = probe;
  void note('page boot').catch(() => undefined);
}
