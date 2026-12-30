// SPDX-License-Identifier: AGPL-3.0-or-later

/** The ride map's archive reader — #5060. `map-host-refusals.test.ts` drives it whole. */

import type { Header, Source } from 'pmtiles';
import { describe, expect, it } from 'vitest';

import { ForgetfulCache, statusThrown } from './archive-reader';

const HEADER = { etag: '"a1"', internalCompression: 1 } as Header;

/** One directory entry: a tile of 3 bytes at the start of the data. */
const DIRECTORY = Uint8Array.of(1, 0, 1, 3, 1);

function flaky(): Source & { asked: number; refuse: boolean } {
  const source = {
    asked: 0,
    refuse: true,
    getKey: () => 'https://tiles.example.org/basemap.pmtiles',
    getBytes: () => {
      source.asked += 1;
      return source.refuse
        ? Promise.reject(new Error('Bad response code: 429'))
        : Promise.resolve({ data: DIRECTORY.slice().buffer });
    },
  };
  return source;
}

describe('ForgetfulCache', () => {
  it('asks again for a directory that was refused, and not for one that arrived', async () => {
    const source = flaky();
    const cache = new ForgetfulCache();
    const read = () => cache.getDirectory(source, 1_000, 5, HEADER);
    await expect(read()).rejects.toThrow('429');
    source.refuse = false;
    expect(await read()).toHaveLength(1);
    expect(source.asked).toBe(2);
    await Promise.all([read(), read()]);
    expect(source.asked).toBe(2);
  });

  it('shares one read of a directory between the tiles that wait for it', async () => {
    const source = flaky();
    source.refuse = false;
    const cache = new ForgetfulCache();
    await Promise.all(
      Array.from({ length: 10 }, () => cache.getDirectory(source, 1_000, 5, HEADER)),
    );
    expect(source.asked).toBe(1);
  });
});

describe('statusThrown', () => {
  it.each([
    ['its message for a status', new Error('Bad response code: 429'), 429],
    ['no answer', new TypeError('Failed to fetch'), undefined],
    ['a request given up on', new DOMException('stopped', 'AbortError'), undefined],
    ['a complaint about an answer', new Error('Server returned no content-length header'), 200],
    ['an answer', { data: new ArrayBuffer(0) }, undefined],
  ])('%s', (_, thrown, status) => {
    expect(statusThrown(thrown)).toBe(status);
  });
});
