// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Hurricane Ridge's shipped file, read the way the game reads it — #4339,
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

const FILE = join(dirname(fileURLToPath(import.meta.url)), 'data', 'hurricane-ridge.json');
const file = parsePresetFile(JSON.parse(readFileSync(FILE, 'utf8')), 'hurricane-ridge');

describe('Hurricane Ridge — #4339', () => {
  it('is named for the ridge, among the climbs, one way from the town to the top', () => {
    expect(file.name).toBe('Hurricane Ridge');
    expect(file.group).toBe('climb');
    expect(file.loop).toBe(false);
    const heights = file.points.map((point) => point[2]);
    // From near sea level in the town to the visitor centre, about 1,570 m up.
    expect(heights[0]).toBeLessThan(100);
    expect((heights.at(-1) ?? 0) - (heights[0] ?? 0)).toBeGreaterThan(1400);
  });

  it('is the full climb from Port Angeles: about 30 km, as its points measure', () => {
    expect(file.lengthMetres).toBeGreaterThan(27_000);
    expect(file.lengthMetres).toBeLessThan(31_000);
    expect(Math.abs(presetLength(file.points, false) - file.lengthMetres)).toBeLessThan(1);
  });

  it('has one trainer segment, the park entrance to the visitor centre, on the same line', () => {
    expect(file.segments).toHaveLength(1);
    const [segment] = file.segments;
    expect(segment?.name).toBe('From the Park Entrance');
    // It ends where the line ends, at the visitor centre, and starts on the lower road.
    expect(segment?.endMetres).toBe(file.lengthMetres);
    expect(segment?.startMetres).toBeGreaterThan(5000);
    const length = (segment?.endMetres ?? 0) - (segment?.startMetres ?? 0);
    expect(length).toBeGreaterThanOrEqual(15_000);
    expect(length).toBeLessThan(file.lengthMetres - 5000);
  });

  it('carries the licence inside, and its heights from USGS 3DEP with their resolution', () => {
    expect(file.licence).toStrictEqual({ ...PRESET_LICENCE, through: file.licence.through });
    expect(file.heights.dataset).toBe(PRESET_HEIGHTS_DATASET);
    expect(file.heights.resolutionMetres).toBeGreaterThan(0);
  });

  it('is offered in the chooser among the climbs, its segment straight after it', async () => {
    const cards = await loadBuiltInPresets();
    const at = cards.findIndex((card) => card.route.id === 'preset:hurricane-ridge');
    expect(cards[at]?.group).toBe('climb');
    expect(cards[at + 1]?.route.id).toBe('preset:hurricane-ridge/park-entrance');
    expect(cards[at + 1]?.route.name).toBe('Hurricane Ridge: From the Park Entrance');
    expect(cards[at + 1]?.segmentOf).toBe('preset:hurricane-ridge');
    const segment = file.segments[0];
    const ridden = cards[at + 1]?.route.profile.totalDistance ?? 0;
    expect(
      Math.abs(ridden - ((segment?.endMetres ?? 0) - (segment?.startMetres ?? 0))),
    ).toBeLessThan(1);
  });
});
