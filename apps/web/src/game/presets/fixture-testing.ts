// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Synthetic fixture presets** — #4335, ADR 0112 D-6.4 (ADR 0064 D-6.4's
 * rule): every test that draws or screenshots a ride on a preset rides one of
 * these, never a shipped file, so no drawn test is a Produced Work of a real
 * road. Built from arithmetic, as `route-fixtures-testing.ts` builds its
 * routes: neither line follows any road, and each is a file the real reader
 * (`preset-file.ts` §`parsePresetFile`) accepts.
 *
 * ⚠️ **A `-testing.ts` file, which `check-wiring.mjs` §`isTestSupport` reads as
 * test support rather than product code.** Nothing that ships imports it.
 */

import { FIXTURE_LATITUDE } from '../route-fixtures-testing';
import {
  PRESET_FILE_FORMAT,
  PRESET_FILE_VERSION,
  PRESET_HEIGHTS_DATASET,
  PRESET_LICENCE,
  presetLength,
  type PresetPoint,
} from './preset-file';

const METRES_PER_DEGREE_LATITUDE = 111_320;
const LONGITUDE = -0.12;
const THROUGH = 'https://tiles.openzigs.com/basemap-us-oyl-20261031.pmtiles';

function round(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

/** A point-to-point climb's length, and its segment's start and end. */
export const FIXTURE_CLIMB_METRES = 2_000;
export const FIXTURE_SEGMENT_START_METRES = 600;
export const FIXTURE_SEGMENT_END_METRES = 1_400;

/** The climb's height at `along` metres: 100 m at the bottom, a steady 5 %. */
export function fixtureClimbHeight(along: number): number {
  return 100 + along * 0.05;
}

function climbPoints(): PresetPoint[] {
  const points: PresetPoint[] = [];
  for (let along = 0; along <= FIXTURE_CLIMB_METRES; along += 20) {
    points.push([
      round(FIXTURE_LATITUDE + along / METRES_PER_DEGREE_LATITUDE, 6),
      LONGITUDE,
      round(fixtureClimbHeight(along), 1),
    ]);
  }
  return points;
}

/** A loop of radius `radius` metres round a centre east of the climb, flat but for a ripple. */
function loopPoints(radius: number): PresetPoint[] {
  const points: PresetPoint[] = [];
  const perLongitude = METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const steps = 90;
  for (let at = 0; at < steps; at += 1) {
    const angle = (at / steps) * 2 * Math.PI;
    points.push([
      round(FIXTURE_LATITUDE + (radius * Math.sin(angle)) / METRES_PER_DEGREE_LATITUDE, 6),
      round(LONGITUDE + 0.02 + (radius * Math.cos(angle)) / perLongitude, 6),
      round(20 + 2 * Math.sin(angle * 3), 1),
    ]);
  }
  return points;
}

/** The raw JSON of a preset file, as `JSON.parse` would hand it over. */
export type RawPresetFile = Record<string, unknown>;

function file(
  id: string,
  name: string,
  group: string,
  loop: boolean,
  points: PresetPoint[],
  segments: readonly Record<string, unknown>[],
): RawPresetFile {
  return {
    format: PRESET_FILE_FORMAT,
    version: PRESET_FILE_VERSION,
    id,
    name,
    group,
    loop,
    lengthMetres: Math.round(presetLength(points, loop)),
    heights: { dataset: PRESET_HEIGHTS_DATASET, resolutionMetres: 1 },
    licence: { ...PRESET_LICENCE, through: THROUGH },
    segments,
    points,
  };
}

/** A synthetic climb, point to point, with one trainer segment. A fresh object each call. */
export function fixtureClimbFile(id = 'fixture-climb', name = 'Fixture Climb'): RawPresetFile {
  return file(id, name, 'climb', false, climbPoints(), [
    {
      id: 'middle',
      name: 'Middle Ramp',
      startMetres: FIXTURE_SEGMENT_START_METRES,
      endMetres: FIXTURE_SEGMENT_END_METRES,
    },
  ]);
}

/** A synthetic flat loop with no segment. A fresh object each call. */
export function fixtureLoopFile(
  id = 'fixture-loop',
  name = 'Fixture Loop',
  radius = 200,
): RawPresetFile {
  return file(id, name, 'flat-or-rolling', true, loopPoints(radius), []);
}
