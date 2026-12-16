// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Who reads a ride's visibility here** (#4283, item 2 of the privacy audit).
 *
 * Sharing ONE effort makes the whole ride `public` on the instance: the device
 * sets `POST /v1/sync/records/{content}/visibility` before it sends the
 * efforts (`apps/web/src/instance/leaderboard-port.ts` §`shareRide`). That is
 * harmless only because two things read `activity_record.visibility`: the
 * leaderboard's join, which ranks the shared efforts of a public ride and
 * nothing else of it, and the rider's own export. A third reader — a feed of
 * public rides, a public profile — would publish every ride a rider shared one
 * effort from, whole.
 *
 * So this pins the readers, read off the source: a new one is a red test, and
 * the person adding it decides first whether "public" still means what the
 * share made it mean. It reads text, so it can be fooled by a reader written
 * to dodge it; it is here to catch the honest one.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SOURCE = fileURLToPath(new URL('..', import.meta.url));
const STORE = readFileSync(join(SOURCE, 'store/sql-store.ts'), 'utf8');

/** The store method a position in `sql-store.ts` lies in: the nearest method header above it. */
function methodAt(index: number): string | undefined {
  const lines = STORE.slice(0, index).split('\n').reverse();
  for (const line of lines) {
    const header = /^ {4}(\w+): (?:async )?(?:\([^)]*\)|\w+) =>/.exec(line);
    if (header !== null) return header[1];
  }
  return undefined;
}

/**
 * The `SqlStore` methods that hand out a ride's whole row, visibility included,
 * read off the interface rather than written down: a method whose answer names
 * `ActivityRecord`, or a type of this file that holds one (`Ingested`,
 * `ListedActivity`), however deeply. A new such method joins the callers' search
 * below without anybody remembering to add it.
 */
function rowReaders(): string[] {
  const start = STORE.indexOf('export interface SqlStore {');
  // Closed with a comment, so the last member ends where every other one does.
  const body = `${STORE.slice(start, STORE.indexOf('\n}\n', start))}\n  /**`;
  // The types that carry the row: `ActivityRecord`, and each interface of this file naming one.
  const carriers = new Set(['ActivityRecord']);
  const declared = [...STORE.matchAll(/^export interface (\w+)[^{]*\{([\s\S]*?)^\}/gm)];
  for (let grew = true; grew;) {
    grew = false;
    for (const [, name, fields] of declared) {
      if (name === 'SqlStore' || carriers.has(name!)) continue;
      if ([...carriers].some((type) => new RegExp(`\\b${type}\\b`).test(fields!))) {
        carriers.add(name!);
        grew = true;
      }
    }
  }
  // Each member, from its name to the next member's: its answer is what follows the last `): `.
  const members = [...body.matchAll(/^ {2}(\w+)\(([\s\S]*?)(?=^ {2}(?:\w+\(|\/\*\*|\/\/))/gm)];
  return members
    .filter(([member]) => {
      const answer = member.slice(member.lastIndexOf('): '));
      return [...carriers].some((type) => new RegExp(`\\b${type}\\b`).test(answer));
    })
    .map(([, name]) => name!)
    .sort();
}

/** Every production `.ts` file under `src/`, as a path relative to it. */
function productionFiles(directory = SOURCE): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return productionFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [relative(SOURCE, path)] : [];
  });
}

describe('who reads a ride’s visibility on the instance (#4283)', () => {
  it('reads it in SQL in the leaderboard’s join alone, and writes it in one place', () => {
    // Raw SQL: an alias of `activity_record` whose `visibility` the statement names.
    const rawReaders = [...STORE.matchAll(/activity_record as (\w+)/g)].flatMap((match) => {
      const statement = STORE.slice(
        STORE.lastIndexOf('sql', match.index),
        STORE.indexOf('`', match.index),
      );
      return new RegExp(`\\b${match[1]!}\\.visibility\\b`).test(statement)
        ? [methodAt(match.index)]
        : [];
    });
    expect(rawReaders).toEqual(['listSegmentBoard']);

    // The query builder: a chain on `activity_record` that names the column.
    const builders = [
      ...STORE.matchAll(/\.(?:selectFrom|updateTable)\('activity_record'(?: as \w+)?\)/g),
    ].flatMap((match) => {
      const chain = STORE.slice(match.index, STORE.indexOf('.execute', match.index));
      return /\bvisibility\b/.test(chain) ? [methodAt(match.index)] : [];
    });
    // A write, of the rider's own ride.
    expect(builders).toEqual(['setActivityVisibility']);
  });

  it('hands it out of the store to four modules, of which only sync reads it: the export, and the rider’s own previous value', () => {
    // The store reads that return a ride's whole row, visibility included: a
    // new one is red here first, and then searched for below with the rest.
    const readers = rowReaders();
    expect(readers).toEqual([
      'getActivityRecord',
      'ingestActivity',
      'listActivityPage',
      'listActivityRecords',
      'listRaceableActivities',
      'listRaceableOnRoute',
    ]);
    const calls = new RegExp(`\\.(?:${readers.join('|')})\\(`);
    const callers = productionFiles()
      .filter((path) => !path.startsWith('store/'))
      .filter((path) => calls.test(readFileSync(join(SOURCE, path), 'utf8')))
      .sort();
    expect(callers).toEqual([
      'analysis/jobs.ts',
      'history/history.ts',
      'segments/segments.ts',
      'sync/sync.ts',
    ]);

    const reads = Object.fromEntries(
      callers.map((path) => [
        path,
        readFileSync(join(SOURCE, path), 'utf8')
          .split('\n')
          // A property read, or a destructuring that names it.
          .filter((line) => /\.visibility\b|\{[^}]*\bvisibility\b[^}]*\}\s*=[^=>]/.test(line))
          .map((line) => line.trim()),
      ]),
    );
    expect(reads).toEqual({
      'analysis/jobs.ts': [],
      'history/history.ts': [],
      'segments/segments.ts': [
        // An effort's own visibility, read off the request body: not the ride's.
        'const { startedAt, elapsedSeconds, visibility } = fields;',
        // #4473: the rider's own list of their shared efforts, each effort's
        // own visibility off its row: not the ride's.
        'visibility: effort.visibility,',
      ],
      'sync/sync.ts': [
        // The rider's own export (`GET /v1/sync/export`): the ride, then each effort.
        "visibility: record.visibility ?? 'private',",
        'visibility: effort.visibility,',
        // The visibility route: the value asked for, off the request body, and
        // its answer of what it was before, to the rider alone.
        'const { visibility } = body;',
        "const previous = held.visibility ?? 'private';",
      ],
    });
  });
});
