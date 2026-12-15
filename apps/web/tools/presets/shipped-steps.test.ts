// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every shipped preset's steps, held against the artefact rule — #4404. A
 * step the elevation model made, at a bridge end, a culvert or a cut, is a
 * sudden ramp on a smart trainer in sim mode; `artefacts.ts` takes them out
 * when a file is drawn, and this reads each shipped file to see that
 * it did. Only the files' heights and the distances along them are read, as
 * ADR 0112 D-6.4 allows: nothing here draws a ride on a real road.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  distancesAlong,
  parsePresetFile,
  type PresetFile,
} from '../../src/game/presets/preset-file';
import { artefactSteps, removeArtefacts } from './artefacts';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '../../src/game/presets/data');
const IDS = readdirSync(DATA)
  .filter((name) => name.endsWith('.json'))
  .map((name) => name.replace(/\.json$/, ''))
  .sort();

function read(id: string): {
  readonly file: PresetFile;
  readonly heights: readonly number[];
  readonly along: readonly number[];
} {
  const file = parsePresetFile(JSON.parse(readFileSync(join(DATA, `${id}.json`), 'utf8')), id);
  return {
    file,
    heights: file.points.map((point) => point[2]),
    along: distancesAlong(file.points),
  };
}

/** The steepest grade over any 100 m from `from` metres on, in steps of 5 m. */
function steepestHundred(heights: readonly number[], along: readonly number[], from = 0): number {
  const at = (metres: number): number => {
    const after = along.findIndex((distance) => distance >= metres);
    if (after <= 0) return heights[Math.max(after, 0)] as number;
    const span = (along[after] as number) - (along[after - 1] as number);
    const t = (metres - (along[after - 1] as number)) / span;
    return (heights[after - 1] as number) * (1 - t) + (heights[after] as number) * t;
  };
  let steepest = -Infinity;
  for (let metres = from; metres + 100 <= (along.at(-1) as number); metres += 5) {
    steepest = Math.max(steepest, (at(metres + 100) - at(metres)) / 100);
  }
  return steepest;
}

describe('the shipped presets’ steepest single steps — #4404', () => {
  it('reads all ten presets', () => {
    expect(IDS).toStrictEqual([
      'brasstown-bald',
      'central-park',
      'chuckanut-drive',
      'hurricane-ridge',
      'kancamagus-highway',
      'mount-blue-sky',
      'mount-diablo',
      'mount-lemmon',
      'natchez-trace-parkway',
      'tunnel-of-trees',
    ]);
  });

  it.each(IDS)('%s: no step, up or down, is an artefact by the rule', (id) => {
    const { heights, along } = read(id);
    // A real crest or wall may stay more than ARTEFACT_EXCESS off the 100 m
    // round it (#4334); a step that leaves the grade on both sides may not.
    const left = artefactSteps(heights, along);
    // The message names the distance along, never a coordinate (ADR 0004 D).
    expect(
      left.map((step) => `the step ending ${(along[step] as number).toFixed(0)} m along`),
    ).toStrictEqual([]);
  });

  it.each(IDS)('%s: is what a redraw writes, a file the artefact pass leaves alone', (id) => {
    const { heights, along } = read(id);
    const out = removeArtefacts(heights, along);
    expect(out.repaired).toBe(0);
    expect(out.heights).toStrictEqual(heights);
  });

  it('keeps the real ramps: Brasstown Bald’s wall and Mount Diablo’s final pitch', () => {
    const brasstown = read('brasstown-bald');
    expect(steepestHundred(brasstown.heights, brasstown.along)).toBeGreaterThan(0.2);
    const diablo = read('mount-diablo');
    const finalKilometre = (diablo.along.at(-1) as number) - 1000;
    expect(steepestHundred(diablo.heights, diablo.along, finalKilometre)).toBeGreaterThan(0.15);
  });
});
