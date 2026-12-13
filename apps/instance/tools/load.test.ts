// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The many-rooms load run's own code (#792): its plan, its reading of
 * `/metrics` (against the document `src/metrics.ts` really writes), and one
 * short run of two rooms of different kinds against an instance on this
 * machine with `/metrics` on. The real run is an hour on the box, off it.
 *
 * Each case runs inside Vitest's 5 s default (#1688); the run's own limit is
 * {@link RUN_LIMIT_MS}, under it, as `race-load.test.ts` does.
 */

import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { startInstance, type StartedInstance } from '../src/instance.ts';
import { heldLoopbackPort, testConfig, type HeldLoopbackPort } from '../src/instance-testing.ts';
import { HttpCounters, renderMetrics } from '../src/metrics.ts';
import { roomOpen } from '../src/operator/commands.ts';
import { readServerConfig } from '../src/server-config.ts';
import { migrateForDeploy } from '../src/store/serving.ts';
import {
  loadRun,
  parseMix,
  planRooms,
  sampleTimesMs,
  raceLengthMetres,
  ridersIn,
  roomOpenCommands,
  workerSamples,
  worstByWorker,
} from './load-run.ts';
import { newRiderKeys, raceLoad } from './race-load-run.ts';

const RUN_LIMIT_MS = 2_500;
const BACKOFF_MS = 20;
const TOKEN = 'load-run-test-token-0123456789abcdef';

let running: StartedInstance | undefined;
let held: HeldLoopbackPort | undefined;
let directory: string | undefined;
let side: Server | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
  await held?.close();
  held = undefined;
  await new Promise((resolve) => (side ? side.close(resolve) : resolve(undefined)));
  side = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
});

/** An instance with `/metrics` on and the given rooms open, as the operator opens them. */
async function instanceWithRooms(
  rooms: readonly { id: string; kind: 'race' | 'ride'; lengthMetres: number }[],
) {
  directory = await mkdtemp(join(tmpdir(), 'oyl-instance-load-'));
  const path = join(directory, 'instance.sqlite');
  await migrateForDeploy(path);
  const paths = { database: path, blobs: join(directory, 'blobs') };
  for (const room of rooms) {
    await roomOpen(paths, room.id, {
      kind: room.kind,
      lengthMetres: room.lengthMetres,
      countdownMs: 0,
    });
  }
  held = await heldLoopbackPort();
  const origin = `http://127.0.0.1:${String(held.port)}`;
  const server = readServerConfig(
    { database: path, origin, roomWorkers: '1', metrics: 'on', metricsToken: TOKEN },
    1,
  );
  if (!server.ok) throw new Error(server.problems.join(' '));
  running = await startInstance({
    config: testConfig({ bodyLimitBytes: 16_384, registration: 'open' }),
    server: server.config,
    version: '0',
    notices: '',
    log: () => undefined,
  });
  held.forwardTo(running.url);
  return origin;
}

/** How many requests the instance counted on a route PATTERN, read from its own `/metrics`. */
async function requestsTo(origin: string, route: string): Promise<number> {
  const answer = await fetch(new URL('/metrics', origin), {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  let count = 0;
  for (const line of (await answer.text()).split('\n')) {
    if (line.startsWith('oyl_http_requests_total{') && line.includes(`route="${route}"`)) {
      count += Number(line.split(' ').at(-1));
    }
  }
  return count;
}

describe('the plan — #792', () => {
  it('reads a mix of sizes and kinds, with the run’s kind where a group names none', () => {
    expect(parseMix('20x5:ride,2x50:race', 'race')).toEqual([
      { rooms: 20, riders: 5, kind: 'ride' },
      { rooms: 2, riders: 50, kind: 'race' },
    ]);
    expect(parseMix('3x4', 'ride')).toEqual([{ rooms: 3, riders: 4, kind: 'ride' }]);
  });

  it('refuses a mix it cannot read, rather than riding a different load', () => {
    for (const bad of ['', '20x5,', '20by5', '0x5', '5x0', '2x5:sprint', '2x5:race:ride']) {
      expect(() => parseMix(bad, 'race'), bad).toThrow();
    }
    expect(() => parseMix('99999x5', 'race')).toThrow(/at most/);
  });

  it('names each room once, by kind and size, and counts the riders', () => {
    const plan = planRooms(parseMix('2x5:ride,1x50:race,1x5:ride', 'race'));
    expect(plan.map((room) => room.roomId)).toEqual([
      'load-ride-5-1',
      'load-ride-5-2',
      'load-race-50-1',
      'load-ride-5-3',
    ]);
    expect(ridersIn(plan)).toBe(65);
    expect(() => planRooms(parseMix('1x1', 'race'), 'no spaces')).toThrow();
  });

  it('opens each room on the box with a line long enough that no race ends inside the run', () => {
    const plan = planRooms(parseMix('1x5:ride,1x5:race', 'race'));
    const length = raceLengthMetres(60);
    // The fastest profile rides under 15 m/s: 60 minutes of it is under 54 km.
    expect(length).toBeGreaterThan(60 * 60 * 15);
    expect(roomOpenCommands(plan, length)).toEqual([
      `node src/operator/cli.ts room-open load-ride-5-1 --kind ride --length ${String(length)}`,
      `node src/operator/cli.ts room-open load-race-5-1 --kind race --length ${String(length)}`,
    ]);
  });

  it('prints the same plan from the command line', () => {
    const tool = fileURLToPath(new URL('./load.ts', import.meta.url));
    const done = spawnSync(
      process.execPath,
      [tool, '--', 'plan', '--mix', '1x2:ride,1x3', '--minutes', '1'],
      { encoding: 'utf8' },
    );
    expect(done.stderr).toBe('');
    expect(done.stdout.split('\n')).toEqual([
      '# 2 rooms, 5 riders. Run on the box:',
      'node src/operator/cli.ts room-open load-ride-2-1 --kind ride --length 1200',
      'node src/operator/cli.ts room-open load-race-3-1 --kind race --length 1200',
      '',
    ]);
  });
});

describe('reading /metrics — #792', () => {
  it('reads each worker’s rooms, riders, tick lateness and memory from the document the instance writes', () => {
    const document = renderMetrics(
      [
        {
          index: 0,
          connectedRiders: 12,
          rooms: 3,
          tickLatenessP50Ms: 1.5,
          tickLatenessP99Ms: 40,
          rssBytes: 90_000_000,
          refusals: { 'ticket-refused': 2 },
        },
        {
          index: 1,
          connectedRiders: 0,
          rooms: 0,
          tickLatenessP50Ms: null,
          tickLatenessP99Ms: null,
          rssBytes: 50_000_000,
          refusals: {},
        },
      ],
      new HttpCounters(),
      {
        ceilings: {},
        counts: { sockets: 12, rooms: 3, seated: 12 },
        refusals: { 'room-full': 1 },
      },
    );
    expect(workerSamples(document)).toEqual([
      {
        worker: '0',
        rooms: 3,
        connectedRiders: 12,
        tickLatenessP50Ms: 1.5,
        tickLatenessP99Ms: 40,
        residentBytes: 90_000_000,
      },
      {
        worker: '1',
        rooms: 0,
        connectedRiders: 0,
        tickLatenessP50Ms: null,
        tickLatenessP99Ms: null,
        residentBytes: 50_000_000,
      },
    ]);
  });

  it('keeps each worker’s worst lateness and most memory over the samples', () => {
    const at = (p99: number | null, rss: number) => [
      {
        worker: '0',
        rooms: 1,
        connectedRiders: 1,
        tickLatenessP50Ms: 1,
        tickLatenessP99Ms: p99,
        residentBytes: rss,
      },
    ];
    expect(worstByWorker([at(5, 10), at(null, 30), at(80, 20)])).toEqual([
      {
        worker: '0',
        tickLatenessP50MsWorst: 1,
        tickLatenessP99MsWorst: 80,
        residentBytesMost: 30,
      },
    ]);
  });
});

describe('the run, ridden locally — #792', () => {
  it('rides a group ride with no start asked for, to the time limit', async () => {
    const url = await instanceWithRooms([{ id: 'ride', kind: 'ride', lengthMetres: 1_000 }]);
    const report = await raceLoad({
      url,
      roomId: 'ride',
      kind: 'ride',
      keys: await newRiderKeys(2),
      namePrefix: 'Load',
      maximumMs: RUN_LIMIT_MS,
      backoffMs: BACKOFF_MS,
    });
    expect(report.abortReason).toBeNull();
    expect(report.raceOver).toBe(false);
    expect(report.frames.fewestToOneRider).toBeGreaterThan(0);
    expect(report.disconnects).toEqual([]);
    // A group ride starts itself: the run asked for no start.
    expect(await requestsTo(url, '/v1/rooms/{roomId}/start')).toBe(0);
  });

  it('rides a race and a group ride at once, and reads the room worker’s numbers beside them', async () => {
    const plan = planRooms(parseMix('1x2:race,1x1:ride', 'race'));
    const url = await instanceWithRooms([
      // One metre: the race is over at its first tick, and the ride rides to the limit beside it.
      { id: 'load-race-2-1', kind: 'race', lengthMetres: 1 },
      { id: 'load-ride-1-1', kind: 'ride', lengthMetres: 1_000 },
    ]);
    const report = await loadRun({
      url,
      plan,
      keys: await newRiderKeys(ridersIn(plan)),
      namePrefix: 'Load',
      maximumMs: RUN_LIMIT_MS,
      metricsToken: TOKEN,
      sampleAtMs: [1_000],
      backoffMs: BACKOFF_MS,
    });
    expect(report.rooms).toBe(2);
    expect(report.riders).toBe(3);
    expect(report.byRoom.map((room) => [room.roomId, room.kind])).toEqual([
      ['load-race-2-1', 'race'],
      ['load-ride-1-1', 'ride'],
    ]);
    const [race, ride] = report.byRoom.map((room) => room.report);
    expect(race).toMatchObject({ riders: 2, raceOver: true, abortReason: null, finishers: 2 });
    expect(ride).toMatchObject({ riders: 1, raceOver: false, abortReason: null });
    expect(ride?.frames.total).toBeGreaterThan(0);
    // The totals are the rooms' sums, read back from each room's own report.
    expect(report.totals.frames).toBe((race?.frames.total ?? 0) + (ride?.frames.total ?? 0));
    expect(report.totals.applicationBytes.sent).toBe(
      (race?.applicationBytes.sent ?? 0) + (ride?.applicationBytes.sent ?? 0),
    );
    expect(report.totals.applicationBytes.received).toBeGreaterThan(0);
    expect(report.totals.abortedRooms).toBe(0);
    // /metrics was read before, during and after, and the room worker was seen with both rooms.
    expect(report.server?.samples.length).toBeGreaterThanOrEqual(2);
    expect(report.server?.samples.some((s) => s.workers.some((w) => w.rooms === 2))).toBe(true);
    expect(report.server?.worstByWorker.map((w) => w.worker)).toEqual(['0']);
    expect(report.server?.worstByWorker[0]?.residentBytesMost).toBeGreaterThan(0);
    // The race was started, once; the group ride was not, so each room ran as its kind.
    expect(await requestsTo(url, '/v1/rooms/{roomId}/start')).toBe(1);
    // Nothing that names a rider or the token is in the report.
    expect(JSON.stringify(report)).not.toContain(TOKEN);
  });

  it('refuses a keys file that does not match the plan, before any rider signs in', async () => {
    const plan = planRooms(parseMix('1x2', 'race'));
    await expect(
      loadRun({
        url: 'http://127.0.0.1:9',
        plan,
        keys: await newRiderKeys(1),
        namePrefix: 'Load',
        maximumMs: 1,
      }),
    ).rejects.toThrow('the plan has 2 riders and the keys file 1 keys');
  });

  it('refuses a /metrics token the instance does not take, before any rider signs in', async () => {
    const plan = planRooms(parseMix('1x1:ride', 'race'));
    const url = await instanceWithRooms([
      { id: 'load-ride-1-1', kind: 'ride', lengthMetres: 1_000 },
    ]);
    await expect(
      loadRun({
        url,
        plan,
        keys: await newRiderKeys(1),
        namePrefix: 'Load',
        maximumMs: RUN_LIMIT_MS,
        metricsToken: `${TOKEN}-wrong`,
      }),
    ).rejects.toThrow(/\/metrics answered/);
    // Refused before the riders: none of them took a ticket.
    expect(await requestsTo(url, '/v1/rooms/{roomId}/ticket')).toBe(0);
  });

  it('reads /metrics from --metrics-url, not the riders’ origin', async () => {
    const plan = planRooms(parseMix('1x1:ride', 'race'));
    const url = await instanceWithRooms([
      { id: 'load-ride-1-1', kind: 'ride', lengthMetres: 1_000 },
    ]);
    let reads = 0;
    side = createServer((_request, response) => {
      reads += 1;
      void fetch(new URL('/metrics', url), { headers: { authorization: `Bearer ${TOKEN}` } })
        .then((answer) => answer.text())
        .then((text) => response.end(text));
    });
    await new Promise<void>((resolve) => side?.listen(0, '127.0.0.1', resolve));
    const address = side.address();
    const metricsUrl = `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`;
    const report = await loadRun({
      url,
      plan,
      keys: await newRiderKeys(1),
      namePrefix: 'Load',
      maximumMs: RUN_LIMIT_MS,
      metricsToken: TOKEN,
      metricsUrl,
      backoffMs: BACKOFF_MS,
    });
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(report.server?.samples.length).toBeGreaterThanOrEqual(2);
  });

  it('names the 404 a public address gives /metrics, before any rider signs in', async () => {
    const plan = planRooms(parseMix('1x1:ride', 'race'));
    side = createServer((_request, response) => {
      response.statusCode = 404;
      response.end();
    });
    await new Promise<void>((resolve) => side?.listen(0, '127.0.0.1', resolve));
    const address = side.address();
    await expect(
      loadRun({
        url: `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`,
        plan,
        keys: await newRiderKeys(1),
        namePrefix: 'Load',
        maximumMs: RUN_LIMIT_MS,
        metricsToken: TOKEN,
      }),
    ).rejects.toThrow(/404.*--metrics-url/);
  });

  it('samples at 60 minutes in a 60 minute run', () => {
    expect(sampleTimesMs(60 * 60_000)).toEqual([300_000, 1_200_000, 3_600_000]);
    expect(sampleTimesMs(10 * 60_000)).toEqual([300_000]);
  });

  it('refuses an --out that exists before riding, and leaves the file as it was', async () => {
    directory = await mkdtemp(join(tmpdir(), 'oyl-instance-load-'));
    const out = join(directory, 'report.json');
    const keys = join(directory, 'keys.json');
    await writeFile(out, 'earlier');
    await writeFile(keys, JSON.stringify(await newRiderKeys(1)));
    const tool = fileURLToPath(new URL('./load.ts', import.meta.url));
    const done = spawnSync(
      process.execPath,
      [
        tool,
        '--rooms',
        '1',
        '--riders',
        '1',
        '--kind',
        'ride',
        '--minutes',
        '1',
        '--url',
        'http://127.0.0.1:9',
        '--keys',
        keys,
        '--out',
        out,
      ],
      { encoding: 'utf8', timeout: 10_000 },
    );
    expect(done.status).not.toBe(0);
    expect(done.stderr).toMatch(/EEXIST/);
    expect(await readFile(out, 'utf8')).toBe('earlier');
  });
});
