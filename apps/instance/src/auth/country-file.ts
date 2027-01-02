// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The country of an internet address, from a file on the instance's own
 * disk** (#5122, ADR 0130 D-4): the address is looked up in memory and sent to
 * nobody. With no file, or one that cannot be read, every answer is
 * `undefined`, which a sign-in record keeps as `unknown`.
 *
 * The file is a CSV of `first address,last address,country`, as it is or
 * packed with gzip: what DB-IP's *IP to Country Lite* is (CC BY 4.0, whose
 * credit the page that shows a country carries). Nothing here fetches one.
 *
 * ⚠️ **It is untrusted input.** The bytes are counted as they are unpacked,
 * every row is held to one shape and to come after the one before it, and a
 * file is used whole or not at all: one wrong row, and what was held before
 * stays. A country is two capital letters and nothing else, so the worst a
 * hostile file can do is to name a wrong one.
 *
 * ⚠️ No problem here quotes a row: an operator may have put any file there.
 */

import { constants, type Stats } from 'node:fs';
import { open, stat, type FileHandle } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';

import { ipv4Octets, ipv6Groups, isLocalAddress } from '../history/address.ts';
import type { CountryOf } from './sign-in-origin.ts';

export interface CountryFileLimits {
  /** The file, packed. */
  readonly packedBytes: number;
  /** The same as text, counted as it is unpacked. */
  readonly bytes: number;
  readonly rows: number;
}

/** ADR 0130 D-4's. December 2026's file was 4.5 MB packed, 31 MB as text and 711,243 rows. */
export const COUNTRY_FILE_LIMITS: CountryFileLimits = {
  packedBytes: 16 * 1024 * 1024,
  bytes: 128 * 1024 * 1024,
  rows: 2_000_000,
};

/** Why a file is not used, in the words the log keeps. */
export const COUNTRY_FILE_PROBLEMS = [
  'not_a_file',
  'unreadable',
  'too_large',
  'too_many_rows',
  'not_a_row',
  'out_of_order',
  'empty',
] as const;
export type CountryFileProblem = (typeof COUNTRY_FILE_PROBLEMS)[number];

class CountryFileError extends Error {
  override readonly name = 'CountryFileError';
  readonly problem: CountryFileProblem;
  constructor(problem: CountryFileProblem) {
    super(problem);
    this.problem = problem;
  }
}

/** Two addresses of 45 characters, a country, two commas and a line's end. */
const LONGEST_ROW = 96;
const ROW = /^([0-9A-Fa-f:.]{2,45}),([0-9A-Fa-f:.]{2,45}),([A-Z]{2})\r?$/;
/** What the file says of an address in no country: a private one, say. */
const NO_COUNTRY = 'ZZ';

/** An address as 32-bit words: one for IPv4, four for IPv6, the highest first. */
type Words = readonly number[];

function wordsOf(address: string): Words | undefined {
  const octets = ipv4Octets(address);
  if (octets !== undefined) {
    const [a = 0, b = 0, c = 0, d = 0] = octets;
    return [((a << 24) | (b << 16) | (c << 8) | d) >>> 0];
  }
  const groups = address.includes(':') ? ipv6Groups(address) : undefined;
  if (groups === undefined) return undefined;
  const word = (at: number): number => (((groups[at] ?? 0) << 16) | (groups[at + 1] ?? 0)) >>> 0;
  return [word(0), word(2), word(4), word(6)];
}

/** An IPv4 address written as IPv6 (`::ffff:a.b.c.d`, or its two groups) is that IPv4 address. */
const unwrapped = (words: Words): Words =>
  words.length === 4 && words[0] === 0 && words[1] === 0 && words[2] === 0xffff
    ? words.slice(3)
    : words;

/** The ranges of one family, in typed arrays: as objects, 700,000 rows would be hundreds of megabytes. */
class Ranges {
  readonly #width: number;
  #firsts: Uint32Array;
  #lasts: Uint32Array;
  #countries: Uint16Array;
  count = 0;

  constructor(width: number) {
    this.#width = width;
    this.#firsts = new Uint32Array(1024 * width);
    this.#lasts = new Uint32Array(1024 * width);
    this.#countries = new Uint16Array(1024);
  }

  /** Below, at or above zero as row `at` of `side` is before, at or after `words`: all of them compared. */
  #compared(side: Uint32Array, at: number, words: Words): number {
    for (let word = 0; word < this.#width; word += 1) {
      const held = side[at * this.#width + word] ?? 0;
      const asked = words[word] ?? 0;
      if (held !== asked) return held < asked ? -1 : 1;
    }
    return 0;
  }

  /** One more range, which has to begin after the one before it ends. */
  add(first: Words, last: Words, country: string): void {
    const at = this.count;
    if (at > 0 && this.#compared(this.#lasts, at - 1, first) >= 0) {
      throw new CountryFileError('out_of_order');
    }
    if (at === this.#countries.length) {
      const grown = <T extends Uint32Array | Uint16Array>(from: T, to: T): T => {
        to.set(from);
        return to;
      };
      this.#firsts = grown(this.#firsts, new Uint32Array(this.#firsts.length * 2));
      this.#lasts = grown(this.#lasts, new Uint32Array(this.#lasts.length * 2));
      this.#countries = grown(this.#countries, new Uint16Array(at * 2));
    }
    this.#firsts.set(first, at * this.#width);
    this.#lasts.set(last, at * this.#width);
    if (this.#compared(this.#lasts, at, first) < 0) throw new CountryFileError('out_of_order');
    this.#countries[at] = (country.charCodeAt(0) << 8) | country.charCodeAt(1);
    this.count += 1;
  }

  /** The country of the range `words` is in: the last that begins at or before it, if it ends at or after it. */
  find(words: Words): string | undefined {
    let low = 0;
    let high = this.count;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.#compared(this.#firsts, middle, words) <= 0) low = middle + 1;
      else high = middle;
    }
    if (low === 0 || this.#compared(this.#lasts, low - 1, words) < 0) return undefined;
    const country = this.#countries[low - 1] ?? 0;
    return String.fromCharCode(country >> 8, country & 0xff);
  }
}

interface Countries {
  readonly rows: number;
  find(address: string): string | undefined;
}

/** The whole file read, or a {@link CountryFileError}. */
async function countriesIn(
  text: AsyncIterable<Uint8Array>,
  limits: CountryFileLimits,
): Promise<Countries> {
  const four = new Ranges(1);
  const six = new Ranges(4);
  // Every byte is a character: a row with one past ASCII is no row.
  const decoder = new TextDecoder('latin1');
  let bytes = 0;
  let rest = '';
  const row = (line: string): void => {
    const [, from = '', to = '', country = ''] = ROW.exec(line) ?? [];
    const first = wordsOf(from);
    const last = wordsOf(to);
    if (first === undefined || last?.length !== first.length) {
      throw new CountryFileError('not_a_row');
    }
    if (four.count + six.count >= limits.rows) throw new CountryFileError('too_many_rows');
    (first.length === 1 ? four : six).add(first, last, country);
  };
  for await (const chunk of text) {
    bytes += chunk.length;
    if (bytes > limits.bytes) throw new CountryFileError('too_large');
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    if (rest.length > LONGEST_ROW) throw new CountryFileError('not_a_row');
    for (const line of lines) row(line);
  }
  if (rest !== '') row(rest);
  const rows = four.count + six.count;
  if (rows === 0) throw new CountryFileError('empty');
  return {
    rows,
    find: (address) => {
      const words = wordsOf(address);
      if (words === undefined) return undefined;
      const asked = unwrapped(words);
      return (asked.length === 1 ? four : six).find(asked);
    },
  };
}

/**
 * The file `handle` is open on, which held `size` bytes: no more of it is read,
 * however it grows. What is wrong with the file is a {@link CountryFileError};
 * any other error is that it could not be read through, which may pass.
 */
async function readCountries(
  handle: FileHandle,
  size: number,
  limits: CountryFileLimits,
): Promise<Countries> {
  const head = new Uint8Array(2);
  const { bytesRead } = await handle.read(head, 0, 2, 0);
  const packed = bytesRead === 2 && head[0] === 0x1f && head[1] === 0x8b;
  if (size > (packed ? limits.packedBytes : limits.bytes)) throw new CountryFileError('too_large');
  if (size === 0) throw new CountryFileError('empty');
  // The stream closes the handle when it is done, which the caller may do again.
  const file = handle.createReadStream({ start: 0, end: size - 1 });
  if (!packed) return countriesIn(file, limits);
  const text = createGunzip();
  // `pipe` carries no error over: a read that fails would leave the unpacking waiting for ever.
  let stopped = false;
  file.on('error', (error) => {
    stopped = true;
    text.destroy(error);
  });
  try {
    return await countriesIn(file.pipe(text), limits);
  } catch (error) {
    if (stopped || error instanceof CountryFileError) throw error;
    // It was read, and is no whole archive.
    throw new CountryFileError('unreadable');
  } finally {
    file.destroy();
    text.destroy();
  }
}

/** What one {@link CountryFile.refresh} found, when it found anything new. */
export type CountryFileReport =
  | { readonly state: 'read'; readonly rows: number }
  | { readonly state: 'none' }
  | { readonly state: 'refused'; readonly problem: CountryFileProblem };

/**
 * Which file is in use now: none, the newest there is, the one before a newest
 * that could not be used, or one held while the file cannot be read, with no
 * newer one known of (`unseen`).
 */
export type CountryFileUse = 'none' | 'newest' | 'older' | 'unseen';

/** Which file it is, and which version of it. */
const versionOf = ({ dev, ino, size, mtimeMs }: Stats): string =>
  [dev, ino, size, mtimeMs].join('-');

export interface CountryFile {
  readonly countryOf: CountryOf;
  readonly use: () => CountryFileUse;
  /** Read the file if it is another than the last one looked at. One at a time; it never rejects. */
  readonly refresh: () => Promise<void>;
}

export function createCountryFile(options: {
  readonly path: string;
  /** Told of every file read or refused, and of there being none, once each. */
  readonly report: (report: CountryFileReport) => void;
  /** {@link COUNTRY_FILE_LIMITS} unless a test's. */
  readonly limits?: CountryFileLimits;
}): CountryFile {
  const { path, report, limits = COUNTRY_FILE_LIMITS } = options;
  let held: Countries | undefined;
  /** The file {@link held} was read from. */
  let heldFrom: string | undefined;
  /** The file last looked at, used or refused: one refused is not read again every hour. */
  let looked: string | undefined;
  /** What {@link held} is, as the last look left it. */
  let standing: Exclude<CountryFileUse, 'none'> = 'newest';
  /** Whether the last look could not read what is there, which was said then. */
  let unread = false;
  let passing: Promise<void> | undefined;

  function refuse(problem: CountryFileProblem): void {
    standing = 'older';
    unread = false;
    report({ state: 'refused', problem });
  }

  /**
   * `file`, where it is known which it is, could not be read: what is in use
   * stays, and the next look asks again. Only another file than the one in use
   * is a newer one.
   */
  function unreadable(file: string | undefined): void {
    if (!unread) report({ state: 'refused', problem: 'unreadable' });
    unread = true;
    looked = undefined;
    if (file !== undefined) standing = file === heldFrom ? 'unseen' : 'older';
    else if (standing === 'newest') standing = 'unseen';
  }

  async function look(): Promise<void> {
    let handle: FileHandle;
    try {
      // `O_NONBLOCK`, or a named pipe in the file's place would be waited for. Windows has none.
      handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        // Which file it is can be known where it may not be read.
        unreadable(await stat(path).then(versionOf, () => undefined));
        return;
      }
      // Taken away: the operator wants no country, or has none yet.
      held = undefined;
      heldFrom = undefined;
      standing = 'newest';
      unread = false;
      if (looked !== 'none') report({ state: 'none' });
      looked = 'none';
      return;
    }
    // One handle for the check and the read: a file put in its place between the two is the next look's.
    try {
      await lookAt(handle);
    } finally {
      await handle.close().catch(() => undefined);
    }
  }

  async function lookAt(handle: FileHandle): Promise<void> {
    let file: string;
    let size: number;
    try {
      const found = await handle.stat();
      file = versionOf(found);
      if (file === looked) return;
      looked = file;
      if (!found.isFile()) {
        refuse('not_a_file');
        return;
      }
      ({ size } = found);
    } catch {
      unreadable(undefined);
      return;
    }
    try {
      const read = await readCountries(handle, size, limits);
      held = read;
      heldFrom = file;
      standing = 'newest';
      unread = false;
      report({ state: 'read', rows: read.rows });
    } catch (error) {
      if (error instanceof CountryFileError) refuse(error.problem);
      else unreadable(file);
    }
  }

  return {
    countryOf: (address) => {
      if (isLocalAddress(address)) return undefined;
      const country = held?.find(address);
      return country === NO_COUNTRY ? undefined : country;
    },
    use: () => (held === undefined ? 'none' : standing),
    refresh: () =>
      (passing ??= look().finally(() => {
        passing = undefined;
      })),
  };
}
