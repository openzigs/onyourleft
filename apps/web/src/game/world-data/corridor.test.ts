// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The corridor read's plan and its reading — #1539: the cover, the cap, the
 * privacy-zone filter, the archive's bounds, four in flight, a refused tile
 * standing alone, the timeouts, and the one formatter of a failure, which
 * must never print a place.
 */

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  unixSeconds,
  type GeographicPosition,
} from '@onyourleft/domain';
import {
  BUILDING_FIELD_NAMES,
  corridorTileCover,
  decodeTile,
  NO_BUILDING_FIELDS,
  tileBounds,
  type BuildingFeature,
  type TileId,
} from '@onyourleft/map-features';
import {
  BUILDING_FIELDS_DECODED,
  BUILDING_PART_FIELDS_DECODED,
  buildingFieldsTile,
  FIXTURE_FRAME,
  FIXTURE_TILE,
  HOSTILE_FIXTURES,
  lakeTile,
  placesTile,
  poisTile,
  RESIDENTIAL_FOOTPRINTS,
  residentialBlockTile,
  PITCH_FIXTURE_POLYGONS,
  pitchesTile,
  sidewalkTile,
  STREET_FIXTURE_ROADS,
  streetsTile,
  waterLinesTile,
  woodWithHoleTile,
} from '@onyourleft/map-features/testing';
import { privacyZoneId, type PrivacyZoneRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';
import { describe, expect, it } from 'vitest';

import {
  CORRIDOR_CONCURRENCY,
  CORRIDOR_HALF_WIDTH_METRES,
  CORRIDOR_MAX_TILES,
  corridorError,
  corridorStateText,
  corridorFeaturesOfPacked,
  coveredLookup,
  describeCorridorFailure,
  joinCorridorFeatures,
  packCorridorFeatures,
  packedCorridorFeatures,
  planCorridor,
  readCorridorTiles,
  tileTouchesZone,
  unpackCorridorFeatures,
  worldCorridorOf,
  type CorridorArchive,
  type CorridorFailure,
  type CorridorFeatures,
  type CorridorPlan,
  type CorridorState,
} from './corridor';

const METRES_PER_DEGREE_LATITUDE = 111_320;

/** A straight line north from the fixture frame, a point every 10 m. */
function lineNorth(length: number): GeographicPosition[] {
  const points: GeographicPosition[] = [];
  for (let along = 0; along <= length; along += 10) {
    points.push(
      geographicPosition(
        degreesLatitude(FIXTURE_FRAME.latitude + along / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(FIXTURE_FRAME.longitude),
      ),
    );
  }
  return points;
}

function zoneAt(position: GeographicPosition, radius: number): PrivacyZoneRecord {
  return {
    id: privacyZoneId('zone-1'),
    athleteId: ATHLETE_A,
    centre: position,
    radius: metres(radius),
    label: 'home',
    createdAt: unixSeconds(1_700_000_000),
  };
}

const tileKey = (tile: { x: number; y: number }): string => `${String(tile.x)}/${String(tile.y)}`;

/** An archive in memory: each tile's bytes by key, and what was asked of it. */
function memoryArchive(
  bytesFor: (tile: TileId) => Uint8Array | undefined | 'throw' | 'hang',
  options: { bounds?: { west: number; south: number; east: number; north: number } } = {},
) {
  const asked: TileId[] = [];
  let inFlight = 0;
  let mostInFlight = 0;
  let opened = 0;
  const archive: CorridorArchive = {
    open: () => {
      opened += 1;
      return Promise.resolve({
        kind: 'open',
        identity: '"memory"',
        bounds: options.bounds ?? { west: -180, south: -85, east: 180, north: 85 },
      });
    },
    tile: async (tile, signal) => {
      asked.push(tile);
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      try {
        await new Promise((resolve) => setTimeout(resolve, 1));
        const answer = bytesFor(tile);
        if (answer === 'throw') throw new Error('no');
        if (answer === 'hang') {
          await new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              reject(new DOMException('aborted', 'AbortError'));
            });
          });
        }
        return answer === 'hang' ? undefined : answer;
      } finally {
        inFlight -= 1;
      }
    },
  };
  return {
    archive,
    asked,
    mostInFlight: () => mostInFlight,
    opened: () => opened,
  };
}

const read = (
  plan: CorridorPlan,
  archive: CorridorArchive,
  extra: Partial<Parameters<typeof readCorridorTiles>[0]> = {},
) =>
  readCorridorTiles({
    plan,
    archive,
    signal: new AbortController().signal,
    progress: () => undefined,
    yieldToIdle: () => Promise.resolve(),
    ...extra,
  });

describe('planCorridor', () => {
  it('is corridorTileCover at ±250 m, in route order, every tile requestable with no zone', () => {
    const route = lineNorth(3_000);
    const plan = planCorridor(route, []);
    expect(plan?.requestable).toStrictEqual(
      corridorTileCover(route, CORRIDOR_HALF_WIDTH_METRES, CORRIDOR_MAX_TILES),
    );
    expect(plan?.tiles.every((tile) => tile.state === 'covered')).toBe(true);
  });

  it(`stops at ${String(CORRIDOR_MAX_TILES)} tiles and says the rest is over the cap`, () => {
    const plan = planCorridor(lineNorth(600_000), []) as CorridorPlan;
    expect(plan.requestable).toHaveLength(CORRIDOR_MAX_TILES);
    expect(plan.tiles.filter((tile) => tile.state === 'over-cap')).toHaveLength(1);
  });

  it('marks every tile within a zone’s widened radius privacy-zone, and requests none of them', () => {
    const route = lineNorth(3_000);
    const zone = zoneAt(route[0] as GeographicPosition, 400);
    const plan = planCorridor(route, [zone]) as CorridorPlan;
    const zoned = plan.tiles.filter((tile) => tile.state === 'privacy-zone');
    expect(zoned.length).toBeGreaterThan(0);
    const requested = new Set(plan.requestable.map(tileKey));
    for (const tile of zoned) expect(requested.has(tileKey(tile))).toBe(false);
    for (const tile of plan.requestable) expect(tileTouchesZone(tile, [zone])).toBe(false);
  });

  it('skips a tile exactly as far out as the radius widened by the trim jitter and 1%, no further', () => {
    // Independent of zoneReachMetres: radius 1000 m, jitter 12.5% -> 1125 m, +1% -> about 1136 m.
    const tile = corridorTileCover(lineNorth(3_000), CORRIDOR_HALF_WIDTH_METRES, 1)[0] as TileId;
    const bounds = tileBounds(tile);
    const longitude = (bounds.west + bounds.east) / 2;
    const zoneNorthOfTile = (gap: number): PrivacyZoneRecord =>
      zoneAt(
        geographicPosition(
          degreesLatitude(bounds.north + gap / METRES_PER_DEGREE_LATITUDE),
          degreesLongitude(longitude),
        ),
        1_000,
      );
    // Inside the widened reach (1125 m is the jitter's worst case): not requested.
    expect(tileTouchesZone(tile, [zoneNorthOfTile(1_100)])).toBe(true);
    expect(tileTouchesZone(tile, [zoneNorthOfTile(1_130)])).toBe(true);
    // Beyond the 1% slack: requestable.
    expect(tileTouchesZone(tile, [zoneNorthOfTile(1_145)])).toBe(false);
    expect(tileTouchesZone(tile, [zoneNorthOfTile(1_300)])).toBe(false);
  });

  it('has nothing to request for a route entirely inside a zone', () => {
    const route = lineNorth(500);
    const plan = planCorridor(route, [zoneAt(route[25] as GeographicPosition, 5_000)]);
    expect(plan?.requestable).toStrictEqual([]);
  });

  it('plans nothing for a route with no positions', () => {
    expect(planCorridor([], [])).toBeUndefined();
  });
});

describe('readCorridorTiles', () => {
  const route = lineNorth(4_000);

  it('reads every planned tile, at most four at a time, and keeps the features', async () => {
    const plan = planCorridor(route, []) as CorridorPlan;
    const memory = memoryArchive(() => residentialBlockTile());
    const outcome = await read(plan, memory.archive);
    expect(outcome.kind).toBe('read');
    if (outcome.kind !== 'read') return;
    expect(memory.asked.map(tileKey)).toStrictEqual(plan.requestable.map(tileKey));
    expect(memory.mostInFlight()).toBe(Math.min(CORRIDOR_CONCURRENCY, plan.requestable.length));
    expect(outcome.features.buildings).toHaveLength(
      RESIDENTIAL_FOOTPRINTS.length * plan.requestable.length,
    );
    expect(outcome.tiles.every((tile) => tile.state === 'covered')).toBe(true);
    expect(outcome.identity).toBe('"memory"');
  });

  it('never asks for a tile outside the archive’s bounds, and marks it outside-archive', async () => {
    const plan = planCorridor(route, []) as CorridorPlan;
    // Bounds that end at the first tile's northern edge: tiles north of it are outside.
    const north = tileBounds(plan.requestable[0] as TileId).north;
    const memory = memoryArchive(() => residentialBlockTile(), {
      bounds: { west: -180, south: -85, east: 180, north },
    });
    const outcome = await read(plan, memory.archive);
    expect(outcome.kind).toBe('read');
    if (outcome.kind !== 'read') return;
    const outside = outcome.tiles.filter((tile) => tile.state === 'outside-archive');
    expect(outside.length).toBeGreaterThan(0);
    const asked = new Set(memory.asked.map(tileKey));
    for (const tile of outside) expect(asked.has(tileKey(tile))).toBe(false);
  });

  it('refuses one hostile tile and keeps the rest, with the refusal said in words', async () => {
    const plan = planCorridor(route, []) as CorridorPlan;
    const hostile = plan.requestable[1] as TileId;
    const lines: string[] = [];
    const memory = memoryArchive((tile) =>
      tileKey(tile) === tileKey(hostile) ? HOSTILE_FIXTURES[0]?.bytes() : lakeTile(),
    );
    const outcome = await read(plan, memory.archive, { log: (line) => lines.push(line) });
    if (outcome.kind !== 'read') throw new Error(outcome.kind);
    const states = outcome.tiles.map((tile) => tile.state);
    expect(states.filter((state) => state === 'refused')).toHaveLength(1);
    expect(outcome.tiles.find((tile) => tileKey(tile) === tileKey(hostile))?.state).toBe('refused');
    expect(outcome.features.landUse.length).toBe(plan.requestable.length - 1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('not a well-formed vector tile');
  });

  it('marks a tile whose request fails refused, and one that never arrives refused after its timeout', async () => {
    const plan = planCorridor(route, []) as CorridorPlan;
    const [failing, hanging] = plan.requestable as [TileId, TileId];
    const lines: string[] = [];
    const memory = memoryArchive((tile) =>
      tileKey(tile) === tileKey(failing)
        ? 'throw'
        : tileKey(tile) === tileKey(hanging)
          ? 'hang'
          : sidewalkTile(),
    );
    const outcome = await read(plan, memory.archive, {
      tileTimeoutMs: 20,
      log: (line) => lines.push(line),
    });
    if (outcome.kind !== 'read') throw new Error(outcome.kind);
    expect(outcome.tiles.find((tile) => tileKey(tile) === tileKey(failing))?.state).toBe('refused');
    expect(outcome.tiles.find((tile) => tileKey(tile) === tileKey(hanging))?.state).toBe('refused');
    expect(lines).toContain(describeCorridorFailure({ kind: 'timeout' }));
    expect(outcome.features.paths.length).toBeGreaterThan(0);
  });

  it('is cut short by a tile that never arrived in time, and not by one refused for its content', async () => {
    const plan = planCorridor(route, []) as CorridorPlan;
    const one = tileKey(plan.requestable[0] as TileId);
    const cutShortBy = async (bytes: 'hang' | Uint8Array): Promise<boolean> => {
      const memory = memoryArchive((tile) => (tileKey(tile) === one ? bytes : sidewalkTile()));
      const outcome = await read(plan, memory.archive, { tileTimeoutMs: 20 });
      if (outcome.kind !== 'read') throw new Error(outcome.kind);
      expect(outcome.tiles.find((tile) => tileKey(tile) === one)?.state).toBe('refused');
      return outcome.cutShort;
    };
    expect(await cutShortBy('hang')).toBe(true);
    expect(await cutShortBy(Uint8Array.of(0xff))).toBe(false);
  });

  it.each<[string, CorridorFailure, boolean]>([
    ['an archive replaced during the read', { kind: 'changed' }, true],
    ['an answer that is not the range asked for', { kind: 'not-a-range' }, true],
    ['a refusal', { kind: 'http', status: 429 }, true],
    ['a tile too large to read', { kind: 'too-large', limit: 1 }, false],
    ['a compression it does not read', { kind: 'compression' }, false],
  ])(
    '%s decides whether the read is cut short, whatever fails after it',
    async (_, failure, cutShort) => {
      const plan = planCorridor(route, []) as CorridorPlan;
      const [first, second] = plan.requestable.map(tileKey);
      const memory = memoryArchive((tile) =>
        tileKey(tile) === second ? Uint8Array.of(0xff) : sidewalkTile(),
      );
      const real = memory.archive.tile.bind(memory.archive);
      // The last tile fails for its content too, after everything else has settled.
      const last = tileKey(plan.requestable.at(-1) as TileId);
      const outcome = await read(plan, {
        ...memory.archive,
        tile: (tile, signal) => {
          if (tileKey(tile) === first) return Promise.reject(corridorError(failure));
          if (tileKey(tile) === last) {
            return Promise.reject(corridorError({ kind: 'too-large', limit: 1 }));
          }
          return real(tile, signal);
        },
      });
      if (outcome.kind !== 'read') throw new Error(outcome.kind);
      expect(outcome.cutShort).toBe(cutShort);
    },
  );

  it('is offline when not one tile arrives, and when the archive cannot be opened', async () => {
    const plan = planCorridor(route, []) as CorridorPlan;
    expect((await read(plan, memoryArchive(() => 'throw').archive)).kind).toBe('offline');
    const closed: CorridorArchive = {
      open: () => Promise.reject(new TypeError('Failed to fetch')),
      tile: () => Promise.reject(new Error('unreachable')),
    };
    expect((await read(plan, closed)).kind).toBe('offline');
  });

  it('opens nothing for a plan with nothing to request', async () => {
    const memory = memoryArchive(() => residentialBlockTile());
    const empty = planCorridor(lineNorth(500), [
      zoneAt(lineNorth(500)[25] as GeographicPosition, 5_000),
    ]) as CorridorPlan;
    expect((await read(empty, memory.archive)).kind).toBe('offline');
    expect(memory.opened()).toBe(0);
    expect(memory.asked).toHaveLength(0);
  });

  it('stops before the next request once a ride is recording, and keeps nothing', async () => {
    const plan = planCorridor(route, []) as CorridorPlan;
    const memory = memoryArchive(() => residentialBlockTile());
    let recording = false;
    const outcome = await read(plan, memory.archive, {
      progress: (done) => {
        if (done >= 2) recording = true;
      },
      mustStop: () => recording,
    });
    expect(outcome.kind).toBe('aborted');
    expect(memory.asked.length).toBeLessThan(plan.requestable.length);
  });

  it('is aborted, and asks for nothing more, when the whole read runs out of time', async () => {
    const plan = planCorridor(route, []) as CorridorPlan;
    const memory = memoryArchive(() => 'hang');
    const outcome = await read(plan, memory.archive, { readTimeoutMs: 20, tileTimeoutMs: 10_000 });
    expect(outcome.kind).toBe('aborted');
    expect(memory.asked).toHaveLength(CORRIDOR_CONCURRENCY);
  });

  it('reports progress as tiles are done, ending at all of them', async () => {
    const plan = planCorridor(route, []) as CorridorPlan;
    const seen: [number, number][] = [];
    await read(plan, memoryArchive(() => woodWithHoleTile()).archive, {
      progress: (done, of) => seen.push([done, of]),
    });
    expect(seen[0]).toStrictEqual([0, plan.requestable.length]);
    expect(seen.at(-1)).toStrictEqual([plan.requestable.length, plan.requestable.length]);
  });
});

describe('describeCorridorFailure names no place (ADR 0004 D)', () => {
  const failures: CorridorFailure[] = [
    ...HOSTILE_FIXTURES.map((fixture) => ({ kind: 'refusal' as const, refusal: fixture.refusal })),
    { kind: 'http', status: 503 },
    { kind: 'not-a-range' },
    { kind: 'changed' },
    { kind: 'too-large', limit: 4_194_304 },
    { kind: 'compression' },
    { kind: 'timeout' },
    { kind: 'aborted' },
    { kind: 'network' },
    { kind: 'paused' },
    { kind: 'store', name: 'StoreReferentialError' },
  ];
  const places = [
    String(FIXTURE_TILE.x),
    String(FIXTURE_TILE.y),
    FIXTURE_FRAME.latitude.toFixed(2),
    FIXTURE_FRAME.longitude.toFixed(2),
    String(Math.trunc(FIXTURE_FRAME.latitude)),
    String(Math.trunc(FIXTURE_FRAME.longitude)),
  ];

  it.each(failures)('says $kind without a coordinate or a tile id', (failure) => {
    const words = describeCorridorFailure(failure);
    expect(words.startsWith('Towns from map data: ')).toBe(true);
    for (const place of places) expect(words).not.toContain(place);
  });
});

describe('the chooser’s line', () => {
  it('says each state in words that name no place', () => {
    const states: [CorridorState, string][] = [
      [{ kind: 'reading', done: 12, of: 40 }, 'Towns from map data: reading (12 of 40)'],
      [
        { kind: 'unavailable', why: 'offline' },
        'Towns from map data: the map could not be loaded, so this ride is without them',
      ],
      [
        { kind: 'unavailable', why: 'outside-coverage' },
        'Towns from map data: not available for this route',
      ],
      [
        { kind: 'unavailable', why: 'partial' },
        'Towns from map data: some of the map could not be loaded',
      ],
      [
        { kind: 'off', why: 'map-tiles-off' },
        'Towns from map data: off, because map tiles are off in Settings',
      ],
      // #3523: the realistic world is the default, so "off" here is the
      // rider's own choice in Settings, and the line says where it was made.
      [
        { kind: 'off', why: 'stylised-world' },
        'Towns from map data: off, because the standard world is chosen in Settings',
      ],
    ];
    for (const [state, text] of states) expect(corridorStateText(state)).toBe(text);
  });
});

describe('packing', () => {
  it('reads back what it packed, to the centimetre', async () => {
    const plan = planCorridor(lineNorth(1_000), []) as CorridorPlan;
    const outcome = await read(
      plan,
      memoryArchive((tile) => (tile.x % 2 === 0 ? residentialBlockTile() : sidewalkTile())).archive,
    );
    if (outcome.kind !== 'read') throw new Error(outcome.kind);
    const back = await unpackCorridorFeatures(await packCorridorFeatures(outcome.features));
    expect(back.buildings.map((b) => [b.kind, b.heightMetres, b.minHeightMetres])).toStrictEqual(
      outcome.features.buildings.map((b) => [b.kind, b.heightMetres, b.minHeightMetres]),
    );
    const flat = (features: typeof back) =>
      [...features.buildings, ...features.landUse].flatMap((f) => f.rings.flatMap((r) => [...r]));
    const before = flat(outcome.features);
    const after = flat(back);
    expect(after).toHaveLength(before.length);
    after.forEach((value, index) => {
      expect(Math.abs(value - (before[index] as number))).toBeLessThanOrEqual(0.005 + 1e-3);
    });
    expect(back.paths.map((p) => p.kindDetail)).toStrictEqual(
      outcome.features.paths.map((p) => p.kindDetail),
    );
    // #1565: the streets, read back through the same unpack a kept corridor takes.
    expect(outcome.features.streets.length).toBeGreaterThan(0);
    expect(back.streets.map((f) => [f.kind, f.kindDetail, f.line.length])).toStrictEqual(
      outcome.features.streets.map((f) => [f.kind, f.kindDetail, f.line.length]),
    );
    back.streets.forEach((street, index) => {
      const before = outcome.features.streets[index]?.line as Float32Array;
      street.line.forEach((value, at) => {
        expect(Math.abs(value - (before[at] as number))).toBeLessThanOrEqual(0.005 + 1e-3);
      });
    });
  });

  it("keeps each street's grade, so a bridge or a tunnel is still one when the corridor is kept (#1565)", async () => {
    const line = Float32Array.from([0, 0, 0, 100]);
    const streets = (['ground', 'bridge', 'tunnel'] as const).map((grade) => ({
      kind: 'major_road',
      kindDetail: 'primary',
      grade,
      line,
    }));
    const back = await unpackCorridorFeatures(
      await packCorridorFeatures({ landUse: [], buildings: [], paths: [], streets, places: [] }),
    );
    expect(back.streets.map((street) => street.grade)).toStrictEqual([
      'ground',
      'bridge',
      'tunnel',
    ]);
  });

  it('packs to the same bytes on any machine: no time, and the OS byte "unknown" (#1651)', async () => {
    const features = {
      landUse: [],
      buildings: [],
      paths: [],
      streets: [
        {
          kind: 'minor_road',
          kindDetail: 'residential',
          grade: 'ground' as const,
          line: Float32Array.from([0, 0, 0, 100]),
        },
      ],
      places: [],
    };
    const first = new Uint8Array(await (await packCorridorFeatures(features)).arrayBuffer());
    const second = new Uint8Array(await (await packCorridorFeatures(features)).arrayBuffer());
    expect(second).toStrictEqual(first);
    // RFC 1952 §2.3.1: MTIME is bytes 4-7 and OS byte 9, which zlib sets from
    // the platform it was built on (19 on macOS, 3 on Linux).
    expect([...first.slice(4, 8)]).toStrictEqual([0, 0, 0, 0]);
    expect(first[9]).toBe(0xff);
  });

  it("keeps the plan's order of features, whatever order the tiles arrive in (#1651)", async () => {
    const plan = planCorridor(lineNorth(3_000), []) as CorridorPlan;
    const fixtures = [residentialBlockTile, sidewalkTile, lakeTile, woodWithHoleTile];
    const index = (tile: TileId): number =>
      plan.requestable.findIndex((t) => t.x === tile.x && t.y === tile.y);
    // Every tile a different fixture, so a tile out of place moves features.
    const bytesFor = (tile: TileId) =>
      (fixtures[index(tile) % fixtures.length] as () => Uint8Array)();
    const delayed = (delay: (at: number) => number): CorridorArchive => ({
      open: () =>
        Promise.resolve({
          kind: 'open',
          identity: '"memory"',
          bounds: { west: -180, south: -85, east: 180, north: 85 },
        }),
      tile: async (tile) => {
        await new Promise((resolve) => setTimeout(resolve, delay(index(tile))));
        return bytesFor(tile);
      },
    });
    const n = plan.requestable.length;
    expect(n).toBeGreaterThan(CORRIDOR_CONCURRENCY);
    const inOrder = await read(
      plan,
      delayed(() => 0),
    );
    // The first tiles the slowest: within each batch of four, the last asked arrives first.
    const reversed = await read(
      plan,
      delayed((at) => 3 * (n - at)),
    );
    if (inOrder.kind !== 'read' || reversed.kind !== 'read') throw new Error('not read');
    const bytes = async (features: typeof inOrder.features) =>
      new Uint8Array(await (await packCorridorFeatures(features)).arrayBuffer());
    expect(await bytes(reversed.features)).toStrictEqual(await bytes(inOrder.features));
  });

  it('keeps each place’s kind, detail and rank, and its point to the centimetre (#1632)', async () => {
    const plan = planCorridor(lineNorth(1_000), []) as CorridorPlan;
    const outcome = await read(plan, memoryArchive(() => placesTile()).archive);
    if (outcome.kind !== 'read') throw new Error(outcome.kind);
    expect(outcome.features.places.length).toBeGreaterThan(0);
    const back = await unpackCorridorFeatures(await packCorridorFeatures(outcome.features));
    expect(back.places.map((p) => [p.kind, p.kindDetail, p.populationRank])).toStrictEqual(
      outcome.features.places.map((p) => [p.kind, p.kindDetail, p.populationRank]),
    );
    back.places.forEach((place, index) => {
      const before = outcome.features.places[index];
      expect(Math.abs(place.x - (before?.x ?? Number.NaN))).toBeLessThanOrEqual(0.005 + 1e-3);
      expect(Math.abs(place.z - (before?.z ?? Number.NaN))).toBeLessThanOrEqual(0.005 + 1e-3);
    });
  });

  it('keeps each tile’s railway lines through the read (#2660)', async () => {
    const plan = planCorridor(lineNorth(1_000), []) as CorridorPlan;
    const outcome = await read(plan, memoryArchive(() => streetsTile()).archive);
    if (outcome.kind !== 'read') throw new Error(outcome.kind);
    const tiles =
      outcome.features.streets.length /
      STREET_FIXTURE_ROADS.filter((road) => road.sink === 'streets').length;
    expect(tiles).toBeGreaterThan(0);
    // Two railway lines a tile, the fixture's main line and its light rail on a bridge.
    expect(outcome.features.rails?.length).toBe(tiles * 2);
  });

  it('keeps every building field through the pack, and packs none for a footprint with none (#1789)', async () => {
    const plan = planCorridor(lineNorth(1_000), []) as CorridorPlan;
    const outcome = await read(plan, memoryArchive(() => buildingFieldsTile()).archive);
    if (outcome.kind !== 'read') throw new Error(outcome.kind);
    const fieldsOf = (building: BuildingFeature) =>
      Object.fromEntries(BUILDING_FIELD_NAMES.map((name) => [name, building[name]]));
    const tiles = outcome.features.buildings.length / 3;
    expect(tiles).toBeGreaterThan(1);
    const back = await unpackCorridorFeatures(await packCorridorFeatures(outcome.features));
    expect(back.buildings.map(fieldsOf)).toStrictEqual(
      Array.from({ length: tiles }).flatMap(() => [
        BUILDING_FIELDS_DECODED,
        BUILDING_PART_FIELDS_DECODED,
        NO_BUILDING_FIELDS,
      ]),
    );
    // A footprint with no field set packs as it did at version 3: no `b`.
    const packed = packedCorridorFeatures(outcome.features);
    expect(packed.buildings.map((building) => 'b' in building).slice(0, 3)).toStrictEqual([
      true,
      true,
      false,
    ]);
    // 5 since #2659 added the water lines, 6 since #2660 added the railway lines,
    // 7 since #2975 added the POI class, 8 since #2688 a pitch's sport, 9
    // since #3245 a street's name, 10 since #4365 the traffic signals.
    expect(packed.v).toBe(10);
  });

  it('holds a packed building field to its rule again: what the decoder would not keep is null (#1789)', () => {
    const back = corridorFeaturesOfPacked({
      v: packedCorridorFeatures({ landUse: [], buildings: [], paths: [], streets: [], places: [] })
        .v,
      landUse: [],
      buildings: [
        {
          kind: 'building',
          h: null,
          mh: null,
          b: { t: 'zz_not_listed', l: '3', rs: 'gabled', y: 1890, wc: Number.NaN },
          rings: [],
        },
      ],
      paths: [],
      streets: [],
      places: [],
      waterLines: [],
    });
    const building = back.buildings[0] as BuildingFeature;
    expect([
      building.buildingType,
      building.levels,
      building.roofShape,
      building.startYear,
      building.wallColour,
      building.landmark,
    ]).toStrictEqual([null, null, 'gabled', 1890, null, null]);
  });

  it('keeps each footprint’s POI class through the store, and only the decoder’s three (#2975)', async () => {
    const decoded = decodeTile(poisTile(), FIXTURE_TILE, FIXTURE_FRAME);
    if ('reason' in decoded) throw new Error(decoded.reason);
    const classes = decoded.buildings.map((building) => building.poi);
    expect(classes).toContain('fuel');
    const back = await unpackCorridorFeatures(
      await packCorridorFeatures({
        landUse: [],
        buildings: decoded.buildings,
        paths: [],
        streets: [],
        places: [],
      }),
    );
    expect(back.buildings.map((building) => building.poi)).toStrictEqual(classes);
    // A footprint with none packs no `p` and reads back with no key.
    const packed = packedCorridorFeatures({
      landUse: [],
      buildings: decoded.buildings,
      paths: [],
      streets: [],
      places: [],
    });
    expect(packed.buildings.map((building) => building.p)).toStrictEqual(classes);
    expect(back.buildings.filter((building) => 'poi' in building)).toHaveLength(
      classes.filter((poi) => poi !== undefined).length,
    );
    // A blob edited on the device cannot put another string into the plan.
    const edited = corridorFeaturesOfPacked({
      ...packed,
      buildings: [
        { kind: 'building', h: null, mh: null, p: 'zz_not_a_class', rings: [] },
        { kind: 'building', h: null, mh: null, p: 'toString', rings: [] },
        { kind: 'building', h: null, mh: null, p: 'cafe', rings: [] },
      ],
    });
    expect(edited.buildings.map((building) => building.poi)).toStrictEqual([
      undefined,
      undefined,
      'cafe',
    ]);
  });

  it('keeps the water lines through the store, and only the decoder’s kinds (#2659, #2974)', async () => {
    const decoded = decodeTile(waterLinesTile(), FIXTURE_TILE, FIXTURE_FRAME);
    if ('reason' in decoded) throw new Error(decoded.reason);
    expect(decoded.waterLines.length).toBe(5);
    const back = await unpackCorridorFeatures(
      await packCorridorFeatures({
        landUse: [],
        buildings: [],
        paths: [],
        streets: [],
        places: [],
        waterLines: decoded.waterLines,
      }),
    );
    expect(back.waterLines?.map((line) => line.kind)).toStrictEqual([
      'river',
      'stream',
      'canal',
      'ditch',
      'drain',
    ]);
    back.waterLines?.forEach((line, index) => {
      const want = decoded.waterLines[index]?.line as Float32Array;
      expect(line.line.length).toBe(want.length);
      line.line.forEach((value, at) => {
        expect(Math.abs(value - (want[at] as number))).toBeLessThanOrEqual(0.006);
      });
    });
    // A kind the decoder would not keep, edited into a blob, is not read back.
    const edited = corridorFeaturesOfPacked({
      ...packedCorridorFeatures({ landUse: [], buildings: [], paths: [], streets: [], places: [] }),
      waterLines: [
        { kind: 'stream', line: [0, 0, 100, 100] },
        { kind: 'ditch', line: [0, 0, 100, 100] },
        { kind: 'riverbank' as 'stream', line: [0, 0, 100, 100] },
      ],
    });
    expect(edited.waterLines?.map((line) => line.kind)).toStrictEqual(['stream', 'ditch']);
    // A corridor with none packs no `waterLines` at all, as it did at version 4.
    const none = packedCorridorFeatures({
      landUse: [],
      buildings: [],
      paths: [],
      streets: [],
      places: [],
      waterLines: [],
    });
    expect('waterLines' in none).toBe(false);
    expect(corridorFeaturesOfPacked(none).waterLines).toStrictEqual([]);
  });

  it('keeps the railway lines through the store, and only the decoder’s details and grades (#2660)', async () => {
    const decoded = decodeTile(streetsTile(), FIXTURE_TILE, FIXTURE_FRAME);
    if ('reason' in decoded) throw new Error(decoded.reason);
    expect(decoded.rails.map((rail) => [rail.kindDetail, rail.grade])).toStrictEqual([
      ['rail', 'ground'],
      ['light_rail', 'bridge'],
    ]);
    const back = await unpackCorridorFeatures(
      await packCorridorFeatures({
        landUse: [],
        buildings: [],
        paths: [],
        streets: [],
        places: [],
        rails: decoded.rails,
      }),
    );
    expect(back.rails?.map((rail) => [rail.kindDetail, rail.grade])).toStrictEqual([
      ['rail', 'ground'],
      ['light_rail', 'bridge'],
    ]);
    back.rails?.forEach((rail, index) => {
      const want = decoded.rails[index]?.line as Float32Array;
      expect(rail.line.length).toBe(want.length);
      rail.line.forEach((value, at) => {
        expect(Math.abs(value - (want[at] as number))).toBeLessThanOrEqual(0.006);
      });
    });
    // The corridor a ride is handed carries them; one built from features with none carries none.
    expect(worldCorridorOf('r', { ...FIXTURE_FRAME, elevation: 0 }, [], back).rails).toBe(
      back.rails,
    );
    expect(
      worldCorridorOf('r', { ...FIXTURE_FRAME, elevation: 0 }, [], {
        landUse: [],
        buildings: [],
        paths: [],
        streets: [],
        places: [],
      }).rails,
    ).toStrictEqual([]);
    // A detail the decoder would not keep, edited into a blob, is not read back,
    // and a grade it would not write is at grade.
    const edited = corridorFeaturesOfPacked({
      ...packedCorridorFeatures({ landUse: [], buildings: [], paths: [], streets: [], places: [] }),
      rails: [
        { detail: 'rail', g: 'sky' as 'bridge', line: [0, 0, 100, 100] },
        { detail: 'subway' as 'rail', g: 'ground', line: [0, 0, 100, 100] },
      ],
    });
    expect(edited.rails?.map((rail) => [rail.kindDetail, rail.grade])).toStrictEqual([
      ['rail', 'ground'],
    ]);
    // A corridor with none packs no `rails` at all, as it did at version 5.
    const none = packedCorridorFeatures({
      landUse: [],
      buildings: [],
      paths: [],
      streets: [],
      places: [],
      rails: [],
    });
    expect('rails' in none).toBe(false);
    expect(corridorFeaturesOfPacked(none).rails).toStrictEqual([]);
  });

  it('keeps a pitch’s sport through the read and the store, and only the decoder’s (#2688)', async () => {
    const plan = planCorridor(lineNorth(1_000), []) as CorridorPlan;
    const outcome = await read(plan, memoryArchive(() => pitchesTile()).archive);
    if (outcome.kind !== 'read') throw new Error(outcome.kind);
    const kept = PITCH_FIXTURE_POLYGONS.map((p) => p.kept);
    const tiles = outcome.features.landUse.length / PITCH_FIXTURE_POLYGONS.length;
    expect(tiles).toBeGreaterThan(0);
    const back = await unpackCorridorFeatures(await packCorridorFeatures(outcome.features));
    expect(back.landUse.map((f) => f.sport ?? null)).toStrictEqual(
      Array.from({ length: tiles }).flatMap(() => kept),
    );
    // A sport the decoder would not keep, or one on what is not a pitch, edited into a blob, is not read back.
    const edited = corridorFeaturesOfPacked({
      ...packedCorridorFeatures({ landUse: [], buildings: [], paths: [], streets: [], places: [] }),
      landUse: [
        { layer: 'landuse', kind: 'pitch', sp: 'soccer', rings: [] },
        { layer: 'landuse', kind: 'pitch', sp: 'curling' as 'soccer', rings: [] },
        { layer: 'landuse', kind: 'park', sp: 'soccer', rings: [] },
        // Nor on a pitch-kinded polygon of another layer: the decoder keeps it in `landuse` only.
        { layer: 'water', kind: 'pitch', sp: 'soccer', rings: [] },
      ],
    });
    expect(edited.landUse.map((f) => f.sport ?? null)).toStrictEqual(['soccer', null, null, null]);
    // A polygon with none packs no `sp`, as it did at version 6.
    expect('sp' in (packedCorridorFeatures(back).landUse.at(-1) ?? {})).toBe(false);
  });

  it('refuses a blob of the reader before a pitch’s sport (#2688)', async () => {
    const json = new Blob([
      JSON.stringify({ v: 6, landUse: [], buildings: [], paths: [], streets: [], places: [] }),
    ])
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    await expect(
      unpackCorridorFeatures(new Blob([await new Response(json).arrayBuffer()])),
    ).rejects.toThrow(/not a version/);
  });

  it('refuses a blob of the reader before the railway lines (#2660)', async () => {
    const json = new Blob([
      JSON.stringify({ v: 5, landUse: [], buildings: [], paths: [], streets: [], places: [] }),
    ])
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    await expect(
      unpackCorridorFeatures(new Blob([await new Response(json).arrayBuffer()])),
    ).rejects.toThrow(/not a version/);
  });

  it('refuses a blob of the reader before the water lines (#2659)', async () => {
    const json = new Blob([
      JSON.stringify({ v: 4, landUse: [], buildings: [], paths: [], streets: [], places: [] }),
    ])
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    await expect(
      unpackCorridorFeatures(new Blob([await new Response(json).arrayBuffer()])),
    ).rejects.toThrow(/not a version/);
  });

  it('refuses a blob of the reader before the building fields (#1789)', async () => {
    const json = new Blob([
      JSON.stringify({ v: 3, landUse: [], buildings: [], paths: [], streets: [], places: [] }),
    ])
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    await expect(
      unpackCorridorFeatures(new Blob([await new Response(json).arrayBuffer()])),
    ).rejects.toThrow(/not a version/);
  });

  it('refuses a blob of the reader before places (#1632)', async () => {
    const json = new Blob([
      JSON.stringify({ v: 2, landUse: [], buildings: [], paths: [], streets: [] }),
    ])
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    await expect(
      unpackCorridorFeatures(new Blob([await new Response(json).arrayBuffer()])),
    ).rejects.toThrow(/not a version/);
  });

  it('refuses a blob it did not write', async () => {
    // #1565: a version-1 blob, as a reader before the streets kept it, is not read.
    const json = new Blob([JSON.stringify({ v: 1 })])
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    await expect(
      unpackCorridorFeatures(new Blob([await new Response(json).arrayBuffer()])),
    ).rejects.toThrow(/not a version/);
  });
});

describe('joinCorridorFeatures', () => {
  /**
   * Every kind {@link CorridorFeatures} holds, optional ones included. Typed
   * over `Required<CorridorFeatures>`, so a kind added there and not here is a
   * type error, and the walk below then proves the join keeps it (#3037: the
   * railway lines were declared, read and dropped by the join).
   */
  const EVERY_KIND: { readonly [K in keyof Required<CorridorFeatures>]: K } = {
    landUse: 'landUse',
    buildings: 'buildings',
    paths: 'paths',
    streets: 'streets',
    places: 'places',
    waterLines: 'waterLines',
    rails: 'rails',
    signals: 'signals',
  };
  const kinds = Object.values(EVERY_KIND);

  /** Features with one stand-in of every kind, each naming its read and kind. */
  const oneOfEach = (read: string): CorridorFeatures =>
    Object.fromEntries(kinds.map((kind) => [kind, [`${read}:${kind}`]])) as never;

  it('keeps every kind of both reads, the first’s before the second’s', () => {
    const joined = joinCorridorFeatures(oneOfEach('first'), oneOfEach('second'));
    expect(Object.keys(joined).sort()).toStrictEqual([...kinds].sort());
    for (const kind of kinds) {
      expect(joined[kind], kind).toStrictEqual([`first:${kind}`, `second:${kind}`]);
    }
  });

  it('takes an optional kind a read leaves out as none', () => {
    const bare: CorridorFeatures = {
      landUse: [],
      buildings: [],
      paths: [],
      streets: [],
      places: [],
    };
    const full = oneOfEach('full');
    expect(joinCorridorFeatures(bare, full).rails).toStrictEqual(full.rails);
    expect(joinCorridorFeatures(full, bare).waterLines).toStrictEqual(full.waterLines);
    expect(joinCorridorFeatures(bare, bare).rails).toStrictEqual([]);
  });
});

describe('coveredLookup', () => {
  it('is true inside a covered tile and false in a tile that was not read', () => {
    const covered = coveredLookup(FIXTURE_FRAME, [
      { x: FIXTURE_TILE.x, y: FIXTURE_TILE.y, state: 'covered' },
      { x: FIXTURE_TILE.x, y: FIXTURE_TILE.y - 1, state: 'privacy-zone' },
    ]);
    // The frame's origin is an eighth of the way into the fixture tile.
    expect(covered(0, 0)).toBe(true);
    // 300 m north is in the tile above, which was a privacy-zone tile.
    expect(covered(0, 300)).toBe(false);
    // 2 km east is nowhere read.
    expect(covered(-2_000, 0)).toBe(false);
  });
});
