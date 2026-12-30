// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from 'vitest';

import { unzip } from '../testing/unzip';

import { ZIP_LIMIT_BYTES, ZIP_LIMIT_FILES, zipWriter, type ZipWriter } from './zip';

const MADE = new Date(2026, 11, 29, 14, 5, 42);

afterEach(() => {
  vi.unstubAllGlobals();
});

function collecting(): { readonly zip: ZipWriter; readonly all: () => Uint8Array } {
  const parts: Uint8Array[] = [];
  return {
    zip: zipWriter((bytes) => {
      parts.push(bytes.slice());
      return Promise.resolve();
    }, MADE),
    all: () => new Uint8Array(Buffer.concat(parts)),
  };
}

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
/** Bytes that do not shrink. */
const noise = (length: number): Uint8Array => {
  let state = 1;
  return Uint8Array.from({ length }, () => {
    state = (state * 48_271) % 2_147_483_647;
    return state & 0xff;
  });
};

describe('a .zip written a file at a time — #5068', () => {
  it('gives every file back whole, under its own name, in order', async () => {
    const { zip, all } = collecting();
    const files = [
      { name: 'Côte d’Azur ☀.fit', bytes: noise(5_000) },
      { name: 'Tuesday.gpx', bytes: text('<trkpt/>'.repeat(2_000)) },
      { name: 'empty.json', bytes: new Uint8Array() },
    ];
    for (const { name, bytes } of files) await zip.add(name, bytes);
    await zip.end();
    const read = unzip(all());
    expect(read.map(({ name, bytes }) => ({ name, bytes }))).toStrictEqual(files);
    // Deflate only where it helps.
    expect(read.map((each) => each.deflated)).toStrictEqual([false, true, false]);
    expect(all().length).toBeLessThan(6_000);
    expect(zip.files).toBe(3);
  });

  it('writes a view’s own bytes, not the buffer behind it', async () => {
    const { zip, all } = collecting();
    await zip.add('a', text('xx' + 'a'.repeat(500) + 'yy').subarray(2, 502));
    await zip.end();
    expect(unzip(all())[0]?.bytes).toStrictEqual(text('a'.repeat(500)));
  });

  it('says its own size before it is ended, to the byte', async () => {
    const { zip, all } = collecting();
    await zip.add('one.fit', noise(300));
    await zip.add('two.fit', noise(40));
    const said = zip.size;
    await zip.end();
    expect(all()).toHaveLength(said);
  });

  it('stores what it is given where the platform has no deflate', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    const { zip, all } = collecting();
    await zip.add('a.gpx', text('<trkpt/>'.repeat(200)));
    await zip.end();
    expect(unzip(all())).toMatchObject([{ name: 'a.gpx', deflated: false }]);
  });

  it('carries the time it was made, by the device’s own clock', async () => {
    const { zip, all } = collecting();
    await zip.add('a', text('a'));
    await zip.end();
    const header = Buffer.from(all());
    const time = header.readUInt16LE(10);
    const day = header.readUInt16LE(12);
    expect([time >> 11, (time >> 5) & 63, (time & 31) * 2]).toStrictEqual([14, 5, 42]);
    expect([(day >> 9) + 1980, (day >> 5) & 15, day & 31]).toStrictEqual([2026, 12, 29]);
  });

  it('refuses a file the format has no room for, and writes none of it', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    let wrote = 0;
    const zip = zipWriter((bytes) => {
      wrote += bytes.length;
      return Promise.resolve();
    }, MADE);
    // Claims a length without holding it: the writer only reads the length here.
    const huge = new Proxy(new Uint8Array(), {
      get: (target, key) =>
        key === 'length' ? ZIP_LIMIT_BYTES - 90 : (Reflect.get(target, key) as unknown),
    });
    await expect(zip.add('huge', huge)).rejects.toThrow('the archive is full');
    expect(wrote).toBe(0);
  });

  it('refuses one file more than its count can hold', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    const zip = zipWriter(() => Promise.resolve(), MADE);
    const nothing = new Uint8Array();
    for (let index = 0; index < ZIP_LIMIT_FILES; index += 1) await zip.add(String(index), nothing);
    await expect(zip.add('one more', nothing)).rejects.toThrow('the archive is full');
    expect(zip.files).toBe(ZIP_LIMIT_FILES);
  });
});
