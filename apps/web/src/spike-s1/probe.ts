// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike S1's probe (#1753). **THROWAWAY: this file lives on the branch
 * `spike/issue-1753-s1-probe` and is never merged** (the issue's Component line,
 * and `docs/spikes/0044-*.md` §3, which is the protocol this serves).
 *
 * It writes one IndexedDB row per event, each in its own transaction, so that a
 * row exists only if JavaScript ran AND the write committed. Nothing is counted
 * in memory: a counter in a suspended process is the harness that cannot see
 * the failure the spike is looking for.
 *
 * Rows:
 * - `boot`: the page started. A second `boot` inside a run is a WebContent kill.
 * - `notify`: a GATT notification reached JS, from `apps/mobile`'s transport,
 *   with the characteristic and the payload bytes in hex. Heart rate only in
 *   the protocol; the payload is a sensor value, never a coordinate.
 * - `tick`: a 1 s `setInterval`, so a gap in `notify` can be told apart from a
 *   gap in JS running at all.
 * - `visibility`, `pagehide`, `pageshow`, `freeze`, `resume`: lifecycle.
 *
 * Read back from Safari Web Inspector with `await __s1.summary(fromMs, toMs)`
 * and `await __s1.recorded(fromMs, toMs)`. Both are JSON-serialisable.
 */

import { getRecordedSeries } from './recorded';
import { summarise, type ProbeEvent, type ProbeKind } from './summarise';

const DB_NAME = 'oyl-s1-probe';
const STORE = 'events';

let opened: Promise<IDBDatabase | undefined> | undefined;

function db(): Promise<IDBDatabase | undefined> {
  opened ??= new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { autoIncrement: true });
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      resolve(undefined);
    };
  });
  return opened;
}

/** One row, in its own transaction. Never throws: the probe must not end a ride. */
export function record(kind: ProbeKind, detail?: string): void {
  const row: ProbeEvent = {
    kind,
    ms: Date.now(),
    perf: performance.now(),
    ...(detail === undefined ? {} : { detail }),
  };
  void db().then((handle) => {
    if (handle === undefined) {
      return;
    }
    try {
      handle.transaction(STORE, 'readwrite').objectStore(STORE).add(row);
    } catch {
      // A closed handle or a full quota: the row is lost, and the gap shows it.
    }
  });
}

async function readAll(): Promise<ProbeEvent[]> {
  const handle = await db();
  if (handle === undefined) {
    return [];
  }
  return new Promise((resolve, reject) => {
    const request = handle.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    request.onsuccess = () => {
      resolve(request.result as ProbeEvent[]);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('probe read failed'));
    };
  });
}

function hex(value: DataView): string {
  let out = '';
  for (let i = 0; i < value.byteLength; i += 1) {
    out += value.getUint8(i).toString(16).padStart(2, '0');
  }
  return out;
}

/** What `installS1Probe` needs from the composition root. */
export interface ProbeHost {
  readonly store: Parameters<typeof getRecordedSeries>[0];
}

/** Starts the probe. Called once, from `main.tsx`, on the throwaway build only. */
export function installS1Probe(host: ProbeHost): void {
  record('boot', String(performance.timeOrigin));
  setInterval(() => {
    record('tick');
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    record('visibility', document.visibilityState);
  });
  window.addEventListener('pagehide', () => {
    record('pagehide');
  });
  window.addEventListener('pageshow', () => {
    record('pageshow');
  });
  document.addEventListener('freeze', () => {
    record('freeze');
  });
  document.addEventListener('resume', () => {
    record('resume');
  });

  const hooks = globalThis as unknown as {
    __oylS1Notify?: (characteristic: string, value: DataView) => void;
    __s1?: unknown;
  };
  hooks.__oylS1Notify = (characteristic, value) => {
    record('notify', `${characteristic}:${hex(value)}`);
  };
  hooks.__s1 = {
    summary: async (fromMs?: number, toMs?: number) =>
      summarise(await readAll(), fromMs ?? 0, toMs ?? Number.MAX_SAFE_INTEGER),
    events: readAll,
    recorded: async (fromMs?: number, toMs?: number) => getRecordedSeries(host.store, fromMs, toMs),
  };
}
