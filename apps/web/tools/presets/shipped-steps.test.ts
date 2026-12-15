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
import { writtenHeights } from './author-preset';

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

/** The height `metres` along, between the points either side of it; clamped at the ends. */
function heightAt(heights: readonly number[], along: readonly number[], metres: number): number {
  const after = along.findIndex((distance) => distance >= metres);
  if (after < 0) return heights.at(-1) as number;
  if (after === 0) return heights[0] as number;
  const span = (along[after] as number) - (along[after - 1] as number);
  const t = (metres - (along[after - 1] as number)) / span;
  return (heights[after - 1] as number) * (1 - t) + (heights[after] as number) * t;
}

/** The steepest grade over any 100 m from `from` metres on, in steps of 5 m. */
function steepestHundred(heights: readonly number[], along: readonly number[], from = 0): number {
  let steepest = -Infinity;
  for (let metres = from; metres + 100 <= (along.at(-1) as number); metres += 5) {
    steepest = Math.max(
      steepest,
      (heightAt(heights, along, metres + 100) - heightAt(heights, along, metres)) / 100,
    );
  }
  return steepest;
}

/**
 * Each step's grade, up or down, as the trainer rides it — over at least the
 * 10 m grid — and how far it is off the grade of the 100 m round its middle
 * (that 100 m clipped to the line). Measured here, from the heights alone, and
 * not by `artefacts.ts`: these are the numbers the ceilings below bound.
 */
function stepMeasures(
  heights: readonly number[],
  along: readonly number[],
): { readonly steepest: number; readonly furthestOff: number } {
  const first = along[0] as number;
  const last = along.at(-1) as number;
  let steepest = 0;
  let furthestOff = 0;
  for (let k = 1; k < heights.length; k += 1) {
    const length = (along[k] as number) - (along[k - 1] as number);
    const grade = ((heights[k] as number) - (heights[k - 1] as number)) / Math.max(length, 10);
    const middle = ((along[k] as number) + (along[k - 1] as number)) / 2;
    const from = Math.max(first, middle - 50);
    const to = Math.min(last, middle + 50);
    const round =
      to - from < 10
        ? 0
        : (heightAt(heights, along, to) - heightAt(heights, along, from)) / (to - from);
    steepest = Math.max(steepest, Math.abs(grade));
    furthestOff = Math.max(furthestOff, Math.abs(grade - round));
  }
  return { steepest, furthestOff };
}

/**
 * Each route's ceilings, written down: the steepest single step, up or down,
 * and the furthest a step may be off the 100 m round it, each a little over
 * what the route's file has after the artefact pass of #4404. A change to the
 * pass or the data that lets a step back over one moves a number here, which
 * a reviewer has to approve. A real wall keeps its height: the ceilings are
 * per route, not derived from the pass's rule.
 */
const CEILINGS: Readonly<
  Record<string, { readonly step: number; readonly off: number; readonly why: string }>
> = {
  'brasstown-bald': { step: 0.24, off: 0.1, why: 'its real wall, 23.4 %; untouched by the pass' },
  'central-park': { step: 0.08, off: 0.04, why: 'a park drive: 7.0 %, 3.4 off' },
  'chuckanut-drive': {
    step: 0.15,
    off: 0.12,
    why: '14.7 % at 28.8 km; 11.2 off',
  },
  'hurricane-ridge': {
    step: 0.22,
    off: 0.12,
    why: '21.8 % at 23.9 km, where a long repaired stretch meets the road; 12.0 off',
  },
  'kancamagus-highway': { step: 0.09, off: 0.06, why: '8.8 %; 5.5 off' },
  'mount-blue-sky': { step: 0.13, off: 0.11, why: '12.3 %; 10.4 off' },
  'mount-diablo': {
    step: 0.18,
    off: 0.08,
    why: 'its real final pitch, 17.2 %; untouched by the pass',
  },
  'mount-lemmon': { step: 0.13, off: 0.08, why: '12.9 %; 7.0 off' },
  'natchez-trace-parkway': { step: 0.12, off: 0.11, why: '11.1 %; 10.2 off' },
  'tunnel-of-trees': { step: 0.12, off: 0.07, why: '11.2 %; 6.0 off; untouched by the pass' },
};

/** Model artefacts put on a route's heights: a 4 m spike, a 4 m dip and a hump two steps up and two down. */
function withArtefacts(heights: readonly number[]): number[] {
  const out = [...heights];
  const quarter = Math.floor(out.length / 4);
  const raise = (at: number, by: number): void => {
    out[at] = (out[at] as number) + by;
  };
  raise(quarter, 4);
  raise(2 * quarter, -4);
  [2, 4, 2].forEach((by, at) => {
    raise(3 * quarter + at, by);
  });
  return out;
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

  it('has written-down ceilings for exactly the ten', () => {
    expect(Object.keys(CEILINGS).sort()).toStrictEqual(IDS);
  });

  it.each(IDS)('%s: no single step is over the route’s written-down ceilings', (id) => {
    const { heights, along } = read(id);
    const { steepest, furthestOff } = stepMeasures(heights, along);
    const ceiling = CEILINGS[id];
    expect(steepest, 'the steepest single step').toBeLessThanOrEqual(ceiling?.step ?? 0);
    expect(furthestOff, 'the step furthest off its 100 m').toBeLessThanOrEqual(ceiling?.off ?? 0);
  });

  it.each(IDS)(
    '%s: a spike, a dip and a hump put on its heights are written back under its ceilings',
    (id) => {
      const { heights, along } = read(id);
      const spoilt = withArtefacts(heights);
      const ceiling = CEILINGS[id];
      // Each one alone is over every route's ceiling on the steepest step…
      expect(stepMeasures(spoilt, along).steepest).toBeGreaterThan(ceiling?.step ?? 0);
      // …and what the authoring script would write is back under both.
      const written = writtenHeights(spoilt, along).heights;
      const { steepest, furthestOff } = stepMeasures(written, along);
      expect(steepest, 'the steepest single step').toBeLessThanOrEqual(ceiling?.step ?? 0);
      expect(furthestOff, 'the step furthest off its 100 m').toBeLessThanOrEqual(ceiling?.off ?? 0);
    },
  );

  it.each(IDS)('%s: no step, up or down, is an artefact by the rule', (id) => {
    const { heights, along } = read(id);
    // A real crest or wall may stay more than ARTEFACT_EXCESS off the 100 m
    // round it (#4334); a step that is an artefact by the rule — over that
    // bound, and coming back to the road's grade within 200 m or leaving the
    // grade on both sides — may not.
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
