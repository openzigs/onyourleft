// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every reader of the map host, over the app's own `fetch`, when the host
 * turns it away — #5060, ADR 0124 D-4.
 *
 * `map-host.test.ts` holds the gate's rule. This holds that each reader asks
 * through it: what is counted is `fetch`, which is what the host would count.
 */

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  type GeographicPosition,
} from '@onyourleft/domain';
import { flatHeightTile, residentialBlockTile } from '@onyourleft/map-features/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRoadHeights } from '../game/open-world/heights';
import { blockOf, createAreaReader, tilesOfBlock } from '../game/world-data/area';
import { planCorridor, readCorridorTiles, type CorridorPlan } from '../game/world-data/corridor';
import { terrainArchive } from '../terrain/terrain-source';
import {
  buildTerrainArchive,
  FIXTURE_HEIGHT_TILE,
  fixtureDecode,
  placeInTile,
} from '../terrain/terrain-testing';
import { buildArchive } from '../world-data/archive-testing';
import { corridorArchive } from '../world-data/corridor-source';
import { archiveProtocol } from './archive-reader';
import {
  createMapHosts,
  FAILURES_BEFORE_PAUSE,
  FIRST_PAUSE_MS,
  LONGEST_PAUSE_MS,
  NO_ANSWER_MS,
  SLOWEST_CONNECTION,
  type MapHosts,
} from './map-host';
import { REFUSALS } from './map-host-testing';

const BASEMAP = 'https://tiles.example.org/basemap.pmtiles';
const TERRAIN = 'https://tiles.example.org/terrain.pmtiles';

/** The blocks east the two-hour ride crosses, and one more: about 0.72° of longitude. */
const BLOCKS_EAST = 40;

/** Four in flight at once, and at most three to learn a silent host is not there. */
const FEW = 4;

let now = 0;
let hosts: MapHosts;
let asked: string[] = [];
/** What the host does with the next request; `undefined`, it answers from the archives. */
let refusal: (() => Promise<Response>) | undefined;
let files: Readonly<Record<string, Uint8Array>> = {};

beforeEach(() => {
  now = 0;
  asked = [];
  refusal = undefined;
  hosts = createMapHosts({
    now: () => now,
    random: () => 0,
    online: () => true,
    wait: () => Promise.resolve(),
  });
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    asked.push(url);
    if (refusal !== undefined) return refusal();
    const range = new Headers(init.headers).get('range') ?? '';
    const [from, to] = range.replace('bytes=', '').split('-').map(Number) as [number, number];
    const body = (files[url] as Uint8Array).slice(from, to + 1);
    return Promise.resolve(
      new Response(body as BodyInit, { status: 206, headers: { etag: '"a1"' } }),
    );
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const at = (latitude: number, longitude: number): GeographicPosition =>
  geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude));

/** A line of about 30 km: some fifty tiles of corridor. */
const LINE = Array.from({ length: 300 }, (_, index) => at(40.01 + index * 0.0009, -105.27));

const plan = (): CorridorPlan => planCorridor(LINE, []) as CorridorPlan;

const readLine = () =>
  readCorridorTiles({
    plan: plan(),
    archive: corridorArchive({ archiveUrl: BASEMAP, attribution: '' }, hosts),
    signal: new AbortController().signal,
    progress: () => undefined,
    yieldToIdle: () => Promise.resolve(),
  });

const lineArchive = (): Promise<Uint8Array> =>
  buildArchive({
    tiles: plan().requestable.map(({ x, y }) => ({ x, y, bytes: residentialBlockTile() })),
  });

describe.each(REFUSALS)('$name', ({ answer, atOnce }) => {
  it('a route’s corridor: the host is asked a few times and not once for every tile', async () => {
    refusal = answer;
    const outcome = await readLine();
    expect(plan().requestable.length).toBeGreaterThan(30);
    expect(asked).toHaveLength(atOnce ? 1 : FAILURES_BEFORE_PAUSE);
    // A status is the host saying no; silence is, from here, a device with no network.
    expect(outcome.kind).toBe(answerHasStatus(atOnce, answer) ? 'turned-away' : 'offline');
  });

  it('a route’s corridor, refused part way: what arrived is kept for the ride, and says it was cut short', async () => {
    files = { [BASEMAP]: await lineArchive() };
    const before = 20;
    let left = before;
    const refuseLater = (): void => {
      const real = globalThis.fetch;
      vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
        left -= 1;
        if (left < 0) refusal = answer;
        return (real as unknown as (u: string, i: RequestInit) => Promise<Response>)(url, init);
      });
    };
    refuseLater();
    const outcome = await readLine();
    if (outcome.kind !== 'read') throw new Error(outcome.kind);
    expect(outcome.cutShort).toBe(true);
    expect(outcome.features.buildings.length).toBeGreaterThan(0);
    expect(asked.length).toBeLessThanOrEqual(before + FEW);
  });

  it('an open-world ride of two hours: its streets and heights ask a few times in all', async () => {
    const start = placeInTile(FIXTURE_HEIGHT_TILE, 256, 256);
    const block = blockOf(start);
    if (block === undefined) throw new Error('no block');
    files = {
      [BASEMAP]: await buildArchive({
        // Every block the ride reaches, so that each crossing has tiles to ask for.
        tiles: Array.from({ length: BLOCKS_EAST }, (_, x) =>
          [-1, 0, 1].map((dy) => ({ x: block.x - 1 + x, y: block.y + dy })),
        )
          .flat()
          .flatMap(tilesOfBlock)
          .map(({ x, y }) => ({ x, y, bytes: residentialBlockTile() })),
      }),
      [TERRAIN]: await buildTerrainArchive([
        { tile: FIXTURE_HEIGHT_TILE, bytes: flatHeightTile() },
      ]),
    };
    const soon = (run: () => void): (() => void) => {
      const timer = setTimeout(run, 0);
      return () => {
        clearTimeout(timer);
      };
    };
    const area = createAreaReader({
      archive: corridorArchive({ archiveUrl: BASEMAP, attribution: '' }, hosts),
      frame: start,
      mapTilesOn: () => true,
      random: () => 0,
      schedule: soon,
      yieldToIdle: () => Promise.resolve(),
    });
    const heights = createRoadHeights({
      archive: terrainArchive({ archiveUrl: TERRAIN }, hosts),
      mapTilesOn: () => true,
      decode: fixtureDecode,
      random: () => 0,
      schedule: soon,
    });
    expect(await area.start(start)).toStrictEqual({ kind: 'ready' });
    await heights.start(start);
    expect(heights.heightAt(start)).toBeDefined();

    // The ceiling is reached; the rider rides on, telling both of them each second.
    refusal = answer;
    asked = [];
    const minutes = 120;
    for (let second = 0; second < minutes * 60; second += 20) {
      now += 20_000;
      const here = at(start.latitude, start.longitude + second * 0.0001);
      area.moveTo(here);
      heights.moveTo(here);
      await new Promise((done) => setTimeout(done, 0));
    }
    await area.settled();
    // Once to three times, then once after each pause: 1, 2, 4, … minutes, up to the longest.
    const longest = LONGEST_PAUSE_MS[atOnce ? 'refused' : 'failing'] / 60_000;
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.length).toBeLessThanOrEqual(FEW + 5 + Math.ceil(minutes / longest));

    // The day turns: the next block the rider enters is read.
    refusal = undefined;
    now += LONGEST_PAUSE_MS.refused;
    asked = [];
    area.moveTo(at(start.latitude, start.longitude));
    heights.moveTo(at(start.latitude, start.longitude));
    await new Promise((done) => setTimeout(done, 5));
    await area.settled();
    expect(area.holds(start)).toBe(true);
    expect(new Set(asked)).toStrictEqual(new Set([BASEMAP, TERRAIN]));
    area.stop();
    heights.stop();
  });

  it('the ride map: a view of tiles asks a few times, and it draws again without a restart', async () => {
    const tiles = plan().requestable;
    files = { [BASEMAP]: await lineArchive() };
    const tile = archiveProtocol(hosts);
    const load = (url: string, type?: 'json') =>
      tile({ url, ...(type === undefined ? {} : { type }) }, new AbortController());
    const view = () =>
      Promise.allSettled(
        tiles.map(({ x, y }) => load(`pmtiles://${BASEMAP}/15/${String(x)}/${String(y)}`)),
      );
    refusal = answer;
    await expect(load(`pmtiles://${BASEMAP}`, 'json')).rejects.toThrow();
    for (let pan = 0; pan < 10; pan += 1) await view();
    expect(asked.length).toBeLessThanOrEqual(FEW);

    refusal = undefined;
    now += FIRST_PAUSE_MS;
    await expect(load(`pmtiles://${BASEMAP}`, 'json')).resolves.toBeDefined();
    const drawn = await view();
    expect(drawn.every((each) => each.status === 'fulfilled')).toBe(true);
  });
});

describe('a host that takes a request and says nothing', () => {
  /** How long each request was given, and the signal its `fetch` carried. */
  let limits: number[] = [];
  let signals: (AbortSignal | null | undefined)[] = [];

  beforeEach(() => {
    limits = [];
    signals = [];
    hosts = createMapHosts({
      now: () => now,
      random: () => 0,
      online: () => true,
      wait: () => Promise.resolve(),
      after: (ms, late) => {
        limits.push(ms);
        const timer = setTimeout(late, 0);
        return () => {
          clearTimeout(timer);
        };
      },
    });
    // As `fetch` is: it settles only when it is stopped.
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
      signals.push(init.signal);
      return new Promise((__, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('stopped', 'AbortError'));
        });
      });
    });
  });

  it.each<[string, () => Promise<unknown>, number]>([
    [
      'a route’s corridor',
      () =>
        corridorArchive({ archiveUrl: BASEMAP, attribution: '' }, hosts).open(
          new AbortController().signal,
        ),
      NO_ANSWER_MS,
    ],
    [
      'the ground’s heights',
      () => terrainArchive({ archiveUrl: TERRAIN }, hosts).tile(FIXTURE_HEIGHT_TILE),
      NO_ANSWER_MS,
    ],
    [
      // Its reader reports the whole read, here the 16 KB an archive opens with.
      'the ride map',
      () =>
        archiveProtocol(hosts)(
          { url: `pmtiles://${BASEMAP}`, type: 'json' },
          new AbortController(),
        ),
      NO_ANSWER_MS + 16_384 / SLOWEST_CONNECTION,
    ],
  ])('%s: it is stopped each time, and then the host is left alone', async (_, read, limit) => {
    await expect(read()).rejects.toThrow();
    expect(limits).toStrictEqual(Array.from({ length: FAILURES_BEFORE_PAUSE }, () => limit));
    expect(signals.map((signal) => signal?.aborted)).toStrictEqual([true, true, true]);
    expect(hosts.gate(BASEMAP).closed).toBe(true);
    expect(hosts.notice.state()).toBe('due');
  });
});

/** Whether this refusal reaches the app as a status rather than as a network error. */
function answerHasStatus(atOnce: boolean, answer: () => Promise<Response>): boolean {
  return atOnce || answer === REFUSALS.at(-1)?.answer;
}
