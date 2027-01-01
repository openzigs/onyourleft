// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Rides in compressed files — #5284: read back from the real store as the ride
 * of the plain file, and every hostile or broken one refused by name.
 *
 * The compressed bytes are made by Node's zlib, and not by this app.
 */

import { createGunzip, deflateSync, gzipSync } from 'node:zlib';

import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { routeId, type ActivityId } from '@onyourleft/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { webCryptoDigest } from './browser';
import { nameInside, openedBytes, openingCompressed } from './compressed-file';
import { corpusBytes } from './corpus';
import { MAXIMUM_IMPORT_FILE_BYTES } from './file-format';
import {
  FAILURE_SENTENCE,
  importActivityFiles,
  type ImportReport,
  type ImportSource,
} from './import-batch';
import { routeFromImportedFile } from './route-from-import';
import {
  bytesSource,
  IMPORT_CLOCK,
  sequentialActivityIds,
  syntheticCourseGpx,
  syntheticGpx,
} from './testing';

let harness: StoreHarness;
let newActivityId: () => ActivityId;

beforeEach(async () => {
  harness = createStoreHarness();
  newActivityId = sequentialActivityIds();
  await seedAthletes(harness);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await harness.destroy();
});

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const gz = (bytes: Uint8Array | string): Uint8Array => new Uint8Array(gzipSync(bytes));
const joined = (...parts: readonly Uint8Array[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((part) => [...part]));
/** The start of an archive. Nothing past its first four bytes is read. */
const ZIP = joined(utf8('PK\u0003\u0004'), new Uint8Array(60));

/** What the Files screen does with what was chosen. */
async function importing(
  ...given: readonly (ImportSource | { readonly signal: AbortSignal })[]
): Promise<ImportReport> {
  const sources = given.flatMap((each) => ('bytes' in each ? [each] : []));
  const signal = given.flatMap((each) => ('signal' in each ? [each.signal] : []))[0];
  return harness.write(async (store) =>
    importActivityFiles({
      sources: sources.map(openingCompressed),
      store,
      signal,
      athleteId: ATHLETE_A,
      newActivityId,
      now: () => IMPORT_CLOCK,
      digest: webCryptoDigest,
      timeZone: 'Europe/London',
    }),
  );
}

/** One ride as a fresh connection reads it, without what names the one import. */
async function stored(id: ActivityId | undefined): Promise<unknown> {
  if (id === undefined) throw new Error('nothing was imported');
  return harness.read(async (store) => {
    const ride = await store.getActivity(ATHLETE_A, id);
    const streams = await store.getStreamSet(ATHLETE_A, id);
    const laps = await store.listLaps(ATHLETE_A, id);
    return {
      ride: { ...ride, id: '', originalFile: { ...ride?.originalFile, key: '' } },
      streams: { ...streams, activityId: '' },
      laps: laps.map((lap) => ({ ...lap, id: '', activityId: '' })),
    };
  });
}

const RIDES = [
  ['nominal-outdoor-ride.fit', 'fit'],
  ['nominal-ride.gpx', 'gpx'],
  ['nominal-ride.tcx', 'tcx'],
] as const;

describe('a compressed ride', () => {
  it.each(RIDES)('is the same ride as its plain file: %s', async (name) => {
    const bytes = corpusBytes(name);
    const plain = (await importing(bytesSource(name, bytes))).outcomes[0];
    const whole = await stored(plain?.activityId);
    await harness.write(async (store) => {
      if (plain?.activityId === undefined) throw new Error('nothing was imported');
      await store.deleteActivity(ATHLETE_A, plain.activityId);
    });
    const packed = (await importing(bytesSource(`${name}.gz`, gz(bytes)))).outcomes[0];
    expect(packed).toMatchObject({ kind: 'imported', fileName: `${name}.gz` });
    expect(await stored(packed?.activityId)).toStrictEqual(whole);
  });

  it.each(RIDES)('is one ride with its plain file, in either order: %s', async (name) => {
    const bytes = corpusBytes(name);
    const [plain, packed] = [bytesSource(name, bytes), bytesSource(`${name}.gz`, gz(bytes))];
    // Compressed by another program, or by another setting, it is the same ride too.
    const other = bytesSource('again.gz', new Uint8Array(gzipSync(bytes, { level: 0 })));
    const kinds = (report: ImportReport): readonly string[] =>
      report.outcomes.map((each) => each.kind);
    expect(kinds(await importing(packed, plain, other))).toStrictEqual([
      'imported',
      'duplicate',
      'duplicate',
    ]);
    const rides = await harness.read(async (store) => store.listActivitySummaries(ATHLETE_A));
    expect(rides).toHaveLength(1);
    await harness.write(async (store) => store.deleteActivity(ATHLETE_A, rides[0]!.id));
    expect(kinds(await importing(plain, packed))).toStrictEqual(['imported', 'duplicate']);
  });

  it('is opened by what it is, and not by what it is called', async () => {
    const report = await importing(
      bytesSource('no-hint.fit', gz(syntheticGpx(1))),
      bytesSource('not-compressed.gpx.gz', syntheticGpx(2)),
    );
    expect(report.outcomes.map((each) => each.kind)).toStrictEqual(['imported', 'imported']);
  });

  it('becomes a route when it has one in it', async () => {
    const source = openingCompressed(bytesSource('course.gpx.gz', gz(syntheticCourseGpx())));
    const id = routeId('from-a-gz');
    const outcome = await harness.write(async (store) =>
      routeFromImportedFile({ source, store, owner: ATHLETE_A, id, now: IMPORT_CLOCK }),
    );
    expect(outcome.status).toBe('saved');
    expect(await harness.read(async (store) => store.getRoute(ATHLETE_A, id))).toBeDefined();
  });
});

describe('a compressed file that is not one ride', () => {
  const ride = gz(syntheticGpx(3));
  const wrong = (at: number): Uint8Array =>
    ride.map((byte, index) => (index === ride.length - at ? byte ^ 1 : byte));

  it.each([
    ['cut short', ride.slice(0, -20), 'compressed-unopened'],
    ['cut in its last eight bytes', ride.slice(0, -3), 'compressed-unopened'],
    ['only the first two bytes', ride.slice(0, 2), 'compressed-unopened'],
    ['with nothing in it', gz(''), 'compressed-unopened'],
    ['in two parts', joined(ride, gz(syntheticGpx(4))), 'compressed-unopened'],
    ['with something after it', joined(ride, utf8('and more')), 'compressed-unopened'],
    ['with zeros after it', joined(ride, new Uint8Array(512)), 'compressed-unopened'],
    ['with a wrong check', wrong(8), 'compressed-unopened'],
    ['with a wrong length', wrong(4), 'compressed-unopened'],
    ['compressed twice', gz(ride), 'compressed-twice'],
    ['an archive', ZIP, 'archive'],
    ['an archive that is called a ride', ZIP, 'archive'],
    ['an empty archive', joined(utf8('PK\u0005\u0006'), new Uint8Array(18)), 'archive'],
    ['a compressed archive', gz(ZIP), 'archive'],
    ['another kind of compression', new Uint8Array(deflateSync('x')), 'undecodable'],
    ['a compressed picture', gz(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), 'undecodable'],
  ] as const)('is refused by name, and the next one imports: %s', async (_, bytes, code) => {
    const report = await importing(
      bytesSource('activities/1.fit.gz', bytes),
      bytesSource('next.gpx', syntheticGpx(9)),
    );
    expect(report.outcomes[0]).toMatchObject({ kind: 'failed', code, activityId: undefined });
    expect(report.outcomes[1]?.kind).toBe('imported');
    expect(
      await harness.read(async (store) => store.listActivitySummaries(ATHLETE_A)),
    ).toHaveLength(1);
  });

  it('says that a compressed file of another kind is none of the three', async () => {
    const report = await importing(bytesSource('activities.csv.gz', gz('name,date\n')));
    expect(report.outcomes[0]?.code).toBe('unsupported-format');
  });

  it('holds what comes out to the limit of its own format', async () => {
    // A FIT file larger than a FIT file may be, and smaller than an XML one.
    const large = new Uint8Array(33 * 2 ** 20);
    large.set(corpusBytes('nominal-outdoor-ride.fit'));
    const report = await importing(bytesSource('large.fit.gz', gz(large)));
    expect(report.outcomes[0]?.code).toBe('too-large');
  });

  it('is said to need unpacking in a browser that cannot open one, and a plain ride imports', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    const report = await importing(
      bytesSource('1.gpx.gz', ride),
      bytesSource('next.gpx', syntheticGpx(9)),
    );
    expect(report.outcomes.map(({ kind, code }) => [kind, code])).toStrictEqual([
      ['failed', 'compressed-unsupported'],
      ['imported', undefined],
    ]);
    expect(FAILURE_SENTENCE['compressed-unsupported']).toBe(
      'This browser can’t open a compressed file. Unpack it on your device first, then choose the file from it.',
    );
  });

  it('says what each of them is', () => {
    expect(FAILURE_SENTENCE.archive).toContain('.zip archive');
    expect(FAILURE_SENTENCE['compressed-unopened']).toBe(
      'This compressed file could not be opened. Unpack it on your device first, then choose the ' +
        'file from it. If it can’t be unpacked, it may be empty, damaged or incomplete.',
    );
    expect(FAILURE_SENTENCE['compressed-twice']).toContain('compressed twice');
    expect(FAILURE_SENTENCE['opens-too-large']).toContain('larger than this app can import');
  });
});

describe('a small file that opens to a large one', () => {
  /**
   * ⚠️ A `DecompressionStream` as the Compression Standard has it and a browser
   * does: **all** that one piece opens to is put in the queue at once, before
   * the reader sees any of it. Node's own holds back inside a piece, so over it
   * the size of a piece would make no difference here and every difference in
   * the app. Counts what is handed in and what is let out, read or not.
   */
  function likeABrowser(told: (out: number) => void = () => undefined): {
    out: number;
    in: number;
  } {
    const count = { out: 0, in: 0 };
    vi.stubGlobal(
      'DecompressionStream',
      class {
        readonly readable: ReadableStream<Uint8Array>;
        readonly writable: WritableStream<Uint8Array>;
        constructor() {
          const inflater = createGunzip();
          const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
            start(controller) {
              inflater.on('data', (opened: Buffer) => {
                count.out += opened.length;
                told(count.out);
                // What is let out after the reader has gone is counted, and lost.
                try {
                  controller.enqueue(new Uint8Array(opened));
                } catch {
                  inflater.destroy();
                }
              });
            },
            async transform(piece) {
              count.in += piece.length;
              await new Promise<void>((resolve, reject) => {
                inflater.write(piece, (error) => {
                  if (error) reject(error);
                  else resolve();
                });
              });
            },
          });
          this.readable = readable;
          this.writable = writable;
        }
      },
    );
    return count;
  }

  it('is stopped at the limit, while it is read', async () => {
    const limit = 16 * 2 ** 20;
    // Two hundred megabytes of nothing, in some two hundred kilobytes.
    const bomb = gz(new Uint8Array(200 * 2 ** 20));
    expect(bomb.length).toBeLessThan(256 * 1024);
    const count = likeABrowser();
    await expect(openedBytes(bomb, undefined, limit)).rejects.toMatchObject({
      code: 'opens-too-large',
    });
    expect(count.out).toBeGreaterThan(limit);
    // One piece past it and no more. In figures, and not in pieces of whatever size.
    expect(count.out).toBeLessThan(limit + 5 * 2 ** 20);
    expect(count.in).toBeLessThan(24 * 1024);
  });

  it('is stopped while it is opened when the rider cancels, and is not called a failure', async () => {
    const stop = new AbortController();
    const count = likeABrowser((out) => {
      if (out > 8 * 2 ** 20) stop.abort();
    });
    const report = await importing(
      { signal: stop.signal },
      bytesSource('bomb.fit.gz', gz(new Uint8Array(100 * 2 ** 20))),
      bytesSource('next.gpx', syntheticGpx(9)),
    );
    expect(report.outcomes.map(({ kind, reason }) => [kind, reason])).toStrictEqual([
      ['cancelled', 'cancelled while this file was being read; nothing was written for it'],
      ['cancelled', 'cancelled before this file was reached; nothing was written for it'],
    ]);
    expect(count.out).toBeLessThan(17 * 2 ** 20);
    const rides = await harness.read(async (store) => store.listActivitySummaries(ATHLETE_A));
    expect(rides).toStrictEqual([]);
  });

  it('gives the page a turn, so that a press of Cancel can come between', async () => {
    // One millisecond for each look at the clock, and a stream that never waits:
    // with no turn for the page, no timer runs before the end.
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1));
    let pieces = 0;
    vi.stubGlobal(
      'DecompressionStream',
      class extends TransformStream<Uint8Array, Uint8Array> {
        constructor() {
          super({
            transform(piece, controller) {
              pieces += 1;
              controller.enqueue(piece);
            },
          });
        }
      },
    );
    const bytes = new Uint8Array(4 * 2 ** 20);
    bytes.set([0x1f, 0x8b]);
    const stop = new AbortController();
    setTimeout(() => {
      stop.abort();
    }, 0);
    await expect(openedBytes(bytes, stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(pieces).toBeGreaterThan(0);
    expect(pieces).toBeLessThan(512);
  });

  it('opens whole when it is under the limit, over the same stream', async () => {
    const bytes = corpusBytes('nominal-ride.gpx');
    const count = likeABrowser();
    expect(await openedBytes(gz(bytes), undefined, bytes.length)).toStrictEqual(bytes);
    expect(count.out).toBe(bytes.length);
  });

  it('is held to the largest file either importer reads, and said so', async () => {
    const bomb = gz(new Uint8Array(MAXIMUM_IMPORT_FILE_BYTES + 1));
    const report = await importing(bytesSource('bomb.fit.gz', bomb));
    expect(report.outcomes[0]).toMatchObject({ kind: 'failed', code: 'opens-too-large' });
  });

  it('opens one of exactly the limit', async () => {
    const bytes = utf8('a'.repeat(50_000));
    expect(await openedBytes(gz(bytes), undefined, 50_000)).toStrictEqual(bytes);
    await expect(openedBytes(gz(bytes), undefined, 49_999)).rejects.toMatchObject({
      code: 'opens-too-large',
    });
  });
});

describe('nameInside', () => {
  it.each([
    ['ride.fit.gz', 'ride.fit'],
    ['a/b.GPX.GZ', 'a/b.GPX'],
    ['ride.fit', 'ride.fit'],
    ['my.gz.fit', 'my.gz.fit'],
  ])('%s is %s', (name, inside) => {
    expect(nameInside(name)).toBe(inside);
  });
});
