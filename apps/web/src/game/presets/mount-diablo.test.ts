// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Mount Diablo's shipped file, read the way the game reads it — #4336,
 * ADR 0112. Only its shape, its licence fields, its length, its heights'
 * source and its group are read, as D-6.4 allows: nothing here draws or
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

const FILE = join(dirname(fileURLToPath(import.meta.url)), 'data', 'mount-diablo.json');
const file = parsePresetFile(JSON.parse(readFileSync(FILE, 'utf8')), 'mount-diablo');

describe('Mount Diablo (South Gate) — #4336', () => {
  it('is named for the road, with the side it climbs, among the climbs', () => {
    expect(file.name).toBe('Mount Diablo (South Gate)');
    expect(file.group).toBe('climb');
  });

  it('runs one way, from the foot to the summit, with no trainer segment', () => {
    expect(file.loop).toBe(false);
    expect(file.segments).toStrictEqual([]);
    const first = file.points[0]?.[2] ?? Number.NaN;
    const last = file.points.at(-1)?.[2] ?? Number.NaN;
    // The whole climb: about 990 m up, start to summit.
    expect(last - first).toBeGreaterThan(900);
    expect(Math.max(...file.points.map((point) => point[2]))).toBe(last);
  });

  it('is the full climb: about 18 km, as its points measure', () => {
    expect(file.lengthMetres).toBeGreaterThan(17_000);
    expect(file.lengthMetres).toBeLessThan(19_000);
    expect(Math.abs(presetLength(file.points, false) - file.lengthMetres)).toBeLessThan(1);
  });

  it('carries the licence inside, and its heights from USGS 3DEP with their resolution', () => {
    expect(file.licence).toStrictEqual({ ...PRESET_LICENCE, through: file.licence.through });
    expect(file.heights.dataset).toBe(PRESET_HEIGHTS_DATASET);
    expect(file.heights.resolutionMetres).toBeGreaterThan(0);
  });

  it('is offered in the chooser among the climbs, and is not the suggested first ride', async () => {
    const cards = await loadBuiltInPresets();
    const card = cards.find((each) => each.route.id === 'preset:mount-diablo');
    expect(card?.group).toBe('climb');
    expect(card?.suggested).toBe(false);
    expect(card?.route.name).toBe('Mount Diablo (South Gate)');
  });
});
