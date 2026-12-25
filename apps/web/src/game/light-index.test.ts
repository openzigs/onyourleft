// SPDX-License-Identifier: AGPL-3.0-or-later

/** `light-index.ts` — #4641: which ride has stored light, and where its files are. */

import { presetRouteId } from '@onyourleft/store';
import { describe, expect, it, vi } from 'vitest';

import { LIGHT_FILE_VERSION, lightBlockUrl } from './light-file';
import { lightIndexOf, storedIndexFor } from './light-index';

const SAID = {
  version: LIGHT_FILE_VERSION,
  route: 'some-loop',
  licence: 'ODbL-1.0',
  sun: [0.6, 0.8, 0],
  blocks: [
    [-1, 0, 1200, '0123456789ab'],
    [0, 0, 3400, 'ba9876543210'],
  ],
};

describe('a route’s index', () => {
  it('reads the sun and each block’s file', () => {
    expect(lightIndexOf(SAID)).toEqual({
      route: 'some-loop',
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
  const loaders = {
    './light-data/other-loop.json': vi.fn(() => Promise.resolve({ ...SAID, route: 'other-loop' })),
    './light-data/some-loop.json': vi.fn(() => Promise.resolve(SAID)),
    './light-data/wrong-name.json': vi.fn(() => Promise.resolve(SAID)),
  };

  it('is the built-in route’s own, and no other’s file is read for it', async () => {
    const index = await storedIndexFor(presetRouteId('some-loop'), loaders);
    expect(index?.route).toBe('some-loop');
    expect(loaders['./light-data/other-loop.json']).not.toHaveBeenCalled();
  });

  it('is none for a rider’s own route, a built-in route without one, and a segment', async () => {
    expect(await storedIndexFor('some-loop', loaders)).toBeUndefined();
    expect(await storedIndexFor('0b8f', loaders)).toBeUndefined();
    expect(await storedIndexFor(presetRouteId('third-loop'), loaders)).toBeUndefined();
    expect(await storedIndexFor(`${presetRouteId('some-loop')}:climb`, loaders)).toBeUndefined();
  });

  it('is none where the file is another route’s', async () => {
    expect(await storedIndexFor(presetRouteId('wrong-name'), loaders)).toBeUndefined();
  });
});
