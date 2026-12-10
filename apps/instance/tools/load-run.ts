// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The many-rooms load run (#792) — `load.ts` is the command. It rides MANY
 * rooms of mixed size and kind at once through the instance's public address,
 * each room ridden by `race-load-run.ts` §`raceLoad` (real sign-in, real
 * tickets, the real protocol), and reads the instance's own `/metrics` beside
 * it at set minutes, so one run reports what reached the riders and what the
 * room workers say about themselves.
 *
 * The rooms are opened by the operator ON the box (`room-open`, which only the
 * operator's CLI can do), and the riders run OFF it: {@link roomOpenCommands}
 * prints the lines to run there. The load accounts are made and erased there
 * too (`load-accounts add`, `load-accounts erase`).
 *
 * What it does NOT measure, because nothing off the box can: the box's CPU per
 * process, the proxy's CPU, and the wire bytes on the box's interface. Those
 * are read on the box beside the run (#3516). It reports no token, no athlete
 * id, no display name and no coordinate, and a room id only as the plan named
 * it.
 */

import { raceLoad, type RaceLoadReport, type RiderKey } from './race-load-run.ts';

export type RoomKind = 'race' | 'ride';

/** Rooms of one size and kind: `20x5:ride` is twenty group rides of five riders. */
export interface RoomGroup {
  readonly rooms: number;
  readonly riders: number;
  readonly kind: RoomKind;
}

/** One room the run will ride. */
export interface PlannedRoom {
  readonly roomId: string;
  readonly riders: number;
  readonly kind: RoomKind;
}

/** The most rooms or riders per room one plan will name: a typo, not a load. */
const MOST = 10_000;

function wholeNumber(text: string, what: string): number {
  if (!/^[1-9][0-9]*$/.test(text)) throw new Error(`${what} must be a whole number above 0`);
  const value = Number(text);
  if (value > MOST) throw new Error(`${what} must be at most ${String(MOST)}`);
  return value;
}

/**
 * Reads a mix such as `20x5:ride,2x50:race`: groups of `<rooms>x<riders>`,
 * each with an optional `:<kind>`, which is `fallbackKind` when left off.
 */
export function parseMix(text: string, fallbackKind: RoomKind): RoomGroup[] {
  const parts = text.split(',').map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part === '')) {
    throw new Error('--mix is groups like 20x5:ride,2x50:race');
  }
  return parts.map((part) => {
    const match = /^([0-9]+)x([0-9]+)(?::([a-z]+))?$/.exec(part);
    if (match === null) throw new Error(`--mix group "${part}" is not <rooms>x<riders>[:kind]`);
    const kind = match[3] ?? fallbackKind;
    if (kind !== 'race' && kind !== 'ride') {
      throw new Error(`--mix group "${part}" has kind "${kind}": race or ride`);
    }
    return {
      rooms: wholeNumber(match[1] ?? '', 'a --mix room count'),
      riders: wholeNumber(match[2] ?? '', 'a --mix rider count'),
      kind,
    };
  });
}

/**
 * The rooms of a run, named `<prefix>-<kind>-<riders>-<n>`: `--rooms N
 * --riders M` is one group of N rooms of M, and a mix is its groups in order.
 */
export function planRooms(groups: readonly RoomGroup[], prefix = 'load'): PlannedRoom[] {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(prefix)) {
    throw new Error('a room prefix is 1 to 64 letters, digits, - and _');
  }
  const plan: PlannedRoom[] = [];
  const seen = new Map<string, number>();
  for (const group of groups) {
    for (let i = 0; i < group.rooms; i += 1) {
      const stem = `${prefix}-${group.kind}-${String(group.riders)}`;
      const n = (seen.get(stem) ?? 0) + 1;
      seen.set(stem, n);
      plan.push({ roomId: `${stem}-${String(n)}`, riders: group.riders, kind: group.kind });
    }
  }
  return plan;
}

/** Every rider in a plan. */
export function ridersIn(plan: readonly PlannedRoom[]): number {
  return plan.reduce((sum, room) => sum + room.riders, 0);
}

/**
 * A race long enough that nobody finishes inside `minutes`: the fastest rider
 * `riderProfile` makes (4 W/kg) rides under 15 m/s on the flat, so the line
 * is put at 20 m/s for the whole run. A race that ends early stops loading
 * its room, and the run would read light.
 */
export function raceLengthMetres(minutes: number): number {
  return Math.ceil(minutes * 60 * 20);
}

/**
 * The operator's lines that open the plan's rooms, to run ON the box. A ride
 * room is given the same length: a group ride loops it and never ends.
 */
export function roomOpenCommands(plan: readonly PlannedRoom[], lengthMetres: number): string[] {
  return plan.map(
    (room) =>
      `node src/operator/cli.ts room-open ${room.roomId} --kind ${room.kind} --length ${String(lengthMetres)}`,
  );
}

/** One room worker as `/metrics` reports it. */
export interface WorkerSample {
  readonly worker: string;
  readonly rooms: number | null;
  readonly connectedRiders: number | null;
  readonly tickLatenessP50Ms: number | null;
  readonly tickLatenessP99Ms: number | null;
  readonly residentBytes: number | null;
}

/**
 * The room workers' lines of a `/metrics` document (`src/metrics.ts`), by
 * worker. Anything else in the document is ignored; a worker that has no
 * tick lateness yet has `null` there, as the endpoint writes no line for it.
 */
export function workerSamples(document: string): WorkerSample[] {
  const workers = new Map<string, Record<string, number>>();
  for (const raw of document.split('\n')) {
    const match = /^(oyl_[a-z_]+)\{([^}]*)\} (\S+)$/.exec(raw.trim());
    if (match === null) continue;
    const [, name = '', labelText = '', valueText = ''] = match;
    const labels = Object.fromEntries(
      [...labelText.matchAll(/([a-z_]+)="([^"]*)"/g)].map((m) => [m[1] ?? '', m[2] ?? '']),
    );
    const worker = labels['worker'];
    const value = Number(valueText);
    if (worker === undefined || worker === 'router' || !Number.isFinite(value)) continue;
    const key =
      name === 'oyl_room_tick_lateness_ms'
        ? labels['quantile'] === '0.5'
          ? 'p50'
          : labels['quantile'] === '0.99'
            ? 'p99'
            : undefined
        : (
            {
              oyl_rooms: 'rooms',
              oyl_room_connected_riders: 'riders',
              oyl_room_worker_resident_bytes: 'rss',
            } as Record<string, string>
          )[name];
    if (key === undefined) continue;
    const entry = workers.get(worker) ?? {};
    entry[key] = value;
    workers.set(worker, entry);
  }
  return [...workers.entries()]
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([worker, v]) => ({
      worker,
      rooms: v['rooms'] ?? null,
      connectedRiders: v['riders'] ?? null,
      tickLatenessP50Ms: v['p50'] ?? null,
      tickLatenessP99Ms: v['p99'] ?? null,
      residentBytes: v['rss'] ?? null,
    }));
}

/** The worst of the samples, per worker: the run's tick lateness and memory, as `/metrics` saw them. */
export function worstByWorker(samples: readonly (readonly WorkerSample[])[]): {
  readonly worker: string;
  readonly tickLatenessP50MsWorst: number | null;
  readonly tickLatenessP99MsWorst: number | null;
  readonly residentBytesMost: number | null;
}[] {
  const by = new Map<string, WorkerSample[]>();
  for (const sample of samples) {
    for (const worker of sample) by.set(worker.worker, [...(by.get(worker.worker) ?? []), worker]);
  }
  const most = (values: (number | null)[]): number | null => {
    const present = values.filter((v): v is number => v !== null);
    return present.length === 0 ? null : Math.max(...present);
  };
  return [...by.entries()]
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([worker, all]) => ({
      worker,
      tickLatenessP50MsWorst: most(all.map((w) => w.tickLatenessP50Ms)),
      tickLatenessP99MsWorst: most(all.map((w) => w.tickLatenessP99Ms)),
      residentBytesMost: most(all.map((w) => w.residentBytes)),
    }));
}

export interface LoadRunOptions {
  /** The instance's origin, as `raceLoad` takes it. */
  readonly url: string;
  readonly plan: readonly PlannedRoom[];
  /** One key per rider: the first room's riders take the first keys, and so on. */
  readonly keys: readonly RiderKey[];
  readonly namePrefix: string;
  readonly maximumMs: number;
  /** The operator's `/metrics` token; without it the run reads no server numbers. */
  readonly metricsToken?: string;
  /**
   * Where `/metrics` is reached, when it is not the riders' origin. A hosted instance answers
   * `/metrics` 404 on its public address by design, so the run reads it over a port-forward.
   */
  readonly metricsUrl?: string;
  /** When to read `/metrics`, in ms from the start; it is read once more at the end. */
  readonly sampleAtMs?: readonly number[];
  readonly rateLimitedWaitMs?: number;
  readonly backoffMs?: number;
}

export interface LoadRunReport {
  readonly startedAt: string;
  readonly rooms: number;
  readonly riders: number;
  /** Each room's own report, by the id the plan gave it. */
  readonly byRoom: readonly {
    readonly roomId: string;
    readonly kind: RoomKind;
    readonly report: RaceLoadReport;
  }[];
  /** Every room together. */
  readonly totals: {
    readonly frames: number;
    readonly missingTicks: number;
    readonly disconnects: number;
    readonly rejoins: number;
    readonly applicationBytes: { readonly received: number; readonly sent: number };
    /** The worst room's rider-side lateness p99 and max (each room's figures are over its own riders). */
    readonly frameLatenessP99MsWorstRoom: number | null;
    readonly frameLatenessMaxMs: number | null;
    /** Rooms whose run stopped for a refusal: a misconfigured plan, not load. */
    readonly abortedRooms: number;
  };
  /** `/metrics` read at each sample time and at the end, or `null` with no token. */
  readonly server: {
    readonly samples: readonly { readonly atSecond: number; readonly workers: WorkerSample[] }[];
    readonly worstByWorker: ReturnType<typeof worstByWorker>;
  } | null;
}

/** The sample times of a run of `maximumMs`: 5, 20 and 60 minutes, the last one included when the run is that long. */
export function sampleTimesMs(maximumMs: number): number[] {
  return [5, 20, 60].map((m) => m * 60_000).filter((at) => at <= maximumMs);
}

async function readMetrics(origin: string, token: string): Promise<WorkerSample[]> {
  const answer = await fetch(new URL('/metrics', origin), {
    headers: { authorization: `Bearer ${token}` },
  });
  if (answer.status === 404) {
    throw new Error(
      '/metrics answered 404: a public address does not serve it. Reach it over an SSH port-forward and pass --metrics-url http://127.0.0.1:<port>',
    );
  }
  if (answer.status !== 200) {
    throw new Error(`/metrics answered ${String(answer.status)}: is the token the operator's?`);
  }
  return workerSamples(await answer.text());
}

/** Rides every room of the plan at once, and reads `/metrics` beside them. */
export async function loadRun(options: LoadRunOptions): Promise<LoadRunReport> {
  const riders = ridersIn(options.plan);
  if (options.keys.length !== riders) {
    throw new Error(
      `the plan has ${String(riders)} riders and the keys file ${String(options.keys.length)} keys`,
    );
  }
  const origin = new URL(options.metricsUrl ?? options.url).origin;
  const started = Date.now();
  // The token is checked before any rider signs in: a wrong one is a wasted hour.
  const token = options.metricsToken;
  const samples: { atSecond: number; workers: WorkerSample[] }[] = [];
  const sample = async (): Promise<void> => {
    if (token === undefined) return;
    samples.push({
      atSecond: Math.round((Date.now() - started) / 1000),
      workers: await readMetrics(origin, token),
    });
  };
  await sample();

  const timers = (token === undefined ? [] : (options.sampleAtMs ?? [])).map((at) =>
    setTimeout(() => {
      void sample().catch(() => undefined);
    }, at),
  );
  let next = 0;
  const runs = options.plan.map((room) => {
    const keys = options.keys.slice(next, next + room.riders);
    next += room.riders;
    return raceLoad({
      url: options.url,
      roomId: room.roomId,
      kind: room.kind,
      keys,
      namePrefix: `${options.namePrefix} ${room.roomId}`,
      maximumMs: options.maximumMs,
      ...(options.rateLimitedWaitMs === undefined
        ? {}
        : { rateLimitedWaitMs: options.rateLimitedWaitMs }),
      ...(options.backoffMs === undefined ? {} : { backoffMs: options.backoffMs }),
    }).then((report) => ({ roomId: room.roomId, kind: room.kind, report }));
  });
  let byRoom: Awaited<(typeof runs)[number]>[];
  try {
    byRoom = await Promise.all(runs);
  } finally {
    for (const timer of timers) clearTimeout(timer);
  }
  await sample();

  const reports = byRoom.map((room) => room.report);
  const most = (values: (number | null)[]): number | null => {
    const present = values.filter((v): v is number => v !== null);
    return present.length === 0 ? null : Math.max(...present);
  };
  return {
    startedAt: new Date(started).toISOString(),
    rooms: options.plan.length,
    riders,
    byRoom,
    totals: {
      frames: reports.reduce((sum, r) => sum + r.frames.total, 0),
      missingTicks: reports.reduce((sum, r) => sum + r.missingTicks, 0),
      disconnects: reports.reduce((sum, r) => sum + r.disconnects.length, 0),
      rejoins: reports.reduce((sum, r) => sum + r.rejoinMs.length, 0),
      applicationBytes: {
        received: reports.reduce((sum, r) => sum + r.applicationBytes.received, 0),
        sent: reports.reduce((sum, r) => sum + r.applicationBytes.sent, 0),
      },
      frameLatenessP99MsWorstRoom: most(reports.map((r) => r.frameLatenessMs.p99)),
      frameLatenessMaxMs: most(reports.map((r) => r.frameLatenessMs.max)),
      abortedRooms: reports.filter((r) => r.abortReason !== null).length,
    },
    server:
      token === undefined
        ? null
        : { samples, worstByWorker: worstByWorker(samples.map((s) => s.workers)) },
  };
}
