// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #1539's acceptance criteria for the read, through the port `main.tsx`
 * builds (`createWorldCorridorPort`) over a **real** store in IndexedDB and a
 * synthetic PMTiles archive read by the product's own `corridorArchiveFrom` —
 * only the archive's bytes are faked, by a source that counts every
 * `getBytes`. Read back through what a consumer uses: a fresh port over a
 * fresh store connection.
 */

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  unixSeconds,
  type GeographicPosition,
  type RouteProfile,
} from '@onyourleft/domain';
import {
  BUILDING_FIELD_NAMES,
  corridorTileCover,
  NO_BUILDING_FIELDS,
  tileBounds,
  type PlaceFeature,
} from '@onyourleft/map-features';
import {
  EARTH,
  encodeTile,
  line,
  BUILDING_FIELDS_DECODED,
  BUILDING_PART_FIELDS_DECODED,
  buildingFieldsTile,
  lakeTile,
  PITCH_FIXTURE_POLYGONS,
  pitchesTile,
  PLACE_SENTINEL,
  placesTile,
  POI_FIXTURE_BUILDINGS,
  POI_SENTINEL,
  poisTile,
  residentialBlockTile,
  SIGNAL_SENTINEL,
  signalsTile,
  sidewalkTile,
  woodWithHoleTile,
} from '@onyourleft/map-features/testing';
import {
  circuitRouteId,
  openActivityStore,
  presetRouteId,
  privacyZoneId,
  SCHEMA_VERSION,
  SCHEMA_VERSIONS,
  TABLE,
  type ActivityStore,
  type PrivacyZoneRecord,
  type RouteRecord,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  resetFixtureIds,
  routeFor,
  seedAthletes,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  corridorError,
  CORRIDOR_HALF_WIDTH_METRES,
  CORRIDOR_READER_VERSION,
  corridorStateText,
  packCorridorFeatures,
  type CorridorState,
} from '../game/world-data/corridor';
import { circuitRoute, northRoute } from '../game/route-fixtures-testing';
import { insideZone, type CoordinateAt } from '../privacy/boundaries';
import { testTrimKey } from '../detail/trim-key-testing';
import {
  buildArchive,
  countingSource,
  tilesRequested,
  type ArchiveTile,
  type CountingSource,
} from './archive-testing';
import { lazyWorldCorridorPort, readingCorridorOnSave } from './corridor-lazy';
import { createWorldCorridorPort, routeDigestOf, type WorldCorridorPort } from './corridor-port';
import { corridorArchiveFrom } from './corridor-source';

const ARCHIVE_URL = 'https://tiles.example.org/basemap-us-test.pmtiles';
const FIXTURES = [residentialBlockTile, woodWithHoleTile, lakeTile, sidewalkTile];

let harness: ReturnType<typeof createStoreHarness>;
let stores: ActivityStore[];

beforeEach(async () => {
  resetFixtureIds();
  harness = createStoreHarness();
  stores = [];
  await seedAthletes(harness, [ATHLETE_A]);
});

afterEach(async () => {
  for (const store of stores) store.close();
  await harness.destroy();
});

function freshStore(): ActivityStore {
  const store = openActivityStore(harness.databaseName);
  stores.push(store);
  return store;
}

interface Switches {
  tiles: boolean;
  realistic: boolean;
  recording: boolean;
  url: string | undefined;
}

const on = (): Switches => ({ tiles: true, realistic: true, recording: false, url: ARCHIVE_URL });

function portOver(
  store: ActivityStore,
  source: CountingSource,
  switches: Switches,
): WorldCorridorPort {
  return createWorldCorridorPort({
    store,
    owner: ATHLETE_A,
    basemap: () =>
      switches.url === undefined ? undefined : { archiveUrl: switches.url, attribution: '' },
    archive: () => corridorArchiveFrom(source),
    mapTilesOn: () => switches.tiles,
    realisticOn: () => switches.realistic,
    recording: () => switches.recording,
    now: () => new Date('2026-10-21T12:00:00Z'),
    yieldToIdle: () => Promise.resolve(),
  });
}

/** Every tile of the route's corridor, holding the four #1544 fixtures in turn. */
function corridorTiles(profile: RouteProfile, extra = 2_000): ArchiveTile[] {
  return corridorTileCover(profile.positions, CORRIDOR_HALF_WIDTH_METRES + extra, 2_000).map(
    (tile, index) => ({ x: tile.x, y: tile.y, bytes: (FIXTURES[index % 4] as () => Uint8Array)() }),
  );
}

async function savedRoute(profile?: RouteProfile): Promise<RouteRecord> {
  const base = routeFor(ATHLETE_A);
  const route = profile === undefined ? base : { ...base, profile };
  await harness.write((store) => store.putRoute(route));
  return route;
}

const load = (port: WorldCorridorPort, route: RouteRecord): Promise<CorridorState> =>
  port.load(
    { id: route.id, profile: route.profile },
    new AbortController().signal,
    () => undefined,
  );

function featuresOf(state: CorridorState) {
  if (state.kind !== 'ready') throw new Error(`not ready: ${JSON.stringify(state)}`);
  const { buildings, landUse, paths, streets } = state.corridor;
  return { buildings, landUse, paths, streets };
}

function shifted(profile: RouteProfile, northMetres: number): RouteProfile {
  return {
    ...profile,
    positions: profile.positions.map((position) =>
      geographicPosition(
        degreesLatitude(position.latitude + northMetres / 111_320),
        degreesLongitude(position.longitude),
      ),
    ),
  };
}

describe('read once, then from the store', () => {
  it('reads the corridor, and a fresh port over a fresh connection asks nothing and gets the same', async () => {
    const route = await savedRoute();
    const tiles = corridorTiles(route.profile);
    const source = countingSource(await buildArchive({ tiles }));

    const first = await load(portOver(freshStore(), source, on()), route);
    expect(first.kind).toBe('ready');
    const firstCalls = source.calls.length;
    expect(firstCalls).toBeGreaterThan(0);
    const firstFeatures = featuresOf(first);
    expect(firstFeatures.buildings.length).toBeGreaterThan(0);
    expect(firstFeatures.landUse.length).toBeGreaterThan(0);
    expect(firstFeatures.paths.length).toBeGreaterThan(0);
    // #1565: the streets come back from the store too.
    expect(firstFeatures.streets.length).toBeGreaterThan(0);

    for (const store of stores) store.close();
    const second = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length - firstCalls).toBe(0);
    expect(featuresOf(second)).toStrictEqual(firstFeatures);
    // The covered lookup is rebuilt from the kept tiles: the start is covered.
    expect(second.kind === 'ready' && second.corridor.covered(0, 0)).toBe(true);
  });

  it('answers a route chosen again with the very corridor it answered with before, and reads no tile — #4932', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    const port = portOver(freshStore(), source, on());
    const first = await load(port, route);
    const calls = source.calls.length;
    const second = await load(port, route);
    if (first.kind !== 'ready' || second.kind !== 'ready') throw new Error('no corridor');
    // The one object: a second ride's scenery is told by it to be planned already.
    expect(second.corridor).toBe(first.corridor);
    expect(source.calls.length).toBe(calls);
  });

  it('answers with a corridor of its own for another route, and for a row read again since', async () => {
    const route = await savedRoute();
    const other = await savedRoute(circuitRoute(300));
    const store = freshStore();
    const tiles = [...corridorTiles(route.profile), ...corridorTiles(other.profile)];
    const source = countingSource(await buildArchive({ tiles }));
    const port = portOver(store, source, on());
    const first = await load(port, route);
    const another = await load(port, other);
    if (first.kind !== 'ready' || another.kind !== 'ready') throw new Error('no corridor');
    expect(another.corridor.routeId).toBe(other.id);
    expect(another.corridor).not.toBe(first.corridor);
    const row = await store.getWorldCorridor(ATHLETE_A, other.id);
    if (row === undefined) throw new Error('nothing was kept');
    // The same route's row, written since by another tab, with no building in it.
    await store.putWorldCorridor({
      ...row,
      readAt: '2026-10-22T12:00:00.000Z',
      features: await packCorridorFeatures({
        ...another.corridor,
        places: another.corridor.places ?? [],
        buildings: [],
      }),
    });
    const since = await load(port, other);
    if (since.kind !== 'ready') throw new Error('no corridor');
    expect(another.corridor.buildings.length).toBeGreaterThan(0);
    expect(since.corridor.buildings).toStrictEqual([]);
  });

  it('keeps one row for the owner and route, declared ODbL, with every tile’s state', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    await load(portOver(freshStore(), source, on()), route);
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.licence).toBe('ODbL-1.0');
    expect(kept?.archive).toStrictEqual({ url: ARCHIVE_URL, identity: '"fixture-1"' });
    expect(kept?.halfWidthMetres).toBe(CORRIDOR_HALF_WIDTH_METRES);
    expect(kept?.tiles.length).toBeGreaterThan(0);
    expect(kept?.tiles.every((tile) => tile.state === 'covered')).toBe(true);
  });
});

describe('a built-in circuit’s corridor — #2293, ADR 0064 D-2.2', () => {
  it('is read once, kept under the circuit’s key with no route saved, and then asks nothing', async () => {
    // A circuit is never a RouteRecord: nothing is saved for it here.
    const circuit = { id: circuitRouteId('fixture'), profile: circuitRoute(400) };
    const source = countingSource(await buildArchive({ tiles: corridorTiles(circuit.profile) }));
    const ask = (port: WorldCorridorPort): Promise<CorridorState> =>
      port.load(circuit, new AbortController().signal, () => undefined);

    const first = await ask(portOver(freshStore(), source, on()));
    expect(first.kind).toBe('ready');
    const calls = source.calls.length;
    expect(calls).toBeGreaterThan(0);

    const kept = await harness.read((store) =>
      store.getWorldCorridor(ATHLETE_A, circuitRouteId('fixture')),
    );
    expect(kept?.owner).toBe(ATHLETE_A);
    expect(kept?.routeId).toBe('circuit:fixture');
    expect(kept?.licence).toBe('ODbL-1.0');

    for (const store of stores) store.close();
    const second = await ask(portOver(freshStore(), source, on()));
    expect(source.calls.length - calls).toBe(0);
    expect(featuresOf(second)).toStrictEqual(featuresOf(first));
  });
});

describe('a built-in preset’s corridor — #4335, ADR 0112 D-2.2', () => {
  it('is read once, kept under the preset’s key with no route saved, and then asks nothing', async () => {
    // A preset is never a RouteRecord: nothing is saved for it here. The
    // fixture's line is synthetic (D-6.4).
    const preset = { id: presetRouteId('fixture-climb'), profile: northRoute(600, () => 0) };
    const source = countingSource(await buildArchive({ tiles: corridorTiles(preset.profile) }));
    const ask = (port: WorldCorridorPort): Promise<CorridorState> =>
      port.load(preset, new AbortController().signal, () => undefined);

    const first = await ask(portOver(freshStore(), source, on()));
    expect(first.kind).toBe('ready');
    const calls = source.calls.length;
    expect(calls).toBeGreaterThan(0);

    const [kept, routes] = await harness.read((store) =>
      Promise.all([
        store.getWorldCorridor(ATHLETE_A, presetRouteId('fixture-climb')),
        store.listRoutes(ATHLETE_A),
      ]),
    );
    expect(kept?.owner).toBe(ATHLETE_A);
    expect(kept?.routeId).toBe('preset:fixture-climb');
    expect(kept?.licence).toBe('ODbL-1.0');
    expect(routes).toStrictEqual([]);

    for (const store of stores) store.close();
    const second = await ask(portOver(freshStore(), source, on()));
    expect(source.calls.length - calls).toBe(0);
    expect(featuresOf(second)).toStrictEqual(featuresOf(first));
  });
});

/** Keeps a row for `route` as another reader would have: its version, and its packed blob. */
async function keepRow(route: RouteRecord, readerVersion: number, features: Blob): Promise<void> {
  const covered = corridorTileCover(route.profile.positions, CORRIDOR_HALF_WIDTH_METRES, 600);
  // It matches the route in everything but its reader version.
  const routeDigest = await routeDigestOf(route.profile.positions);
  await harness.write((store) =>
    store.putWorldCorridor({
      owner: ATHLETE_A,
      routeId: route.id,
      routeDigest,
      archive: { url: ARCHIVE_URL, identity: '"fixture-1"' },
      readerVersion,
      halfWidthMetres: CORRIDOR_HALF_WIDTH_METRES,
      readAt: '2026-10-20T12:00:00.000Z',
      tiles: covered.map((tile) => ({ x: tile.x, y: tile.y, state: 'covered' as const })),
      features,
      licence: 'ODbL-1.0',
    }),
  );
}

/** A gzip blob of `value` as JSON, as a packed `features` is. */
async function gzipJson(value: unknown): Promise<Blob> {
  const stream = new Blob([JSON.stringify(value)])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(stream).arrayBuffer()]);
}

describe('#1632 place points: kept, read back, and a row of another reader version read again', () => {
  /** The route's corridor with every other tile #1632's places fixture. */
  function tilesWithPlaces(profile: RouteProfile): ArchiveTile[] {
    return corridorTiles(profile).map((tile, index) =>
      index % 2 === 0 ? { ...tile, bytes: placesTile() } : tile,
    );
  }

  function placesOf(state: CorridorState): readonly PlaceFeature[] {
    if (state.kind !== 'ready') throw new Error(`not ready: ${state.kind}`);
    return state.corridor.places ?? [];
  }

  /** The kept row's features, as JSON text. */
  async function keptText(route: RouteRecord): Promise<string> {
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    if (kept === undefined) throw new Error('nothing kept');
    const json = kept.features.stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(json).text();
  }

  it('reads a corridor that holds places, keeps it, and a fresh store hands back the same places', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: tilesWithPlaces(route.profile) }));
    const first = placesOf(await load(portOver(freshStore(), source, on()), route));
    // Every kind ADR 0055 D-2 keeps is held, the ones that lift nothing too (D-5.5).
    expect(new Set(first.map((place) => place.kindDetail))).toStrictEqual(
      new Set(['city', 'town', 'village', 'hamlet', 'suburb', 'quarter']),
    );
    const calls = source.calls.length;

    for (const store of stores) store.close();
    const second = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length).toBe(calls);
    expect(placesOf(second)).toStrictEqual(first);
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.readerVersion).toBe(CORRIDOR_READER_VERSION);
    expect(CORRIDOR_READER_VERSION).toBe(11);
    // No name, `wikidata` or population reached the store (ADR 0055 D-3).
    const text = await keptText(route);
    expect(text).toContain('"places"');
    expect(text).not.toContain(PLACE_SENTINEL);
  });

  it('reads again a row kept at reader version 2, with no places, rather than trusting it', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: tilesWithPlaces(route.profile) }));
    await keepRow(
      route,
      2,
      await gzipJson({ v: 2, landUse: [], buildings: [], paths: [], streets: [] }),
    );

    const state = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length).toBeGreaterThan(0);
    expect(placesOf(state).length).toBeGreaterThan(0);
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.readerVersion).toBe(CORRIDOR_READER_VERSION);
  });

  it('reads again a row kept by a newer reader, rather than decoding it as its own', async () => {
    // A version-3 row met by version-2 code is this: a row of a reader version
    // other than its own, whose blob it could otherwise parse. Trusted only at
    // exactly its own version, never at a later one.
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: tilesWithPlaces(route.profile) }));
    await keepRow(
      route,
      CORRIDOR_READER_VERSION + 1,
      await packCorridorFeatures({
        landUse: [],
        buildings: [],
        paths: [],
        streets: [],
        places: [],
      }),
    );

    const state = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length).toBeGreaterThan(0);
    expect(placesOf(state).length).toBeGreaterThan(0);
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.readerVersion).toBe(CORRIDOR_READER_VERSION);
  });
});

describe('#2975 POI classes: through the real store and back, with no name or point', () => {
  it('reads a tile of POIs, keeps each footprint’s class, and a fresh connection hands the plan the same classes', async () => {
    const route = await savedRoute();
    const source = countingSource(
      await buildArchive({
        tiles: corridorTiles(route.profile).map((tile) => ({ ...tile, bytes: poisTile() })),
      }),
    );
    const classes = (state: CorridorState): unknown[] => {
      if (state.kind !== 'ready') throw new Error(`not ready: ${state.kind}`);
      return state.corridor.buildings.map((building) => building.poi);
    };
    const first = classes(await load(portOver(freshStore(), source, on()), route));
    const want = POI_FIXTURE_BUILDINGS.map((building) => building.poi);
    // Every covered tile's footprints, each with its fixture's class.
    expect(first.length).toBeGreaterThanOrEqual(want.length);
    expect(first).toStrictEqual(
      Array.from({ length: first.length / want.length }).flatMap(() => want),
    );
    const calls = source.calls.length;

    for (const store of stores) store.close();
    const second = classes(await load(portOver(freshStore(), source, on()), route));
    // Read from the store, not the archive: the class was kept.
    expect(source.calls.length).toBe(calls);
    expect(second).toStrictEqual(first);

    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    if (kept === undefined) throw new Error('nothing kept');
    const text = await new Response(
      kept.features.stream().pipeThrough(new DecompressionStream('gzip')),
    ).text();
    expect(text).toContain('"p":"fuel"');
    // No name, brand or `kind_detail` of a POI reached the store.
    expect(text).not.toContain(POI_SENTINEL);
  });

  it('reads again a row kept at reader version 7, before POI classes were kept, rather than trusting it', async () => {
    // #2975 lands at reader 8 on top of #2974's 7: a row the version-7 build
    // kept holds no footprint's class, so this build must not trust it. The
    // blob is this build's own packed version, so only the reader version
    // stands between that row and the ride.
    const route = await savedRoute();
    const source = countingSource(
      await buildArchive({
        tiles: corridorTiles(route.profile).map((tile) => ({ ...tile, bytes: poisTile() })),
      }),
    );
    await keepRow(
      route,
      7,
      await packCorridorFeatures({
        landUse: [],
        buildings: [],
        paths: [],
        streets: [],
        places: [],
      }),
    );

    const state = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length).toBeGreaterThan(0);
    if (state.kind !== 'ready') throw new Error(`not ready: ${state.kind}`);
    expect(state.corridor.buildings.map((building) => building.poi)).toContain('fuel');
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.readerVersion).toBe(CORRIDOR_READER_VERSION);
    expect(kept?.readerVersion).toBe(11);
  });
});

describe('#2688 pitches’ sports: a row kept before them read again', () => {
  it('reads again a row kept at reader version 8, by the build with POI classes and no pitch’s sport, rather than trusting it', async () => {
    // #2688 lands at reader 9 on top of #2975's 8: a row the version-8 build
    // kept holds POI classes but no pitch's sport, so this build must not
    // trust it. The blob is this build's own packed version, so only the
    // reader version stands between that row and the ride.
    const route = await savedRoute();
    const source = countingSource(
      await buildArchive({
        tiles: corridorTiles(route.profile).map((tile) => ({ ...tile, bytes: pitchesTile() })),
      }),
    );
    await keepRow(
      route,
      8,
      await packCorridorFeatures({
        landUse: [],
        buildings: [],
        paths: [],
        streets: [],
        places: [],
      }),
    );

    const state = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length).toBeGreaterThan(0);
    if (state.kind !== 'ready') throw new Error(`not ready: ${state.kind}`);
    expect(new Set(state.corridor.landUse.map((polygon) => polygon.sport))).toStrictEqual(
      new Set(
        PITCH_FIXTURE_POLYGONS.map((pitch) => (pitch.kept === null ? undefined : pitch.kept)),
      ),
    );
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.readerVersion).toBe(CORRIDOR_READER_VERSION);
    expect(kept?.readerVersion).toBe(11);
  });
});

describe('#4365 traffic signals: through the real store and back, and a row from before them read again', () => {
  const signalsOf = (state: CorridorState): readonly { kind: string; x: number; z: number }[] => {
    if (state.kind !== 'ready') throw new Error(`not ready: ${state.kind}`);
    return state.corridor.signals ?? [];
  };

  it('reads the signals, keeps them, and a fresh connection hands the ride the same points', async () => {
    const route = await savedRoute();
    const source = countingSource(
      await buildArchive({
        tiles: corridorTiles(route.profile).map((tile) => ({ ...tile, bytes: signalsTile() })),
      }),
    );
    const first = signalsOf(await load(portOver(freshStore(), source, on()), route));
    // Every covered tile's three signals: none from its buffer, none a stop sign.
    expect(first.length).toBeGreaterThan(0);
    expect(first.length % 3).toBe(0);
    expect(new Set(first.map((signal) => signal.kind))).toStrictEqual(new Set(['traffic_signals']));
    const calls = source.calls.length;

    for (const store of stores) store.close();
    const second = signalsOf(await load(portOver(freshStore(), source, on()), route));
    // From the store, not the archive: the signals were kept, to the centimetre.
    expect(source.calls.length).toBe(calls);
    expect(second).toHaveLength(first.length);
    second.forEach((signal, index) => {
      expect(Math.abs(signal.x - (first[index]?.x ?? Number.NaN))).toBeLessThanOrEqual(0.006);
      expect(Math.abs(signal.z - (first[index]?.z ?? Number.NaN))).toBeLessThanOrEqual(0.006);
    });

    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    if (kept === undefined) throw new Error('nothing kept');
    const text = await new Response(
      kept.features.stream().pipeThrough(new DecompressionStream('gzip')),
    ).text();
    expect(text).toContain('"signals"');
    // No name, `kind_detail` or `wikidata` of a signal reached the store.
    expect(text).not.toContain(SIGNAL_SENTINEL);
  });

  it('reads again a row kept at reader version 10, before the signals were kept, rather than trusting it', async () => {
    // #4365 lands at reader 11 on top of #3245's 10: a row the version-10
    // build kept holds no signal, so this build must not trust it. The blob is
    // this build's own packed version, so only the reader version stands
    // between that row and the ride.
    const route = await savedRoute();
    const source = countingSource(
      await buildArchive({
        tiles: corridorTiles(route.profile).map((tile) => ({ ...tile, bytes: signalsTile() })),
      }),
    );
    await keepRow(
      route,
      10,
      await packCorridorFeatures({
        landUse: [],
        buildings: [],
        paths: [],
        streets: [],
        places: [],
      }),
    );

    const state = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length).toBeGreaterThan(0);
    expect(signalsOf(state).length).toBeGreaterThan(0);
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.readerVersion).toBe(CORRIDOR_READER_VERSION);
    expect(kept?.readerVersion).toBe(11);
  });
});

/** An invented name, on a synthetic tile. */
const STREET_NAME = 'Testname Road';

/**
 * #3245: a tile of three streets across it — one named, one unnamed, and one
 * footway named, which no street name is read from.
 */
function namedStreetsTile(): Uint8Array {
  const across = (row: number): number[] =>
    line([
      [
        [100, row],
        [4000, row],
      ],
    ]);
  return encodeTile([
    EARTH,
    {
      name: 'roads',
      features: [
        { type: 2, tags: { kind: 'minor_road', name: STREET_NAME }, geometry: across(600) },
        { type: 2, tags: { kind: 'minor_road' }, geometry: across(1800) },
        {
          type: 2,
          tags: { kind: 'path', kind_detail: 'footway', name: 'Testpath Walk' },
          geometry: across(3000),
        },
      ],
    },
  ]);
}

describe('#3245 street names: kept on this device with the corridor, and a row from before them read again', () => {
  const namesOf = (state: CorridorState): (string | undefined)[] => {
    if (state.kind !== 'ready') throw new Error(`not ready: ${state.kind}`);
    return state.corridor.streets.map((street) => street.name);
  };

  it('reads each street’s name, keeps it, and a fresh connection hands the ride the same names', async () => {
    const route = await savedRoute();
    const source = countingSource(
      await buildArchive({
        tiles: corridorTiles(route.profile).map((tile) => ({ ...tile, bytes: namedStreetsTile() })),
      }),
    );
    const first = namesOf(await load(portOver(freshStore(), source, on()), route));
    expect(new Set(first)).toStrictEqual(new Set([STREET_NAME, undefined]));
    const calls = source.calls.length;

    for (const store of stores) store.close();
    const second = namesOf(await load(portOver(freshStore(), source, on()), route));
    // From the store, not the archive: the name was kept.
    expect(source.calls.length).toBe(calls);
    expect(second).toStrictEqual(first);

    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    if (kept === undefined) throw new Error('nothing kept');
    const text = await new Response(
      kept.features.stream().pipeThrough(new DecompressionStream('gzip')),
    ).text();
    expect(text).toContain(`"n":"${STREET_NAME}"`);
    // A footway's name is never read.
    expect(text).not.toContain('Testpath');
  });

  it('reads again a row kept at reader version 9, whose streets have no names, rather than trusting it', async () => {
    const route = await savedRoute();
    const source = countingSource(
      await buildArchive({
        tiles: corridorTiles(route.profile).map((tile) => ({ ...tile, bytes: namedStreetsTile() })),
      }),
    );
    await keepRow(
      route,
      9,
      await packCorridorFeatures({
        landUse: [],
        buildings: [],
        paths: [],
        streets: [],
        places: [],
      }),
    );

    const state = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length).toBeGreaterThan(0);
    expect(namesOf(state)).toContain(STREET_NAME);
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.readerVersion).toBe(CORRIDOR_READER_VERSION);
    expect(kept?.readerVersion).toBe(11);
  });
});

describe('#1789 building fields: through the real store and back, and a row without them read again', () => {
  /** The route's corridor, every tile #1789's fixture: three footprints, two with every field set. */
  function tilesWithFields(profile: RouteProfile): ArchiveTile[] {
    return corridorTiles(profile).map((tile) => ({ ...tile, bytes: buildingFieldsTile() }));
  }

  /** The buildings a ride hands `footprintPlans` (its `corridor.buildings`), by field. */
  function fieldsHandedToThePlan(state: CorridorState): Record<string, unknown>[] {
    if (state.kind !== 'ready') throw new Error(`not ready: ${state.kind}`);
    return state.corridor.buildings.map((building) =>
      Object.fromEntries(BUILDING_FIELD_NAMES.map((name) => [name, building[name]])),
    );
  }

  /** What every covered tile's three footprints must carry, in the plan's order. */
  function expectedFields(count: number): unknown[] {
    return Array.from({ length: count / 3 }).flatMap(() => [
      BUILDING_FIELDS_DECODED,
      BUILDING_PART_FIELDS_DECODED,
      NO_BUILDING_FIELDS,
    ]);
  }

  it('reads a tile with every field set, keeps it, and a fresh connection hands the plan every field, equal', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: tilesWithFields(route.profile) }));
    // 1–3: the synthetic tile, the corridor read, the write with the real store.
    const first = await load(portOver(freshStore(), source, on()), route);
    const calls = source.calls.length;
    expect(calls).toBeGreaterThan(0);

    // 4: every connection closed.
    for (const store of stores) store.close();
    // 5: read back through the port the ride uses, which unpacks with
    // `corridorFeaturesOfPacked`, into what `footprintPlans` is handed.
    const second = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length).toBe(calls);
    const handed = fieldsHandedToThePlan(second);
    // 6: every field equal, on every footprint, and not vacuously.
    expect(handed.length).toBeGreaterThanOrEqual(6);
    expect(handed).toStrictEqual(expectedFields(handed.length));
    expect(handed).toStrictEqual(fieldsHandedToThePlan(first));
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.readerVersion).toBe(CORRIDOR_READER_VERSION);
  });

  it('reads again a row kept at reader version 3, whose footprints have no fields, and never hands it to the ride', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: tilesWithFields(route.profile) }));
    // Version 3's packed shape: a footprint with a height and no fields.
    await keepRow(
      route,
      3,
      await gzipJson({
        v: 3,
        landUse: [],
        buildings: [{ kind: 'building', h: 9, mh: null, rings: [[0, 0, 1_000, 0, 1_000, 1_000]] }],
        paths: [],
        streets: [],
        places: [],
      }),
    );

    const state = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls.length).toBeGreaterThan(0);
    const handed = fieldsHandedToThePlan(state);
    // The version-3 row's one footprint is not among them: every footprint is the tile's.
    expect(handed).toStrictEqual(expectedFields(handed.length));
    expect(handed.length).toBeGreaterThanOrEqual(6);
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.readerVersion).toBe(CORRIDOR_READER_VERSION);
  });

  it('reads again a row whose blob is of a packed version this does not read, though its reader version matches', async () => {
    // The second guard behind the reader version: a blob this code did not
    // write is read again, and never thrown into the ride.
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: tilesWithFields(route.profile) }));
    await keepRow(
      route,
      CORRIDOR_READER_VERSION,
      // #2659: 6, since 5 was this reader's own; #2660: 7, since 6 then was;
      // #2975: 8, since 7 then was; #2688: 9, since 8 then was; #3245: 10,
      // since 9 then was; #4365: 11, since 10 now is.
      await gzipJson({ v: 11, landUse: [], buildings: [], paths: [], streets: [], places: [] }),
    );
    const state = await load(portOver(freshStore(), source, on()), route);
    expect(state.kind).toBe('ready');
    expect(source.calls.length).toBeGreaterThan(0);
    expect(fieldsHandedToThePlan(state).length).toBeGreaterThan(0);
  });

  it('changes no Dexie schema: the store is at version 24, and worldCorridors and its keys are as #1545 declared them', () => {
    // 21 since #1063, which re-declares cameraFrames alone, 22 since #2710,
    // which declares no store, and 23 since #2891, which adds riddenBlocks
    // beside it, and 24 since #4449, which adds trimKeys; worldCorridors is
    // still as version 20 (#1545) declared it.
    expect(SCHEMA_VERSION).toBe(24);
    expect(SCHEMA_VERSIONS).toHaveLength(24);
    expect(
      SCHEMA_VERSIONS.findLast((stores) => TABLE.worldCorridors in stores)?.[TABLE.worldCorridors],
    ).toBe('[owner+routeId], owner');
    expect(SCHEMA_VERSIONS.at(-1)?.[TABLE.worldCorridors]).toBeUndefined();
  });
});

describe('re-read when the route or the archive changes', () => {
  it('reads again when the route’s positions change (a new routeDigest)', async () => {
    const route = await savedRoute();
    const moved = { ...route, profile: shifted(route.profile, 60) };
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    await load(portOver(freshStore(), source, on()), route);
    await harness.write((store) => store.putRoute(moved));
    const before = source.calls.length;
    const again = await load(portOver(freshStore(), source, on()), moved);
    expect(again.kind).toBe('ready');
    expect(source.calls.length).toBeGreaterThan(before);
  });

  it('reads again once this device has seen the archive answer with a new etag', async () => {
    const one = await savedRoute();
    const two = await savedRoute(shifted(one.profile, 1_500));
    const tiles = [...corridorTiles(one.profile), ...corridorTiles(two.profile)].filter(
      (tile, index, all) => all.findIndex((t) => t.x === tile.x && t.y === tile.y) === index,
    );
    const bytes = await buildArchive({ tiles });
    const source = countingSource(bytes, '"fixture-1"');
    const port = portOver(freshStore(), source, on());
    await load(port, one);
    // Asked again with nothing changed: from the store.
    let before = source.calls.length;
    await load(port, one);
    expect(source.calls.length).toBe(before);

    source.replace(bytes, '"fixture-2"');
    await load(port, two);
    before = source.calls.length;
    const again = await load(port, one);
    expect(again.kind).toBe('ready');
    expect(source.calls.length).toBeGreaterThan(before);
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, one.id));
    expect(kept?.archive.identity).toBe('"fixture-2"');
  });

  it('reads again when the configured archive is another URL', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    await load(portOver(freshStore(), source, on()), route);
    const before = source.calls.length;
    await load(portOver(freshStore(), source, { ...on(), url: `${ARCHIVE_URL}?v=2` }), route);
    expect(source.calls.length).toBeGreaterThan(before);
  });
});

describe('map tiles off, or the stylised world, means no request', () => {
  it('asks nothing with map tiles off, and says so', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    const state = await load(portOver(freshStore(), source, { ...on(), tiles: false }), route);
    expect(state).toStrictEqual({ kind: 'off', why: 'map-tiles-off' });
    expect(source.calls).toHaveLength(0);
  });

  it('asks nothing with the stylised world chosen', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    const state = await load(portOver(freshStore(), source, { ...on(), realistic: false }), route);
    expect(state).toStrictEqual({ kind: 'off', why: 'stylised-world' });
    expect(source.calls).toHaveLength(0);
  });

  it('asks nothing with no archive configured, nor while a ride records', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    expect(
      await load(portOver(freshStore(), source, { ...on(), url: undefined }), route),
    ).toStrictEqual({
      kind: 'off',
      why: 'no-archive',
    });
    expect(
      await load(portOver(freshStore(), source, { ...on(), recording: true }), route),
    ).toStrictEqual({
      kind: 'unavailable',
      why: 'refused',
    });
    expect(source.calls).toHaveLength(0);
  });

  // #4408, ADR 0116 D-3.
  it('reads a chosen route to its end when the ride on it starts to record mid-read', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    const switches = on();
    let asked = 0;
    const state = await portOver(freshStore(), source, switches).load(
      { id: route.id, profile: route.profile },
      new AbortController().signal,
      () => {
        asked ||= source.calls.length;
        switches.recording = true;
      },
    );
    expect(state.kind).toBe('ready');
    // It went on asking after the recording had started, and kept what it read.
    expect(source.calls.length).toBeGreaterThan(asked);
    expect(
      await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id)),
    ).toBeDefined();
  });

  it('stops a save’s background read when a ride starts to record, as it did', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    const switches = on();
    const { getBytes } = source;
    source.getBytes = (...args) => {
      switches.recording = true;
      return getBytes(...args);
    };
    const saved = await portOver(freshStore(), source, switches).afterSave(route);
    expect(saved).toStrictEqual({ kind: 'unavailable', why: 'refused' });
    expect(
      await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id)),
    ).toBeUndefined();
  });

  it('reads nothing from an archive that is not Protomaps basemap v4', async () => {
    const route = await savedRoute();
    const bytes = await buildArchive({
      tiles: corridorTiles(route.profile),
      metadata: { name: 'Something Else', version: '1.0' },
    });
    const state = await load(portOver(freshStore(), countingSource(bytes), on()), route);
    expect(state).toStrictEqual({ kind: 'off', why: 'wrong-schema' });
  });
});

describe('privacy zones (ADR 0054 D-6.3) — a departing boundary', () => {
  const ZONE_RADIUS = 200;

  function zoneAt(centre: GeographicPosition, radius: number): PrivacyZoneRecord {
    return {
      id: privacyZoneId('zone-home'),
      athleteId: ATHLETE_A,
      centre,
      radius: metres(radius),
      label: 'home',
      createdAt: unixSeconds(1_700_000_000),
    };
  }

  /** Each tile's corners and nine points along each edge, as positions. */
  function edgePoints(tile: { x: number; y: number }): CoordinateAt[] {
    const b = tileBounds({ z: 15, x: tile.x, y: tile.y });
    const points: CoordinateAt[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const lon = b.west + (b.east - b.west) * t;
      const lat = b.south + (b.north - b.south) * t;
      for (const [latitude, longitude] of [
        [b.north, lon],
        [b.south, lon],
        [lat, b.west],
        [lat, b.east],
      ] as const) {
        points.push({
          path: `$.tile`,
          position: geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude)),
        });
      }
    }
    return points;
  }

  it('requests no tile any of whose bounds lies within the zone’s widened radius', async () => {
    const route = await savedRoute(circuitRoute(600));
    const zone = zoneAt(route.profile.positions[0] as GeographicPosition, ZONE_RADIUS);
    await harness.write((store) => store.putPrivacyZone(zone));
    const tiles = corridorTiles(route.profile);
    const bytes = await buildArchive({ tiles });
    const source = countingSource(bytes);
    const state = await load(portOver(freshStore(), source, on()), route);

    const requested = tilesRequested(tiles, bytes, source.calls);
    expect(requested.length).toBeGreaterThan(0);
    // The walk is not blind: the cover DID have tiles touching the zone.
    const cover = corridorTileCover(route.profile.positions, CORRIDOR_HALF_WIDTH_METRES, 600);
    const key = await testTrimKey();
    const inside = await Promise.all(
      cover.map(async (tile) => (await insideZone(edgePoints(tile), zone, route.id, key)).length),
    );
    expect(inside.some((count) => count > 0)).toBe(true);
    for (const tile of requested) {
      expect(await insideZone(edgePoints(tile), zone, route.id, key)).toStrictEqual([]);
    }
    const kept = await harness.read((store) => store.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept?.tiles.some((tile) => tile.state === 'privacy-zone')).toBe(true);
    expect(state.kind).toBe('ready');
  });

  it('a zone added after the corridor was kept drops that world: nothing kept is used inside it', async () => {
    const route = await savedRoute(circuitRoute(300));
    const store = freshStore();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    const first = await load(portOver(store, source, on()), route);
    expect(first.kind).toBe('ready');
    const before = source.calls.length;

    await harness.write((s) =>
      s.putPrivacyZone(zoneAt(route.profile.positions[0] as GeographicPosition, ZONE_RADIUS)),
    );
    const second = await load(portOver(freshStore(), source, on()), route);
    expect(second.kind).toBe('ready');
    if (first.kind !== 'ready' || second.kind !== 'ready') return;
    expect(first.corridor.covered(0, 0)).toBe(true);
    // The route's start is the zone's centre: the world there is procedural again.
    expect(second.corridor.covered(0, 0)).toBe(false);
    // The read was redone under the new zones, and asked for none inside it.
    expect(source.calls.length).toBeGreaterThan(before);
  });

  it('a zone added after the corridor was kept leaves no kept world to fall back on offline', async () => {
    const route = await savedRoute(circuitRoute(300));
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    await load(portOver(freshStore(), source, on()), route);
    await harness.write((s) =>
      s.putPrivacyZone(zoneAt(route.profile.positions[0] as GeographicPosition, ZONE_RADIUS)),
    );
    source.offline = true;
    expect(await load(portOver(freshStore(), source, on()), route)).toStrictEqual({
      kind: 'unavailable',
      why: 'offline',
    });
  });

  it('makes no request at all for a route entirely inside zones', async () => {
    const route = await savedRoute(circuitRoute(300));
    await harness.write((store) =>
      store.putPrivacyZone(zoneAt(route.profile.positions[0] as GeographicPosition, 5_000)),
    );
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    const state = await load(portOver(freshStore(), source, on()), route);
    expect(source.calls).toHaveLength(0);
    expect(state).toStrictEqual({ kind: 'unavailable', why: 'outside-coverage' });
  });
});

describe('offline', () => {
  it('a route with nothing kept is unavailable, and a route with a kept corridor is ready', async () => {
    const kept = await savedRoute();
    const fresh = await savedRoute(shifted(kept.profile, 3_000));
    const source = countingSource(await buildArchive({ tiles: corridorTiles(kept.profile) }));
    await load(portOver(freshStore(), source, on()), kept);

    source.offline = true;
    const port = portOver(freshStore(), source, on());
    expect(await load(port, fresh)).toStrictEqual({ kind: 'unavailable', why: 'offline' });
    expect((await load(port, kept)).kind).toBe('ready');
  });
});

describe('a map host that refuses — #5060', () => {
  /** `source`, whose requests from the `from`th on fail as `failure`. */
  function refusingFrom(source: CountingSource, from: number, failure: () => Error) {
    const real = source.getBytes.bind(source);
    const host = { refusing: true };
    source.getBytes = (offset, length, ...rest) => {
      if (host.refusing && source.calls.length >= from) {
        source.calls.push({ offset, length });
        return Promise.reject(failure());
      }
      return real(offset, length, ...rest);
    };
    return host;
  }

  const FAILURES = [
    { name: 'refused', failure: () => corridorError({ kind: 'http', status: 429 }) },
    { name: 'not asked', failure: () => corridorError({ kind: 'paused' }) },
    { name: 'not reached', failure: () => corridorError({ kind: 'network' }) },
    { name: 'too slow', failure: () => corridorError({ kind: 'timeout' }) },
    { name: 'of another archive', failure: () => corridorError({ kind: 'changed' }) },
    { name: 'not the range', failure: () => corridorError({ kind: 'not-a-range' }) },
  ];

  it.each(FAILURES)(
    'does not keep a corridor with a tile $name, so the holes are not in the route for good',
    async ({ failure }) => {
      const route = await savedRoute();
      const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
      const host = refusingFrom(source, 4, failure);
      const cut = await load(portOver(freshStore(), source, on()), route);
      // This ride has what arrived, and the chooser does not call it ready (#5076).
      expect(featuresOf(cut).buildings.length).toBeGreaterThan(0);
      expect(corridorStateText(cut)).toBe(
        'Towns from map data: some of the map could not be loaded',
      );
      expect(await freshStore().getWorldCorridor(ATHLETE_A, route.id)).toBeUndefined();

      host.refusing = false;
      const whole = await load(portOver(freshStore(), source, on()), route);
      expect(featuresOf(whole).buildings.length).toBeGreaterThan(featuresOf(cut).buildings.length);
      expect(corridorStateText(whole)).toBe('Towns from map data: ready');
      const kept = await freshStore().getWorldCorridor(ATHLETE_A, route.id);
      expect(kept?.tiles.some((tile) => tile.state === 'refused')).toBe(false);
    },
  );

  it('asks for each missing tile once when the route is chosen again, and then for nothing — #5076', async () => {
    const route = await savedRoute();
    const tiles = corridorTiles(route.profile);
    const bytes = await buildArchive({ tiles });
    const source = countingSource(bytes);
    const host = refusingFrom(source, 4, () => corridorError({ kind: 'http', status: 429 }));
    await load(portOver(freshStore(), source, on()), route);
    const refused = tilesRequested(tiles, bytes, source.calls.splice(0).slice(4));
    expect(refused.length).toBeGreaterThan(0);

    host.refusing = false;
    await load(portOver(freshStore(), source, on()), route);
    const again = tilesRequested(tiles, bytes, source.calls).map(({ x, y }) => `${x}/${y}`);
    expect(new Set(again).size).toBe(again.length);
    expect(again).toStrictEqual(expect.arrayContaining(refused.map(({ x, y }) => `${x}/${y}`)));
    const calls = source.calls.map(({ offset }) => offset);
    expect(new Set(calls).size).toBe(calls.length);

    // Read back from a fresh connection: whole now, and nothing more is asked.
    source.calls.splice(0);
    expect(corridorStateText(await load(portOver(freshStore(), source, on()), route))).toBe(
      'Towns from map data: ready',
    );
    expect(source.calls).toStrictEqual([]);
  });

  it('with nothing but empty tiles before the refusal, is a map partly loaded and not a route without one', async () => {
    const route = await savedRoute();
    // The archive holds the last tile alone: what arrives first is that there is none here.
    const covered = corridorTiles(route.profile, 0);
    const source = countingSource(await buildArchive({ tiles: covered.slice(-1) }));
    refusingFrom(source, 2, () => corridorError({ kind: 'http', status: 429 }));
    const state = await load(portOver(freshStore(), source, on()), route);
    expect(state).toStrictEqual({ kind: 'unavailable', why: 'partial' });
    expect(corridorStateText(state)).toBe(
      'Towns from map data: some of the map could not be loaded',
    );
    expect(await freshStore().getWorldCorridor(ATHLETE_A, route.id)).toBeUndefined();
  });

  it('that sends nothing says that the map could not be loaded, as a silent one does', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    for (const from of [0, 3]) {
      refusingFrom(source, from, () => corridorError({ kind: 'http', status: 429 }));
      const state = await load(portOver(freshStore(), source, on()), route);
      expect(state).toStrictEqual({ kind: 'unavailable', why: 'offline' });
      expect(corridorStateText(state)).toBe(
        'Towns from map data: the map could not be loaded, so this ride is without them',
      );
    }
  });

  it('leaves a corridor already kept as it is, and rides it', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    await load(portOver(freshStore(), source, on()), route);
    refusingFrom(source, 0, () => corridorError({ kind: 'http', status: 429 }));
    expect((await load(portOver(freshStore(), source, on()), route)).kind).toBe('ready');
  });
});

describe('a saved route has its corridor read, and the save never waits on it', () => {
  it('reads after a save, so the first choice asks nothing', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    const saved = await portOver(freshStore(), source, on()).afterSave(route);
    expect(saved.kind).toBe('ready');
    const before = source.calls.length;
    expect(before).toBeGreaterThan(0);
    const chosen = await load(portOver(freshStore(), source, on()), route);
    expect(chosen.kind).toBe('ready');
    expect(source.calls.length).toBe(before);
  });

  it('settles without throwing when the save had no network, and the next choice reads', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    source.offline = true;
    await expect(portOver(freshStore(), source, on()).afterSave(route)).resolves.toStrictEqual({
      kind: 'unavailable',
      why: 'offline',
    });
    source.offline = false;
    expect((await load(portOver(freshStore(), source, on()), route)).kind).toBe('ready');
  });

  it('asks nothing after a save with map tiles off', async () => {
    const route = await savedRoute();
    const source = countingSource(await buildArchive({ tiles: corridorTiles(route.profile) }));
    await portOver(freshStore(), source, { ...on(), tiles: false }).afterSave(route);
    expect(source.calls).toHaveLength(0);
  });
});

describe('readingCorridorOnSave: the store the two save screens are handed', () => {
  function recordingPort(answer: Promise<CorridorState>) {
    const asked: string[] = [];
    const port: WorldCorridorPort = {
      load: () => answer,
      afterSave: (route) => {
        asked.push(route.id);
        return answer;
      },
    };
    return { port, asked };
  }

  it('saves first, returns without waiting on the read, and then starts it', async () => {
    const never = new Promise<CorridorState>(() => undefined);
    const { port, asked } = recordingPort(never);
    const store = readingCorridorOnSave(freshStore(), port);
    const route = routeFor(ATHLETE_A);
    await expect(store.putRoute(route)).resolves.toBe(route.id);
    expect(asked).toStrictEqual([route.id]);
    // The route is saved, read back through a fresh connection.
    const back = await harness.read((fresh) => fresh.getRoute(ATHLETE_A, route.id));
    expect(back?.id).toBe(route.id);
  });

  it('starts no read for a save that failed, and the failure is the save’s', async () => {
    const { port, asked } = recordingPort(Promise.resolve({ kind: 'off', why: 'no-archive' }));
    const store = readingCorridorOnSave(freshStore(), port);
    const somebodyElses = routeFor(ATHLETE_A);
    await expect(
      store.putRoute({ ...somebodyElses, createdBy: 'nobody' as typeof somebodyElses.createdBy }),
    ).rejects.toThrow();
    expect(asked).toStrictEqual([]);
  });

  it('leaves every other member the store’s own, bound to it', async () => {
    const { port } = recordingPort(Promise.resolve({ kind: 'off', why: 'no-archive' }));
    const route = await savedRoute();
    const store = readingCorridorOnSave(freshStore(), port);
    expect((await store.listRoutes(ATHLETE_A)).map((r) => r.id)).toStrictEqual([route.id]);
  });
});

describe('lazyWorldCorridorPort: the port main.tsx builds, loaded on first use', () => {
  const options = (store: ActivityStore) => ({
    store,
    owner: ATHLETE_A,
    basemap: () => undefined,
    mapTilesOn: () => true,
    realisticOn: () => true,
    recording: () => false,
    now: () => new Date(),
  });

  it('loads the real port and reader by default, and answers through them', async () => {
    const route = await savedRoute();
    const port = lazyWorldCorridorPort(options(freshStore()));
    expect(await load(port, route)).toStrictEqual({ kind: 'off', why: 'no-archive' });
    expect(await port.afterSave(route)).toStrictEqual({ kind: 'off', why: 'no-archive' });
  });

  it('loads once, and a load that failed is refused and tried again on the next call', async () => {
    const route = await savedRoute();
    let loads = 0;
    const answer: CorridorState = { kind: 'off', why: 'stylised-world' };
    const port = lazyWorldCorridorPort(options(freshStore()), () => {
      loads += 1;
      if (loads === 1) return Promise.reject(new Error('chunk not fetched'));
      return Promise.resolve({
        load: () => Promise.resolve(answer),
        afterSave: () => Promise.resolve(answer),
      });
    });
    expect(await load(port, route)).toStrictEqual({ kind: 'unavailable', why: 'refused' });
    expect(await load(port, route)).toStrictEqual(answer);
    expect(await port.afterSave(route)).toStrictEqual(answer);
    expect(loads).toBe(2);
  });
});
