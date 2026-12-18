// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The entry chunk has a ceiling — held at build time, #4147.
 *
 * #674 (PR #868) took the entry chunk from 333 kB to 136 kB gzip by loading
 * every view but Home on demand, and `entry-graph.ts` holds the views out of
 * it. Nothing held its size: the ports `main.tsx` built for those views pulled
 * their code back in, the chunk grew past 200 kB gzip, every test stayed green,
 * and the only symptom was a number in the build log that nobody reads. So the
 * build reads it, and fails when the entry chunk passes
 * {@link ENTRY_CHUNK_GZIP_CEILING}.
 *
 * ## What is measured
 *
 * The entry chunk alone, as written, gzipped by Node's zlib at its default
 * level: the chunk #868 measured, which is the code a phone must parse and
 * compile before Home paints. Vite prints its own gzip figure for the same
 * file, from a different compressor, and it reads about 1% higher than this
 * one (128.19 kB against 126.92 kB on the tree #4147 left), so a build this
 * passes can print a figure a little over the ceiling. The number in the
 * failure is this file's.
 *
 * ## What it does not measure
 *
 * The chunks the entry imports statically. Moving code out of the entry into a
 * chunk it imports statically lowers this number and the rider waits just as
 * long; `entry-graph.ts` §`staticGraph` is what tells them apart, and a change
 * made to pass this check should be measured there too.
 */

import { gzipSync } from 'node:zlib';

import type { Plugin } from 'vite';

/**
 * The most the entry chunk may weigh, gzipped, in bytes: #4147's target of
 * 140 kB, the size #868 reached plus room for what Home has gained since.
 */
export const ENTRY_CHUNK_GZIP_CEILING = 140_000;

/** One chunk of the written bundle, as far as this rule reads it. */
export interface WrittenChunk {
  readonly fileName: string;
  readonly isEntry: boolean;
  readonly code: string;
}

/** The bytes `code` takes gzipped, the way this rule measures it. */
export function gzipBytes(code: string): number {
  return gzipSync(code).length;
}

/** What is wrong with the entry chunk's size, one sentence a problem; empty when nothing is. */
export function entryChunkTooLarge(
  chunks: readonly WrittenChunk[],
  ceiling: number = ENTRY_CHUNK_GZIP_CEILING,
): string[] {
  const entries = chunks.filter((chunk) => chunk.isEntry);
  if (entries.length === 0) {
    return ['the build has no entry chunk, so there is nothing to measure'];
  }
  return entries.flatMap((chunk) => {
    const bytes = gzipBytes(chunk.code);
    return bytes > ceiling
      ? [
          `${chunk.fileName} is ${bytes.toLocaleString('en')} B gzip, over the ` +
            `${ceiling.toLocaleString('en')} B ceiling by ${(bytes - ceiling).toLocaleString('en')} B`,
        ]
      : [];
  });
}

/**
 * The plugin. In `writeBundle`, so it reads the chunk as it is written, after
 * every plugin that rewrites one has run.
 */
export function entryChunkCeiling(ceiling: number = ENTRY_CHUNK_GZIP_CEILING): Plugin {
  return {
    name: 'oyl-entry-chunk-ceiling',
    apply: 'build',
    enforce: 'post',
    writeBundle(_options, bundle) {
      const chunks: WrittenChunk[] = Object.values(bundle).flatMap((output) =>
        output.type === 'chunk'
          ? [{ fileName: output.fileName, isEntry: output.isEntry, code: output.code }]
          : [],
      );
      const problems = entryChunkTooLarge(chunks, ceiling);
      if (problems.length > 0) {
        this.error(
          `oyl-entry-chunk-ceiling: the entry chunk is over its ceiling (#4147).\n  - ` +
            `${problems.join('\n  - ')}\nWhat the first screen does not need belongs behind an ` +
            `import(): a view in a group under src/shell/lazy/, and a port only a view reads in ` +
            `src/late-ports.ts. Measure the entry's static graph as well (entry-graph.ts).`,
        );
      }
    },
  };
}
