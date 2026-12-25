// SPDX-License-Identifier: AGPL-3.0-or-later

/** `light-index.ts` — #4641, #4846: which ride has stored light, of which trees, and where its files are. */

import { presetRouteId } from '@onyourleft/store';
import { describe, expect, it, vi } from 'vitest';

import { LIGHT_FILE_VERSION, lightBlockUrl } from './light-file';
import { lightIndexOf, storedIndexFor } from './light-index';
import { natureOn, NO_SEASON, type Hemisphere } from './season';

const SAID = {
  version: LIGHT_FILE_VERSION,
  route: 'some-loop',
  trees: 'leaf',
  licence: 'ODbL-1.0',
  sun: [0.6, 0.8, 0],
  blocks: [
    [-1, 0, 1200, '0123456789ab'],
    [0, 0, 3400, 'ba9876543210'],
  ],
};

describe('a route’s index', () => {
  it('reads which trees it is of, the sun and each block’s file', () => {
    expect(lightIndexOf(SAID)).toEqual({
      route: 'some-loop',
      trees: 'leaf',
      sun: { x: 0.6, y: 0.8, z: 0 },
      blocks: [
        { bx: -1, bz: 0, bytes: 1200, digest: '0123456789ab' },
        { bx: 0, bz: 0, bytes: 3400, digest: 'ba9876543210' },
      ],
    });
  });

  it.each([
    ['nothing', null],
    ['text', 'light'],
    ['version 1, whose files said nothing of what was built', { ...SAID, version: 1 }],
    ['a version to come', { ...SAID, version: LIGHT_FILE_VERSION + 1 }],
    ['a route that is a path', { ...SAID, route: '../elsewhere' }],
    ['trees nobody said', { ...SAID, trees: undefined }],
    ['trees half bare', { ...SAID, trees: 'falling' }],
    ['no sun', { ...SAID, sun: undefined }],
    ['a sun of two numbers', { ...SAID, sun: [0, 1] }],
    ['a sun that is not numbers', { ...SAID, sun: [0, 'up', 0] }],
    ['no blocks', { ...SAID, blocks: undefined }],
    ['a block that is not one', { ...SAID, blocks: ['0,0'] }],
    ['a block at no whole place', { ...SAID, blocks: [[0.5, 0, 1, '0123456789ab']] }],
    ['a block of no length', { ...SAID, blocks: [[0, 0, 0, '0123456789ab']] }],
    ['a digest that is a path', { ...SAID, blocks: [[0, 0, 1, '../../secret']] }],
    [
      'more blocks than any route has',
      { ...SAID, blocks: Array.from({ length: 4097 }, () => SAID.blocks[0]) },
    ],
  ])('answers undefined for %s', (_, value) => {
    expect(lightIndexOf(value)).toBeUndefined();
  });

  it('finds a block’s file under the app’s own root, wherever that is', () => {
    const entry = { bx: -1, bz: 2, bytes: 1, digest: '0123456789ab' };
    expect(lightBlockUrl('some-loop', entry)).toBe('/light/some-loop/-1_2.0123456789ab.light');
    expect(lightBlockUrl('some-loop', entry, './')).toBe(
      './light/some-loop/-1_2.0123456789ab.light',
    );
  });
});

describe('a ride’s stored light', () => {
  const summer = NO_SEASON.nature;
  const winter = { autumn: 0, winter: 1 };
  const said = (route: string, trees = 'leaf') =>
    vi.fn(() => Promise.resolve({ ...SAID, route, trees }));
  /** One route with both sets, one with one of them, and one whose files are another's. */
  const files = () => ({
    './light-data/other-loop.leaf.json': said('other-loop'),
    './light-data/some-loop.bare.json': said('some-loop', 'bare'),
    './light-data/some-loop.leaf.json': said('some-loop'),
    './light-data/wrong-name.leaf.json': said('some-loop'),
    './light-data/wrong-trees.bare.json': said('wrong-trees'),
  });
  type Files = ReturnType<typeof files>;
  const readOf = (loaders: Files): readonly string[] =>
    Object.entries(loaders)
      .filter(([, load]) => load.mock.calls.length > 0)
      .map(([path]) => path);

  it('is the built-in route’s own, of the trees as they stand, and no other file is read for it — #4846', async () => {
    for (const [nature, trees] of [
      [summer, 'leaf'],
      [winter, 'bare'],
    ] as const) {
      const loaders = files();
      const index = await storedIndexFor(presetRouteId('some-loop'), nature, loaders);
      expect(index).toMatchObject({ route: 'some-loop', trees });
      expect(readOf(loaders)).toEqual([`./light-data/some-loop.${trees}.json`]);
    }
  });

  it('is none for the season a route has no set for, and none of the other set is read — #4846', async () => {
    const loaders = files();
    expect(await storedIndexFor(presetRouteId('other-loop'), winter, loaders)).toBeUndefined();
    expect(readOf(loaders)).toEqual([]);
    expect(await storedIndexFor(presetRouteId('other-loop'), summer, loaders)).toBeDefined();
  });

  it('is none for a rider’s own route, a built-in route without one, and a segment', async () => {
    const loaders = files();
    for (const nature of [summer, winter]) {
      for (const id of [
        'some-loop',
        '0b8f',
        presetRouteId('third-loop'),
        `${presetRouteId('some-loop')}:climb`,
      ]) {
        expect(await storedIndexFor(id, nature, loaders), id).toBeUndefined();
      }
    }
    expect(readOf(loaders)).toEqual([]);
  });

  it('is none where the file is another route’s, or of other trees than its name says', async () => {
    const loaders = files();
    expect(await storedIndexFor(presetRouteId('wrong-name'), summer, loaders)).toBeUndefined();
    expect(await storedIndexFor(presetRouteId('wrong-trees'), winter, loaders)).toBeUndefined();
    expect(readOf(loaders)).toHaveLength(2);
  });

  /** The set a ride on `[month, day]` reads, on a route `latitude` degrees from the equator. */
  const on = async (
    [month, day]: readonly [number, number],
    hemisphere: Hemisphere = 'north',
    latitude = 40.8,
  ): Promise<string | undefined> => {
    const nature = natureOn({ year: 2026, month, day }, hemisphere, latitude);
    return (await storedIndexFor(presetRouteId('some-loop'), nature, files()))?.trees;
  };

  it('is of the leaves until they fall and from when they are back, of bare trees between, and none while they come or go — #4846', async () => {
    // Each side of each change: the last day of one, and the first of the next.
    expect(await on([11, 18])).toBe('leaf');
    expect(await on([11, 19])).toBeUndefined();
    expect(await on([11, 27])).toBeUndefined();
    expect(await on([11, 28])).toBe('bare');
    expect(await on([1, 20])).toBe('bare');
    expect(await on([3, 14])).toBe('bare');
    expect(await on([3, 15])).toBeUndefined();
    expect(await on([3, 23])).toBeUndefined();
    expect(await on([3, 24])).toBe('leaf');
    expect(await on([7, 1])).toBe('leaf');
  });

  it('turns half a year on, on a route in the south — #4846', async () => {
    expect(await on([1, 20], 'south')).toBe('leaf');
    expect(await on([5, 20], 'south')).toBe('leaf');
    expect(await on([5, 21], 'south')).toBeUndefined();
    expect(await on([5, 29], 'south')).toBeUndefined();
    expect(await on([5, 30], 'south')).toBe('bare');
    expect(await on([9, 12], 'south')).toBe('bare');
    expect(await on([9, 13], 'south')).toBeUndefined();
    expect(await on([9, 21], 'south')).toBeUndefined();
    expect(await on([9, 22], 'south')).toBe('leaf');
    // And where there is no winter to bare them, always in leaf.
    expect(await on([1, 20], 'north', 21)).toBe('leaf');
    expect(await on([1, 20], 'unknown')).toBe('leaf');
  });
});
