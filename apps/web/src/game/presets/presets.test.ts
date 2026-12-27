// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The built-in preset routes, read the way the game reads them — #4335,
 * ADR 0112.
 *
 * The loader's order, segments and refusals are read over the synthetic
 * fixtures (`fixture-testing.ts`, D-6.4). The shipped files are only read to
 * check their shape and their licence fields, as D-6.4 allows: this file
 * draws nothing and screenshots nothing, so it makes no Produced Work of them.
 * #4335 ships no route file (the ten are #4336 to #4345), so those cases hold
 * every file there is and pass over none.
 *
 * It is also the check D-6.2 asks for beyond `ASSETS.toml`: the licence fields
 * are INSIDE each file, and the notice is BESIDE them and copied, byte for
 * byte, into the app's `public/licences/`. `ASSETS.toml` pins each file's
 * digest and admits `ODbL-1.0` at this one directory (`ASSET004`); it cannot
 * read a JSON field.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { distanceBetween, type GeographicPosition } from '@onyourleft/domain';
import { isPresetRouteId, PRESET_ROUTE_PREFIX, routeId } from '@onyourleft/store';

import { ODBL_LICENCE_URL, ODBL_NOTICE } from '../../map/basemap';
import { precacheEntries } from '../../../tools/precache/precache';
import {
  FIXTURE_SEGMENT_END_METRES,
  FIXTURE_SEGMENT_START_METRES,
  fixtureClimbFile,
  fixtureClimbHeight,
  fixtureLoopFile,
} from './fixture-testing';
import { parsePresetFile, PRESET_HEIGHTS_DATASET, PRESET_LICENCE } from './preset-file';
import {
  chooserOrder,
  loadBuiltInPresets,
  presetCards,
  presetStretch,
  segmentPoints,
  SUGGESTED_FIRST_PRESET,
} from './presets';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, 'data');
const WEB = join(HERE, '..', '..', '..');
const REPOSITORY = join(WEB, '..', '..');

const FILES = readdirSync(DATA)
  .filter((name) => name.endsWith('.json'))
  .sort();

function loaders(files: Record<string, unknown>): Record<string, () => Promise<unknown>> {
  return Object.fromEntries(
    Object.entries(files).map(([id, raw]) => [`./data/${id}.json`, () => Promise.resolve(raw)]),
  );
}

function at(position: GeographicPosition | undefined): GeographicPosition {
  if (position === undefined) throw new Error('no position');
  return position;
}

describe('loadBuiltInPresets — #4335', () => {
  it('lists flat or rolling first, then climbs, the suggested first ride first in its group', async () => {
    const cards = await loadBuiltInPresets(
      loaders({
        'a-climb': fixtureClimbFile('a-climb', 'Alpha Climb'),
        'b-loop': fixtureLoopFile('b-loop', 'Bravo Loop'),
        [SUGGESTED_FIRST_PRESET]: fixtureLoopFile(SUGGESTED_FIRST_PRESET, 'Zulu Loop'),
        'z-climb': fixtureClimbFile('z-climb', 'Zulu Climb'),
      }),
    );
    expect(cards.map((card) => [card.route.id, card.group, card.suggested])).toStrictEqual([
      [`preset:${SUGGESTED_FIRST_PRESET}`, 'flat-or-rolling', true],
      ['preset:b-loop', 'flat-or-rolling', false],
      ['preset:a-climb', 'climb', false],
      // Each segment straight after its whole route.
      ['preset:a-climb/middle', 'climb', false],
      ['preset:z-climb', 'climb', false],
      ['preset:z-climb/middle', 'climb', false],
    ]);
    expect(cards[3]?.segmentOf).toBe('preset:a-climb');
    expect(cards[0]?.segmentOf).toBeUndefined();
  });

  it('marks the shipped Central Park loop, and no other route, as one drawn at a steady 30 — #5006', async () => {
    const cards = await loadBuiltInPresets();
    expect(cards.length).toBeGreaterThan(9);
    expect(cards.filter((card) => card.steady).map((card) => card.route.id)).toStrictEqual([
      'preset:central-park',
    ]);
  });

  it('marks a steady route’s trainer segments with it: the same road — #5006', () => {
    const steady = presetCards(parsePresetFile(fixtureClimbFile('central-park', 'A Climb')));
    expect(steady.map((card) => card.steady)).toStrictEqual([true, true]);
    const other = presetCards(parsePresetFile(fixtureClimbFile()));
    expect(other.map((card) => card.steady)).toStrictEqual([false, false]);
  });

  it('keys every card in the preset namespace, with no attempts: never one of the rider’s routes', async () => {
    const cards = await loadBuiltInPresets(loaders({ 'fixture-climb': fixtureClimbFile() }));
    for (const card of cards) {
      expect(isPresetRouteId(card.route.id)).toBe(true);
      expect(card.route.id.startsWith(PRESET_ROUTE_PREFIX)).toBe(true);
      expect(card.route.attempts).toBe(0);
      expect(() => routeId(card.route.id)).toThrow();
    }
  });

  it('leaves out a file that does not read as a preset, and offers the rest', async () => {
    const cards = await loadBuiltInPresets({
      ...loaders({ 'fixture-loop': fixtureLoopFile() }),
      './data/broken.json': () => Promise.resolve({ format: 'something else' }),
      './data/failing.json': () => Promise.reject(new Error('chunk failed to load')),
      // A good file under another name: its id is not its file's.
      './data/renamed.json': () => Promise.resolve(fixtureLoopFile()),
    });
    expect(cards.map((card) => card.route.id)).toStrictEqual(['preset:fixture-loop']);
  });

  it('parses the files once a session, however often the game screen asks', async () => {
    let loads = 0;
    const counted = {
      './data/fixture-loop.json': () => {
        loads += 1;
        return Promise.resolve(fixtureLoopFile());
      },
    };
    const first = await loadBuiltInPresets(counted);
    const second = await loadBuiltInPresets(counted);
    expect(loads).toBe(1);
    expect(second).toBe(first);
    expect(second.map((card) => card.route.id)).toStrictEqual(['preset:fixture-loop']);
  });

  it('reads again after a file failed to load, rather than keeping the preset lost', async () => {
    let tries = 0;
    const flaky = {
      './data/fixture-loop.json': () => {
        tries += 1;
        return tries === 1
          ? Promise.reject(new Error('chunk failed to load'))
          : Promise.resolve(fixtureLoopFile());
      },
    };
    expect(await loadBuiltInPresets(flaky)).toStrictEqual([]);
    const again = await loadBuiltInPresets(flaky);
    expect(tries).toBe(2);
    expect(again.map((card) => card.route.id)).toStrictEqual(['preset:fixture-loop']);
  });

  it('reads every shipped file, and with none shipped offers none', async () => {
    const cards = await loadBuiltInPresets();
    expect(cards.filter((card) => card.segmentOf === undefined)).toHaveLength(FILES.length);
  });
});

describe('a trainer segment — #4335, ADR 0112 D-3.2', () => {
  const file = parsePresetFile(fixtureClimbFile(), 'fixture-climb');
  const [whole, segment] = presetCards(file);

  it('is offered beside its whole route, named for it', () => {
    expect(whole?.route.name).toBe('Fixture Climb');
    expect(segment?.route.name).toBe('Fixture Climb: Middle Ramp');
    expect(segment?.segmentOf).toBe(whole?.route.id);
  });

  it('starts at its start distance and ends at its end distance along the same line', () => {
    const profile = segment?.route.profile;
    const line = whole?.route.profile;
    if (profile === undefined || line === undefined) throw new Error('no cards');
    const length = FIXTURE_SEGMENT_END_METRES - FIXTURE_SEGMENT_START_METRES;
    expect(Math.abs(profile.totalDistance - length)).toBeLessThan(1);
    // Its first point is the line's point at the start distance, from the line's own start.
    const start = at(profile.positions[0]);
    const end = at(profile.positions.at(-1));
    expect(
      Math.abs(distanceBetween(at(line.positions[0]), start) - FIXTURE_SEGMENT_START_METRES),
    ).toBeLessThan(1);
    expect(
      Math.abs(distanceBetween(at(line.positions[0]), end) - FIXTURE_SEGMENT_END_METRES),
    ).toBeLessThan(1);
    // And its heights are the line's there: the climb's at the start, and climbing.
    expect(profile.elevations[0]).toBeCloseTo(fixtureClimbHeight(FIXTURE_SEGMENT_START_METRES), 0);
    expect(profile.totalAscent).toBeGreaterThan(length * 0.04);
    expect(profile.loop).toBe(false);
  });

  it('is points of the file’s own, between the two ends: no second copy of the line', () => {
    const stretch = segmentPoints(file, file.segments[0] as never);
    const inner = stretch.slice(1, -1);
    for (const point of inner) {
      expect(file.points.some((each) => each === point)).toBe(true);
    }
    expect(inner.length).toBeGreaterThan(30);
  });

  it('is found by its ride’s own id, and nothing is for its whole route or another’s — #4645', async () => {
    const from = loaders({ 'fixture-climb': fixtureClimbFile() });
    expect(await presetStretch('preset:fixture-climb/middle', from)).toMatchObject({
      startMetres: FIXTURE_SEGMENT_START_METRES,
      endMetres: FIXTURE_SEGMENT_END_METRES,
    });
    for (const id of ['preset:fixture-climb', 'preset:fixture-climb/top', 'preset:else/middle']) {
      expect(await presetStretch(id, from), id).toBeUndefined();
    }
  });
});

describe('chooserOrder — #4335, D-10.4', () => {
  it('sorts by group before name, so a climb named first still comes after every flat route', () => {
    const order = chooserOrder([
      parsePresetFile(fixtureClimbFile('aaa', 'Aaa Climb')),
      parsePresetFile(fixtureLoopFile('zzz', 'Zzz Loop')),
    ]);
    expect(order.map((file) => file.id)).toStrictEqual(['zzz', 'aaa']);
  });
});

describe('a preset’s chunk is precached — #4335, D-2.3', () => {
  it('is in the service worker’s precache, as every lazy chunk under assets/ is', () => {
    // Vite names a JSON chunk loaded through `import.meta.glob` after its file.
    const entries = precacheEntries([
      { name: 'index.html' },
      { name: 'assets/central-park-Bq3xZ0aa.js' },
      { name: 'assets/index-Cx9.js.map' },
    ] as never);
    expect(entries).toContain('assets/central-park-Bq3xZ0aa.js');
  });
});

describe('the shipped presets — #4335', () => {
  it('each read as a preset, carry the licence inside, and take their heights from USGS 3DEP', () => {
    for (const name of FILES) {
      const file = parsePresetFile(
        JSON.parse(readFileSync(join(DATA, name), 'utf8')),
        name.slice(0, -5),
      );
      expect(file.licence, name).toStrictEqual({
        ...PRESET_LICENCE,
        through: file.licence.through,
      });
      expect(file.heights.dataset, name).toBe(PRESET_HEIGHTS_DATASET);
    }
  });

  it('are each named in ASSETS.toml under ODbL-1.0, by the authoring script', () => {
    const manifest = readFileSync(join(REPOSITORY, 'ASSETS.toml'), 'utf8');
    for (const name of FILES) {
      const path = `apps/web/src/game/presets/data/${name}`;
      const entry = manifest.split('[[asset]]').find((block) => block.includes(`path = "${path}"`));
      expect(entry, path).toBeDefined();
      expect(entry, path).toContain('licence = "ODbL-1.0"');
      expect(entry, path).toContain('script = "apps/web/tools/presets/author-preset.ts"');
    }
  });

  it('have the notice beside them, and the same bytes in the app’s public licences', () => {
    const beside = readFileSync(join(DATA, 'LICENCE-ODbL.txt'), 'utf8');
    const shipped = readFileSync(join(WEB, 'public', 'licences', 'presets-ODbL.txt'), 'utf8');
    expect(shipped).toBe(beside);
    expect(beside).toContain(ODBL_NOTICE.replace('here under the Open', 'here under the\nOpen'));
    expect(beside).toContain(ODBL_LICENCE_URL);
    expect(beside).toContain('https://www.openstreetmap.org/copyright');
    expect(beside).toContain('USGS 3D Elevation Program');
    // §4.6 a: where the whole database is offered.
    expect(beside).toContain(
      'https://github.com/openzigs/onyourleft/tree/main/apps/web/src/game/presets/data',
    );
  });
});
