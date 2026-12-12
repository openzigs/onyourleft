// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  ENTRY_CHUNK_GZIP_CEILING,
  entryChunkCeiling,
  entryChunkTooLarge,
  gzipBytes,
  type WrittenChunk,
} from './entry-size';

/** Code that gzip cannot shrink, so its gzipped size is about its length. */
function incompressible(bytes: number): string {
  return randomBytes(Math.ceil(bytes / 2))
    .toString('hex')
    .slice(0, bytes);
}

function chunk(fileName: string, code: string, isEntry = false): WrittenChunk {
  return { fileName, isEntry, code };
}

describe('the entry chunk ceiling — #4147', () => {
  it('is the 140 kB #4147 set', () => {
    expect(ENTRY_CHUNK_GZIP_CEILING).toBe(140_000);
  });

  it('passes an entry chunk at or under the ceiling', () => {
    const code = 'export const home = 1;\n'.repeat(200);
    expect(entryChunkTooLarge([chunk('assets/index.js', code, true)], gzipBytes(code))).toEqual([]);
  });

  it('fails an entry chunk one byte over, naming the file, its size and the ceiling', () => {
    const code = incompressible(4000);
    const bytes = gzipBytes(code);
    expect(entryChunkTooLarge([chunk('assets/index-abc.js', code, true)], bytes - 1)).toEqual([
      `assets/index-abc.js is ${bytes.toLocaleString('en')} B gzip, over the ${(bytes - 1).toLocaleString('en')} B ceiling by 1 B`,
    ]);
  });

  it('measures the entry chunk alone, not a lazily loaded chunk however large', () => {
    const large = incompressible(8000);
    const small = 'export const home = 1;';
    const chunks = [chunk('assets/index.js', small, true), chunk('assets/late-ports.js', large)];
    expect(entryChunkTooLarge(chunks, 1000)).toEqual([]);
    // The control: the same code made part of the entry is over.
    expect(entryChunkTooLarge([chunk('assets/index.js', small + large, true)], 1000)).toHaveLength(
      1,
    );
  });

  it('refuses a build with no entry chunk rather than passing it', () => {
    expect(entryChunkTooLarge([chunk('assets/late-ports.js', 'x')])).toEqual([
      'the build has no entry chunk, so there is nothing to measure',
    ]);
  });

  it('fails the build from the plugin, after the bundle is written', () => {
    const plugin = entryChunkCeiling(100);
    const errors: string[] = [];
    const writeBundle = plugin.writeBundle as (
      this: { error: (message: string) => never },
      options: unknown,
      bundle: Record<string, unknown>,
    ) => void;
    const context = {
      error: (message: string): never => {
        errors.push(message);
        throw new Error(message);
      },
    };
    const bundle = {
      'assets/index.js': {
        type: 'chunk',
        fileName: 'assets/index.js',
        isEntry: true,
        code: incompressible(200),
      },
      'assets/index.css': { type: 'asset', fileName: 'assets/index.css', source: '' },
    };
    expect(() => {
      writeBundle.call(context, {}, bundle);
    }).toThrow('oyl-entry-chunk-ceiling');
    expect(errors[0]).toContain('assets/index.js is');
    expect(plugin.apply).toBe('build');

    // And a written bundle under the ceiling raises nothing.
    expect(() => {
      writeBundle.call(
        context,
        {},
        {
          'assets/index.js': {
            type: 'chunk',
            fileName: 'assets/index.js',
            isEntry: true,
            code: '',
          },
        },
      );
    }).not.toThrow();
  });
});
