// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The country file (#5122, ADR 0130 D-4), from real files: what an address in
 * it answers, and every file that is not used. The addresses are the
 * documentation ranges, and the countries beside them made up.
 */

import { execFileSync } from 'node:child_process';
import {
  appendFile,
  mkdtemp,
  mkdir,
  open,
  rename,
  rm,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  COUNTRY_FILE_LIMITS,
  createCountryFile,
  type CountryFileLimits,
  type CountryFileReport,
} from './country-file.ts';

// The real one, until a case changes what the next file opened does.
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, open: vi.fn(real.open) };
});

/** The next file opened, changed by `change` before it is handed over. */
async function nextOpened(change: (handle: FileHandle) => void): Promise<void> {
  const { open: real } =
    await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  vi.mocked(open).mockImplementationOnce(async (...given) => {
    const handle = await real(...given);
    change(handle);
    return handle;
  });
}

const FILE = `10.0.0.0,10.255.255.255,ZZ
192.0.2.0,192.0.2.127,GB
192.0.2.128,192.0.2.255,ZZ
198.51.100.0,198.51.100.255,NL
203.0.113.0,203.0.113.255,PT
2001:db8::,2001:db8:0:0:7fff:ffff:ffff:ffff,IE
2001:db8:0:0:8000::,2001:db8:0:0:ffff:ffff:ffff:ffff,FR
2001:db8:1::,2001:db8:1:ffff:ffff:ffff:ffff:ffff,ES
fc00::,fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff,IT
`;

let directory: string;
let path: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'oyl-countries-'));
  path = join(directory, 'countries.csv');
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function read(content?: string | Uint8Array, limits?: Partial<CountryFileLimits>) {
  if (content !== undefined) await writeFile(path, content);
  const reports: CountryFileReport[] = [];
  const file = createCountryFile({
    path,
    report: (report) => reports.push(report),
    limits: { ...COUNTRY_FILE_LIMITS, ...limits },
  });
  await file.refresh();
  return { ...file, reports };
}

describe('the country of an address (#5122, ADR 0130 D-4)', () => {
  it.each([
    ['as it is', FILE],
    ['with no last line’s end', FILE.trimEnd()],
    ['with carriage returns', FILE.replaceAll('\n', '\r\n')],
    ['packed', gzipSync(FILE)],
  ])('is the one of the range it is in, read from the file %s', async (_how, content) => {
    const { countryOf, reports } = await read(content);
    expect(reports).toEqual([{ state: 'read', rows: 9 }]);
    const answers = Object.fromEntries(
      [
        '192.0.1.255',
        '192.0.2.0',
        '192.0.2.127',
        '192.0.2.128',
        '192.0.3.0',
        '198.51.100.9',
        '203.0.113.255',
        '203.0.114.0',
        '255.255.255.255',
        '0.0.0.0',
        '2001:db8::1',
        '2001:db8::7fff:ffff:ffff:ffff',
        '2001:db8:0:0:8000::',
        '2001:DB8:1:2::3',
        '2001:db8:2::',
        '::',
      ].map((address) => [address, countryOf(address)]),
    );
    expect(answers).toEqual({
      '192.0.1.255': undefined,
      '192.0.2.0': 'GB',
      '192.0.2.127': 'GB',
      '192.0.2.128': undefined,
      '192.0.3.0': undefined,
      '198.51.100.9': 'NL',
      '203.0.113.255': 'PT',
      '203.0.114.0': undefined,
      '255.255.255.255': undefined,
      '0.0.0.0': undefined,
      '2001:db8::1': 'IE',
      '2001:db8::7fff:ffff:ffff:ffff': 'IE',
      '2001:db8:0:0:8000::': 'FR',
      '2001:DB8:1:2::3': 'ES',
      '2001:db8:2::': undefined,
      '::': undefined,
    });
  });

  it('is an IPv4 address’s own when it is written as IPv6, in either spelling', async () => {
    const { countryOf } = await read(FILE);
    expect(countryOf('::ffff:198.51.100.9')).toBe('NL');
    expect(countryOf('::ffff:c633:6409')).toBe('NL');
    expect(countryOf('::c633:6409')).toBeUndefined();
  });

  it('is none for a private address, whatever the file says of it, and for what is no address', async () => {
    const { countryOf } = await read(FILE.replace('10.255.255.255,ZZ', '10.255.255.255,GB'));
    for (const address of [
      '10.1.2.3',
      '::ffff:10.1.2.3',
      'fd00::1',
      '127.0.0.1',
      '::1',
      '',
      'GB',
      '192.0.2',
      '192.0.2.256',
      'fe80::1%en0',
      '2001:db8::1::2',
    ]) {
      expect(countryOf(address), address).toBeUndefined();
    }
  });

  it('holds many ranges, and finds the first and the last of them', async () => {
    const block = (at: number): string => `${String((at >> 8) + 11)}.${String(at & 255)}`;
    const many = Array.from(
      { length: 5_000 },
      (_, at) => `${block(at)}.0.0,${block(at)}.127.255,${at % 2 === 0 ? 'GB' : 'NL'}`,
    );
    const { countryOf, reports } = await read(many.join('\n'));
    expect(reports).toEqual([{ state: 'read', rows: 5_000 }]);
    expect([0, 1, 1023, 1024, 4_998, 4_999].map((at) => countryOf(`${block(at)}.3.4`))).toEqual([
      'GB',
      'NL',
      'NL',
      'GB',
      'GB',
      'NL',
    ]);
    expect(countryOf(`${block(77)}.128.0`)).toBeUndefined();
  });
});

describe('a file is used whole or not at all', () => {
  it('with no file, answers none and says so once', async () => {
    const { countryOf, refresh, reports } = await read();
    await refresh();
    expect(countryOf('192.0.2.1')).toBeUndefined();
    expect(reports).toEqual([{ state: 'none' }]);
  });

  it.each([
    ['not_a_row', '192.0.2.0,192.0.2.255,gb'],
    ['not_a_row', '192.0.2.0,192.0.2.255,GBR'],
    ['not_a_row', '192.0.2.0,192.0.2.255,"GB"'],
    ['not_a_row', '192.0.2.0,192.0.2.255'],
    ['not_a_row', '192.0.2.0,192.0.2.255,GB,Leeds'],
    ['not_a_row', '192.0.2.0,192.0.2.256,GB'],
    ['not_a_row', '192.0.2.0,2001:db8::1,GB'],
    ['not_a_row', 'first,last,GB'],
    ['not_a_row', '\n192.0.2.0,192.0.2.255,GB'],
    ['not_a_row', 'x'.repeat(200)],
    ['out_of_order', '192.0.2.255,192.0.2.0,GB'],
    ['out_of_order', '198.51.100.0,198.51.100.9,GB\n192.0.2.0,192.0.2.255,NL'],
    ['out_of_order', '192.0.2.0,192.0.2.9,GB\n192.0.2.9,192.0.2.255,NL'],
    ['out_of_order', '2001:db8::,2001:db8::9,GB\n2001:db8::9,2001:db8::ffff,NL'],
    ['empty', ''],
    ['unreadable', Buffer.concat([gzipSync(FILE).subarray(0, 60)])],
  ] as const)('refuses one that is %s: %j', async (problem, content) => {
    const good = typeof content === 'string' ? `1.1.1.0,1.1.1.255,AU\n${content}` : content;
    const { countryOf, reports } = await read(content === '' ? content : good);
    expect(reports).toEqual([{ state: 'refused', problem }]);
    // The row before the wrong one is not used either.
    expect(countryOf('1.1.1.1')).toBeUndefined();
  });

  it('refuses one over a limit: packed, as it unpacks, and by its rows; and takes one at them', async () => {
    const packed = gzipSync(FILE);
    const refused = (problem: string) => [{ state: 'refused', problem }];
    expect((await read(packed, { packedBytes: packed.length - 1 })).reports).toEqual(
      refused('too_large'),
    );
    expect((await read(packed, { bytes: FILE.length - 1 })).reports).toEqual(refused('too_large'));
    expect((await read(FILE, { bytes: FILE.length - 1 })).reports).toEqual(refused('too_large'));
    expect((await read(FILE, { rows: 8 })).reports).toEqual(refused('too_many_rows'));
    for (const content of [packed, FILE]) {
      const at = { packedBytes: packed.length, bytes: FILE.length, rows: 9 };
      expect((await read(content, at)).reports).toEqual([{ state: 'read', rows: 9 }]);
    }
  });

  it('holds no line that never ends until it has read its limit: the first piece of one is enough', async () => {
    const endless = gzipSync('1'.repeat(1024 * 1024));
    const { reports } = await read(endless, { bytes: 512 * 1024 });
    expect(reports).toEqual([{ state: 'refused', problem: 'not_a_row' }]);
  });

  it('refuses a folder in its place, and a pipe, which it does not wait for', async () => {
    await mkdir(path);
    expect((await read()).reports).toEqual([{ state: 'refused', problem: 'not_a_file' }]);
    await rm(path, { recursive: true });
    execFileSync('mkfifo', [path]);
    expect((await read()).reports).toEqual([{ state: 'refused', problem: 'not_a_file' }]);
  });

  /** `then` done once the file has been checked, before it is read. */
  const onceChecked = (then: () => Promise<void>): Promise<void> =>
    nextOpened((handle) => {
      const stat = handle.stat.bind(handle);
      vi.spyOn(handle, 'stat').mockImplementation(async () => {
        const found = await stat();
        await then();
        return found;
      });
    });

  it('reads the file it checked, whatever is put in its place meanwhile', async () => {
    await writeFile(`${path}.new`, `not a row\n${FILE}`);
    await onceChecked(() => rename(`${path}.new`, path));
    const { refresh, reports, countryOf } = await read(FILE, { bytes: FILE.length });
    expect(reports).toEqual([{ state: 'read', rows: 9 }]);
    expect(countryOf('192.0.2.1')).toBe('GB');
    // And the one put there is the next look's, held to the same limit.
    await refresh();
    expect(reports[1]).toEqual({ state: 'refused', problem: 'too_large' });
  });

  it.each([
    ['as it is', FILE],
    ['packed', gzipSync(FILE)],
  ])('reads no more than it checked of a file that grows, %s', async (_how, content) => {
    await onceChecked(() => appendFile(path, 'x'.repeat(4096)));
    expect((await read(content)).reports).toEqual([{ state: 'read', rows: 9 }]);
  });

  /** The next file opened read up to its 40th byte, and no further. */
  const nextStopsMidway = (content: Uint8Array): Promise<void> =>
    nextOpened((handle) => {
      vi.spyOn(handle, 'createReadStream').mockImplementation(
        () =>
          Readable.from(
            (function* () {
              yield content.subarray(0, 40);
              throw Object.assign(new Error('EIO'), { code: 'EIO' });
            })(),
          ) as unknown as ReturnType<typeof handle.createReadStream>,
      );
    });

  it.each([
    ['as it is', Buffer.from(FILE)],
    ['packed', gzipSync(FILE)],
  ])(
    'reads one again at each look whose reading failed midway, %s, and says so once',
    async (_how, content) => {
      await nextStopsMidway(content);
      const { refresh, reports, countryOf } = await read(content);
      expect(reports).toEqual([{ state: 'refused', problem: 'unreadable' }]);
      await nextStopsMidway(content);
      await refresh();
      expect(reports).toHaveLength(1);
      expect(countryOf('192.0.2.1')).toBeUndefined();
      await refresh();
      expect(reports.slice(1)).toEqual([{ state: 'read', rows: 9 }]);
      expect(countryOf('192.0.2.1')).toBe('GB');
    },
  );

  it.each([
    ['not a list', Buffer.from('not a row\n')],
    ['not a whole archive', gzipSync(FILE).subarray(0, 60)],
  ])('does not read one again that was read and is %s', async (_what, content) => {
    const { refresh, reports } = await read(content);
    const reading = vi.fn();
    await nextOpened((handle) => vi.spyOn(handle, 'read').mockImplementation(reading));
    await refresh();
    expect(reading).not.toHaveBeenCalled();
    expect(reports).toHaveLength(1);
  });

  it('says again that it cannot be read, when it was read, refused or gone in between', async () => {
    const { refresh, reports } = await read(FILE);
    const denied = () => {
      vi.mocked(open).mockRejectedValueOnce(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
      return refresh();
    };
    await denied();
    await refresh();
    await denied();
    await writeFile(path, 'not a row\n');
    await refresh();
    await denied();
    await rm(path);
    await refresh();
    await denied();
    const unreadable = { state: 'refused', problem: 'unreadable' };
    expect(reports.slice(1)).toEqual([
      unreadable,
      { state: 'read', rows: 9 },
      unreadable,
      { state: 'refused', problem: 'not_a_row' },
      unreadable,
      { state: 'none' },
      unreadable,
    ]);
  });

  it('says that a newer file could not be used only where there is one', async () => {
    const { countryOf, refresh, use } = await read('192.0.2.0,192.0.2.255,GB\n');
    const denied = () => {
      vi.mocked(open).mockRejectedValueOnce(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
      return refresh();
    };
    const put = async (content: string): Promise<void> => {
      await writeFile(`${path}.new`, content);
      await rename(`${path}.new`, path);
    };
    await denied();
    expect(use(), 'the one in use').toBe('unseen');
    await nextStopsMidway(Buffer.from('192.0.2.0,192.0.2.255,GB\n'));
    await refresh();
    expect(use(), 'the one in use, not read through').toBe('unseen');
    await put('192.0.2.0,192.0.2.255,NL\n');
    await denied();
    expect(use(), 'a newer one that may not be opened').toBe('older');
    await refresh();
    expect([use(), countryOf('192.0.2.1')]).toEqual(['newest', 'NL']);
    await put(FILE);
    await nextStopsMidway(Buffer.from(FILE));
    await refresh();
    expect([use(), countryOf('192.0.2.1')], 'a newer one not read through').toEqual([
      'older',
      'NL',
    ]);
    await put('not a row\n');
    await refresh();
    await nextOpened((handle) => vi.spyOn(handle, 'stat').mockRejectedValue(new Error('EIO')));
    await refresh();
    expect(use(), 'one refused before, and nothing known since').toBe('older');
  });

  it.each([
    ['opened', 'EACCES'],
    ['opened', 'EIO'],
    ['looked at', 'EIO'],
  ])(
    'keeps the one it has when the file cannot be %s (%s), says so once, and takes it up again after',
    async (what, code) => {
      const { countryOf, refresh, reports, use } = await read('192.0.2.0,192.0.2.255,GB\n');
      expect(use()).toBe('newest');
      const failure = Object.assign(new Error(code), { code });
      for (let each = 0; each < 2; each += 1) {
        if (what === 'opened') vi.mocked(open).mockRejectedValueOnce(failure);
        else {
          await nextOpened((handle) => {
            vi.spyOn(handle, 'stat').mockRejectedValue(failure);
          });
        }
        await refresh();
        expect(countryOf('192.0.2.1')).toBe('GB');
        expect(use()).toBe('unseen');
      }
      expect(reports).toEqual([
        { state: 'read', rows: 1 },
        { state: 'refused', problem: 'unreadable' },
      ]);
      await refresh();
      expect(use()).toBe('newest');
      expect(reports).toHaveLength(3);
    },
  );

  it('leaves no file open that it opened', async () => {
    const opened: FileHandle[] = [];
    const keep = () => nextOpened((handle) => opened.push(handle));
    await keep();
    const { refresh } = await read(FILE);
    await keep();
    await refresh();
    await writeFile(path, gzipSync('not a row'.repeat(50)));
    await keep();
    await refresh();
    expect(opened.map(({ fd }) => fd)).toEqual([-1, -1, -1]);
  });

  it('takes the next file put in its place, keeps the one it has when that is no good, and forgets it when it is taken away', async () => {
    const { countryOf, refresh, reports, use } = await read('192.0.2.0,192.0.2.255,GB\n');
    const put = async (content: string): Promise<void> => {
      await writeFile(`${path}.new`, content);
      await rename(`${path}.new`, path);
      await refresh();
    };
    await refresh();
    expect(reports).toHaveLength(1);
    await put('192.0.2.0,192.0.2.255,NL\n');
    expect(countryOf('192.0.2.1')).toBe('NL');
    expect(use()).toBe('newest');
    await put('192.0.2.0,192.0.2.255,NL\nnot a row\n');
    await refresh();
    expect(countryOf('192.0.2.1')).toBe('NL');
    expect(use()).toBe('older');
    await rm(path);
    await refresh();
    expect(countryOf('192.0.2.1')).toBeUndefined();
    expect(use()).toBe('none');
    expect(reports).toEqual([
      { state: 'read', rows: 1 },
      { state: 'read', rows: 1 },
      { state: 'refused', problem: 'not_a_row' },
      { state: 'none' },
    ]);
  });
});
