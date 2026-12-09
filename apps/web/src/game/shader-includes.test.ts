// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every chunk a shader under `game/` includes is one three still has — #4060.
 *
 * three resolves `#include <name>` against its `ShaderChunk` when it builds a
 * program, and a name it no longer has is a program that never compiles: three
 * 0.187 removed `cube_uv_reflection_fragment`, the realistic water's
 * `ShaderMaterial` included it, and only the nightly browser shards noticed
 * (#4051). The same name in an `onBeforeCompile` hook's `.replace('#include
 * <name>', …)` fails quieter still: the replace finds nothing and the hook's
 * change is silently dropped. This reads every product source under `game/` as
 * text, so it holds every `ShaderMaterial` and every hook, built or not, in the
 * required gate.
 *
 * What it cannot say: that a hook's chunk is still in the program it patches
 * (three may move a chunk between programs and keep its name), or that the
 * GLSL compiles. Those are the browser cases'.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const GAME = fileURLToPath(new URL('./', import.meta.url));

/**
 * The names `#include` resolves against: the keys of three's `ShaderChunk`,
 * read as text — the seam admits one importer of three, so it is not imported.
 */
function threeChunks(): ReadonlySet<string> {
  const source = readFileSync(
    fileURLToPath(
      new URL('../../node_modules/three/src/renderers/shaders/ShaderChunk.js', import.meta.url),
    ),
    'utf8',
  );
  const object = /export const ShaderChunk = \{([\s\S]*?)\n\};/.exec(source);
  if (object?.[1] === undefined) throw new Error('three has no ShaderChunk object');
  return new Set([...object[1].matchAll(/^\s*(\w+)\s*:/gm)].map((found) => found[1] ?? ''));
}

/** Every product source under `game/`. Its tests are left out: they name chunks to assert on. */
function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Each `#include` in each source, as `file: name`, and how many `#include`s it has in all. */
function includes(): { readonly named: readonly string[]; readonly written: number } {
  const named: string[] = [];
  let written = 0;
  for (const file of sources(GAME)) {
    const text = readFileSync(file, 'utf8');
    written += text.split('#include').length - 1;
    for (const found of text.matchAll(/#include\s+<([\w./]+)>/g)) {
      named.push(`${relative(GAME, file)}: ${found[1] ?? ''}`);
    }
  }
  return { named, written };
}

describe('the chunks a shader under game/ includes — #4060', () => {
  const chunks = threeChunks();
  const { named, written } = includes();

  it('reads three’s chunk names, and the one three 0.187 removed is not among them', () => {
    expect(chunks.size).toBeGreaterThan(100);
    expect(chunks).toContain('common');
    expect(chunks).toContain('begin_vertex');
    expect(chunks).not.toContain('cube_uv_reflection_fragment');
  });

  it('names a chunk three has in every #include', () => {
    // Non-vacuity: the realistic and stylised worlds' materials are found.
    expect(named.length).toBeGreaterThan(100);
    const missing = named.filter(
      (include) => !chunks.has(include.slice(include.indexOf(': ') + 2)),
    );
    expect(missing).toEqual([]);
  });

  it('writes every #include as a literal name this can read', () => {
    // A name built at run time (`#include <${chunk}>`) would pass the case
    // above unread; it is refused here instead.
    expect(named.length).toBe(written);
  });
});
