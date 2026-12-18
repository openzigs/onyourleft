// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Mount Lemmon's shipped file, read the way the game reads it — #4337,
 * ADR 0112. Only its shape, its licence fields, its length, its segment and
 * its place in the chooser are read, as D-6.4 allows: nothing here draws or
 * screenshots a ride on it, so this file makes no Produced Work of it.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  parsePresetFile,
  PRESET_HEIGHTS_DATASET,
  PRESET_LICENCE,
  presetLength,
} from './preset-file';
import { loadBuiltInPresets } from './presets';

const FILE = join(dirname(fileURLToPath(import.meta.url)), 'data', 'mount-lemmon.json');
const file = parsePresetFile(JSON.parse(readFileSync(FILE, 'utf8')), 'mount-lemmon');

describe('Mount Lemmon — #4337', () => {
  it('is named for the mountain, among the climbs, one way from the foot to the top', () => {
    expect(file.name).toBe('Mount Lemmon');
    expect(file.group).toBe('climb');
    expect(file.loop).toBe(false);
    const heights = file.points.map((point) => point[2]);
    expect((heights.at(-1) ?? 0) - (heights[0] ?? 0)).toBeGreaterThan(1500);
    expect(Math.max(...heights)).toBe(heights.at(-1));
  });

  it('is the full climb: about 42 km, as its points measure', () => {
    expect(file.lengthMetres).toBeGreaterThan(40_000);
    expect(file.lengthMetres).toBeLessThan(46_000);
    expect(Math.abs(presetLength(file.points, false) - file.lengthMetres)).toBeLessThan(1);
  });

  it('has one trainer segment of 20 to 25 km from the foot of the climb, on the same line', () => {
    expect(file.segments).toHaveLength(1);
    const [segment] = file.segments;
    expect(segment?.name).toBe('To Windy Point');
    expect(segment?.startMetres).toBe(0);
    const length = (segment?.endMetres ?? 0) - (segment?.startMetres ?? 0);
    expect(length).toBeGreaterThanOrEqual(20_000);
    expect(length).toBeLessThanOrEqual(25_000);
  });

  it('carries the licence inside, and its heights from USGS 3DEP with their resolution', () => {
    expect(file.licence).toStrictEqual({ ...PRESET_LICENCE, through: file.licence.through });
    expect(file.heights.dataset).toBe(PRESET_HEIGHTS_DATASET);
    expect(file.heights.resolutionMetres).toBeGreaterThan(0);
  });

  it('is offered in the chooser among the climbs, its segment straight after it', async () => {
    const cards = await loadBuiltInPresets();
    const at = cards.findIndex((card) => card.route.id === 'preset:mount-lemmon');
    expect(cards[at]?.group).toBe('climb');
    expect(cards[at + 1]?.route.id).toBe('preset:mount-lemmon/windy-point');
    expect(cards[at + 1]?.route.name).toBe('Mount Lemmon: To Windy Point');
    expect(cards[at + 1]?.segmentOf).toBe('preset:mount-lemmon');
    const segment = file.segments[0];
    const ridden = cards[at + 1]?.route.profile.totalDistance ?? 0;
    expect(
      Math.abs(ridden - ((segment?.endMetres ?? 0) - (segment?.startMetres ?? 0))),
    ).toBeLessThan(1);
  });
});
