// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The composition file and its one reader — #4645. The reader is held over
 * made-up files; the shipped ones are read for their shape, what they rest on
 * and that they cover their own route, and nothing here draws one (ADR 0112
 * D-6.4).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { OSM_ATTRIBUTION } from '../../map/basemap';
import { parsePresetFile, PRESET_LICENCE } from '../presets/preset-file';
import { presetCards } from '../presets/presets';
import { coversAll, looksFor } from './composed-scenery';
import { COMPOSITION_LICENCE, parseComposition } from './composition-file';
import { compositionFor, stretchOfComposition } from './compositions';
import {
  fixtureComposition,
  fixtureCompositionFile,
  fixtureLamps,
  fixtureRow,
  type RawRow,
} from './fixture-testing';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPOSITORY = join(HERE, '../../../../..');
const read = (path: string): RawRow => JSON.parse(readFileSync(join(HERE, path), 'utf8')) as RawRow;
const FILES = readdirSync(join(HERE, 'data')).filter((name) => name.endsWith('.json'));

describe('parseComposition — #4645', () => {
  it('reads a file, a row standing one at a slot where it names no group', () => {
    const { route, length, covers, plants, furniture } = parseComposition(
      fixtureCompositionFile(),
      'fixture',
    );
    expect([route, length, covers]).toStrictEqual(['fixture', 3_000, [[0, 3_000]]]);
    expect(plants[0]).toMatchObject({ name: 'avenue', near: 3, far: 5, group: 1, seen: 200 });
    expect(furniture[0]).toMatchObject({ kind: 'lamp-post', near: 1.4, every: 40 });
  });

  it.each<[string, RawRow, string]>([
    ['another format', { format: 'else' }, 'format'],
    ['a later version', { version: 2 }, 'format'],
    ['a key the format does not have', { places: [] }, 'places'],
    ['no licence', { licence: undefined }, 'licence must be an object'],
    [
      'another licence',
      { licence: { ...COMPOSITION_LICENCE, id: 'CC0-1.0' } },
      'licence.id must be "ODbL-1.0"',
    ],
    [
      'no credit',
      { licence: { ...COMPOSITION_LICENCE, attribution: '' } },
      'licence.attribution must be "© OpenStreetMap contributors"',
    ],
    ['a stretch past the end', { covers: [[0, 3_001]] }, 'covers[0][1]'],
    ['two rows of one name', { plants: [fixtureRow(), fixtureRow()] }, 'plants[1].name'],
    ['a side there is not', { plants: [fixtureRow({ side: 'up' })] }, 'plants[0].side'],
    ['a source nobody wrote', { plants: [fixtureRow({ rests: 'memory' })] }, 'plants[0].rests'],
    ['a row on two laps', { plants: [fixtureRow({ to: 3_001 + 3_000 })] }, 'plants[0].to'],
    ['a row that runs backwards', { plants: [fixtureRow({ from: 9, to: 8 })] }, 'plants[0].to'],
    ['a band inside out', { plants: [fixtureRow({ near: 9, far: 5 })] }, 'plants[0].far must'],
    ['a band too far out', { plants: [fixtureRow({ far: 101 })] }, 'plants[0].far must'],
    ['half a plant', { plants: [fixtureRow({ group: 1.5 })] }, 'plants[0].group must be a whole'],
    ['a plant nobody draws', { plants: [fixtureRow({ grow: { triffid: 1 } })] }, 'triffid'],
    ['a row of nothing', { plants: [fixtureRow({ grow: {} })] }, 'plants[0].grow'],
    ['a height as text', { plants: [fixtureRow({ tall: ['8', 9] })] }, 'plants[0].tall[0]'],
    ['no number at all', { plants: [fixtureRow({ every: Number.NaN })] }, 'plants[0].every'],
    [
      'more slots than a ride plants',
      { lengthMetres: 200_000, plants: [fixtureRow({ to: 200_000, every: 1 })] },
      'plants[0]',
    ],
    ['planting on water', { plants: [fixtureRow({ on: ['water'] })] }, 'plants[0].on'],
    ['a missing field', { plants: [{ name: 'bare' }] }, 'is missing'],
    [
      'furniture there is no model of',
      { furniture: [fixtureLamps({ kind: 'arch' })] },
      'furniture[0].kind',
    ],
    ['furniture in the road', { furniture: [fixtureLamps({ near: 0 })] }, 'furniture[0].near'],
  ])('refuses %s, naming the field', (_, change, field) => {
    expect(() => parseComposition(fixtureCompositionFile(change))).toThrow(field);
  });

  it('refuses a file under another route’s name', () => {
    expect(() => parseComposition(fixtureCompositionFile(), 'other')).toThrow('route');
  });
});

describe('compositionFor — #4645', () => {
  const loaders = {
    './data/fixture.json': () => Promise.resolve(fixtureCompositionFile()),
    './data/fixture-two.json': () => Promise.reject(new Error('another route’s file was read')),
  };
  const none = () => Promise.resolve(undefined);

  it('is a built-in route’s own file, and nothing for a rider’s route or an uncomposed one', async () => {
    expect((await compositionFor('preset:fixture', loaders, none))?.route).toBe('fixture');
    expect(await compositionFor('fixture', loaders, none)).toBeUndefined();
    expect(await compositionFor('preset:bare', loaders, none)).toBeUndefined();
  });

  it('is the whole route’s over a trainer segment’s own stretch, counted from its start', async () => {
    const segment = { id: 'ramp', name: 'Ramp', startMetres: 600, endMetres: 1_400 };
    const cut = await compositionFor('preset:fixture/ramp', loaders, () =>
      Promise.resolve(segment),
    );
    expect(cut?.covers).toStrictEqual([[0, 800]]);
    expect(cut?.plants[0]).toMatchObject({ from: 0, to: 800 });
    // 600 m is 15 lamps on: the next is still 40 m after it.
    expect(cut?.furniture[0]).toMatchObject({ from: 0, to: 800, every: 40 });
    // The same files again, but not the loaders the stretch above was kept for.
    expect(await compositionFor('preset:fixture/ramp', { ...loaders }, none)).toBeUndefined();
  });

  it('reads a route’s file once a visit, and hands every ride of it the one object — #4932', async () => {
    let reads = 0;
    let fails = true;
    const loaders = {
      './data/fixture.json': () => {
        reads += 1;
        return fails
          ? Promise.reject(new Error('no file'))
          : Promise.resolve(fixtureCompositionFile());
      },
    };
    // A file that did not arrive is asked for again.
    await expect(compositionFor('preset:fixture', loaders, none)).rejects.toThrow('no file');
    fails = false;
    const first = await compositionFor('preset:fixture', loaders, none);
    expect(first?.route).toBe('fixture');
    expect(await compositionFor('preset:fixture', loaders, none)).toBe(first);
    expect(reads).toBe(2);
    // A stretch whose route could not be read is not taken for one with no composition.
    expect(await compositionFor('preset:fixture/ramp', loaders, none)).toBeUndefined();
    const ramp = await compositionFor('preset:fixture/ramp', loaders, () =>
      Promise.resolve({ id: 'ramp', name: 'Ramp', startMetres: 600, endMetres: 1_400 }),
    );
    expect(ramp?.length).toBe(800);
  });

  it('keeps a row’s spacing where a stretch begins between two slots, and a row that runs past a loop’s end', () => {
    const whole = fixtureComposition({ plants: [fixtureRow({ from: 2_500, to: 3_600 })] });
    expect(stretchOfComposition(whole, { startMetres: 2_505, endMetres: 2_800 }).plants).toEqual([
      expect.objectContaining({ from: 7, to: 295 }),
    ]);
    expect(stretchOfComposition(whole, { startMetres: 0, endMetres: 1_000 }).plants).toEqual([
      expect.objectContaining({ from: 4, to: 600 }),
    ]);
  });
});

describe('the shipped compositions — #4645', () => {
  it('Central Park’s says which rows were put in for what pictures of the map showed', () => {
    const { plants } = read('data/central-park.json') as { plants: readonly RawRow[] };
    const names = plants.filter(({ rests }) => rests === 'pictures').map(({ name }) => name);
    // Put in where the mapped footways left the road's edge bare (`docs/odbl.md`).
    expect(names).toStrictEqual([
      'reservoir east, inner behind',
      'reservoir east, inner far',
      'great lawn, east wood',
      'great lawn, west wood',
      'the lake, west side near wood',
      'the lake head',
      'tennis wood',
      'north woods deep',
      'east side, lower under',
      'ballfields under',
      'north meadow under',
    ]);
  });

  it.each(FILES)(
    '%s carries the ODbL and OpenStreetMap’s credit, in itself and in ASSETS.toml',
    (name) => {
      expect(read(`data/${name}`).licence).toStrictEqual({
        id: 'ODbL-1.0',
        url: 'https://opendatacommons.org/licenses/odbl/1-0/',
        source: 'OpenStreetMap contributors',
        sourceUrl: 'https://www.openstreetmap.org/copyright',
        notice:
          'Contains information from OpenStreetMap, which is made available here under the Open Database License (ODbL).',
        attribution: '© OpenStreetMap contributors',
      });
      const path = `apps/web/src/game/composed/data/${name}`;
      const entry = readFileSync(join(REPOSITORY, 'ASSETS.toml'), 'utf8')
        .split('[[asset]]')
        .find((block) => block.includes(`path = "${path}"`));
      expect(entry, path).toContain('licence = "ODbL-1.0"');
    },
  );

  it('carry the presets’ licence, and the credit the map itself is given', () => {
    expect(COMPOSITION_LICENCE).toStrictEqual({ ...PRESET_LICENCE, attribution: OSM_ATTRIBUTION });
  });

  it('have the notice beside them, and the same bytes in the app’s public licences', () => {
    const beside = readFileSync(join(HERE, 'data', 'LICENCE-ODbL.txt'), 'utf8');
    const shipped = join(REPOSITORY, 'apps/web/public/licences/compositions-ODbL.txt');
    expect(readFileSync(shipped, 'utf8')).toBe(beside);
    expect(beside.replace(/\s+/g, ' ')).toContain(COMPOSITION_LICENCE.notice);
    expect(beside).toContain(COMPOSITION_LICENCE.attribution);
    expect(beside).toContain(COMPOSITION_LICENCE.url);
    expect(beside).toContain(COMPOSITION_LICENCE.sourceUrl);
    // §4.6 a: where the whole database is offered.
    expect(beside).toContain(
      'https://github.com/openzigs/onyourleft/tree/main/apps/web/src/game/composed/data',
    );
  });

  it('there is one for the Central Park loop', () => {
    expect(FILES).toContain('central-park.json');
  });

  it.each(FILES)('%s reads, is its route’s length, and covers all of it', (name) => {
    const route = name.replace(/\.json$/, '');
    const preset = read(`../presets/data/${name}`);
    const { length, covers, plants } = parseComposition(read(`data/${name}`), route);
    expect(length).toBe(preset.lengthMetres);
    expect(covers).toStrictEqual([[0, length]]);
    // The road as it is drawn, whose length is no whole number, is all the file's.
    const cards = presetCards(parsePresetFile(preset, route));
    const drawn = cards.find((card) => card.route.id === `preset:${route}`)?.route.profile;
    if (drawn === undefined) throw new Error('no route of the file’s name');
    expect(coversAll(parseComposition(read(`data/${name}`)), drawn)).toBe(true);
    // No 100 m of either side has nothing wanted beside it, the seam included.
    const bare: string[] = [];
    for (let from = 0; from < length; from += 100) {
      for (const side of ['left', 'right'] as const) {
        const planted = plants.some(
          (row) =>
            (row.side === side || row.side === 'both') &&
            [0, length].some((lap) => row.from - lap < from + 100 && row.to - lap > from),
        );
        if (!planted) bare.push(`${side} from ${String(from)} m`);
      }
    }
    expect(bare).toStrictEqual([]);
  });

  it.each(FILES)('%s names only plants that are drawn, and holds no coordinate', (name) => {
    const { plants } = parseComposition(read(`data/${name}`));
    const named = new Set(plants.flatMap(({ grow }) => Object.keys(grow)));
    expect([...named].filter((plant) => looksFor(plant).length === 0)).toStrictEqual([]);
    // The licence it is offered under names the map, and nothing else does.
    const text = JSON.stringify({ ...read(`data/${name}`), licence: undefined });
    expect(text).not.toMatch(/"(lat|lon|latitude|longitude|position|point)s?"/i);
    // Distances to the metre, and nothing with a coordinate's places.
    expect(text).not.toMatch(/\d\.\d{4,}/);
    // No row names the map, or a picture of the real place, as its source.
    expect(text).not.toMatch(/openstreetmap|osm|satellite|street ?view/i);
  });
});
