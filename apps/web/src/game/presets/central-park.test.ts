// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Central Park loop's shipped file, read the way the game reads it —
 * #4343, ADR 0112. Only its shape, its licence fields, its length and its
 * place in the chooser are read, as D-6.4 allows: nothing here draws or
 * screenshots a ride on it, so this file makes no Produced Work of it.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { distanceBetween, LOOP_CLOSURE_METRES, type GeographicPosition } from '@onyourleft/domain';

import { firstPreset } from '../StageChooser';
import {
  parsePresetFile,
  PRESET_HEIGHTS_DATASET,
  PRESET_LICENCE,
  presetLength,
} from './preset-file';
import { loadBuiltInPresets, SUGGESTED_FIRST_PRESET } from './presets';

const FILE = join(dirname(fileURLToPath(import.meta.url)), 'data', 'central-park.json');
const file = parsePresetFile(JSON.parse(readFileSync(FILE, 'utf8')), 'central-park');

function position(point: readonly number[] | undefined): GeographicPosition {
  if (point === undefined) throw new Error('no point');
  return { latitude: point[0], longitude: point[1] } as GeographicPosition;
}

describe('the Central Park loop — #4343', () => {
  it('is the suggested first ride, by its real name, among the flat or rolling routes', () => {
    expect(file.id).toBe(SUGGESTED_FIRST_PRESET);
    expect(file.name).toBe('Central Park loop');
    expect(file.group).toBe('flat-or-rolling');
  });

  it('is a loop that closes on itself, with no trainer segment', () => {
    expect(file.loop).toBe(true);
    expect(file.segments).toStrictEqual([]);
    expect(
      distanceBetween(position(file.points[0]), position(file.points.at(-1))),
    ).toBeLessThanOrEqual(LOOP_CLOSURE_METRES);
  });

  it('is the full drive loop: about 9.8 km, as its points measure', () => {
    expect(file.lengthMetres).toBeGreaterThan(9500);
    expect(file.lengthMetres).toBeLessThan(10_100);
    expect(Math.abs(presetLength(file.points, true) - file.lengthMetres)).toBeLessThan(1);
  });

  it('carries the licence inside, and its heights from USGS 3DEP with their resolution', () => {
    expect(file.licence).toStrictEqual({ ...PRESET_LICENCE, through: file.licence.through });
    expect(file.heights.dataset).toBe(PRESET_HEIGHTS_DATASET);
    expect(file.heights.resolutionMetres).toBeGreaterThan(0);
  });

  it('is offered first, and marked suggested, to a rider with no route of their own', async () => {
    const cards = await loadBuiltInPresets();
    expect(cards[0]?.route.id).toBe('preset:central-park');
    expect(cards[0]?.suggested).toBe(true);
    expect(cards.filter((card) => card.suggested)).toHaveLength(1);
    // The card the chooser and the game screen choose first where the rider has no route.
    expect(firstPreset(cards)?.id).toBe('preset:central-park');
  });
});
