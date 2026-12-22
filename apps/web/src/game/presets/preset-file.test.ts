// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The preset file's reader — #4335, ADR 0112 D-2.1 and D-9.4: every refusal
 * the issue names (a missing licence block, heights not from USGS 3DEP, a
 * segment outside the line, a non-finite point, an OSM id field), and that an
 * error names the field and the constraint and never the value.
 *
 * Over the synthetic fixtures (`fixture-testing.ts`), never a shipped file.
 */

import { describe, expect, it } from 'vitest';

import {
  FIXTURE_CLIMB_METRES,
  fixtureClimbFile,
  fixtureLoopFile,
  type RawPresetFile,
} from './fixture-testing';
import {
  parsePresetFile,
  PRESET_FILE_FORMAT,
  PRESET_FILE_VERSION,
  PresetFileError,
  presetLength,
  type PresetPoint,
} from './preset-file';

/** The refusal `parsePresetFile` throws for `raw`, or a failure if it throws none. */
function refusal(raw: unknown, expectedId?: string): PresetFileError {
  try {
    parsePresetFile(raw, expectedId);
  } catch (error) {
    expect(error).toBeInstanceOf(PresetFileError);
    return error as PresetFileError;
  }
  throw new Error('the file was read');
}

function points(raw: RawPresetFile): PresetPoint[] {
  return raw.points as PresetPoint[];
}

describe('parsePresetFile — #4335', () => {
  it('reads a point-to-point fixture with its segment, and a closed loop', () => {
    const climb = parsePresetFile(fixtureClimbFile(), 'fixture-climb');
    expect(climb.format).toBe(PRESET_FILE_FORMAT);
    expect(climb.version).toBe(PRESET_FILE_VERSION);
    expect(climb.group).toBe('climb');
    expect(climb.loop).toBe(false);
    expect(Math.abs(climb.lengthMetres - FIXTURE_CLIMB_METRES)).toBeLessThan(10);
    expect(climb.segments).toStrictEqual([
      { id: 'middle', name: 'Middle Ramp', startMetres: 600, endMetres: 1400 },
    ]);
    const loop = parsePresetFile(fixtureLoopFile());
    expect(loop.loop).toBe(true);
    expect(loop.group).toBe('flat-or-rolling');
    // A loop's length includes the closing step back to the first point.
    expect(loop.lengthMetres).toBe(Math.round(presetLength(loop.points, true)));
    expect(loop.lengthMetres).toBeGreaterThan(presetLength(loop.points, false));
  });

  it('takes a road’s real name, its punctuation included (D-9.2)', () => {
    const named = parsePresetFile({ ...fixtureClimbFile(), name: 'Tunnel of Trees, M-119' });
    expect(named.name).toBe('Tunnel of Trees, M-119');
    // #4336: and the brackets round the side a climb goes up.
    const side = parsePresetFile({ ...fixtureClimbFile(), name: 'Mount Diablo (South Gate)' });
    expect(side.name).toBe('Mount Diablo (South Gate)');
  });

  it('refuses a file with no licence block', () => {
    const raw = fixtureClimbFile();
    delete raw.licence;
    const error = refusal(raw);
    expect(error.field).toBe('licence');
    expect(error.message).toBe('preset file: licence is missing');
  });

  it('refuses a licence block that is not the ODbL’s, field for field', () => {
    const raw = fixtureClimbFile();
    raw.licence = { ...(raw.licence as object), id: 'CC-BY-4.0' };
    expect(refusal(raw).field).toBe('licence.id');
  });

  it('refuses heights that are not from USGS 3DEP (D-7.3: never Copernicus)', () => {
    const raw = fixtureClimbFile();
    raw.heights = { dataset: 'Copernicus GLO-30', resolutionMetres: 30 };
    const error = refusal(raw);
    expect(error.field).toBe('heights.dataset');
    expect(error.message).toBe('preset file: heights.dataset must be "USGS 3DEP"');
  });

  it('refuses a segment that ends past the end of the line', () => {
    const raw = fixtureClimbFile();
    raw.segments = [{ id: 'past', name: 'Past The Top', startMetres: 1000, endMetres: 99_000 }];
    const error = refusal(raw);
    expect(error.field).toBe('segments[0].endMetres');
    expect(error.message).toContain('must be between 0 and');
  });

  it('refuses a segment that starts before the line, and one that is backwards', () => {
    const raw = fixtureClimbFile();
    raw.segments = [{ id: 'early', name: 'Too Early', startMetres: -10, endMetres: 900 }];
    expect(refusal(raw).field).toBe('segments[0].startMetres');
    raw.segments = [{ id: 'back', name: 'Backwards', startMetres: 1400, endMetres: 600 }];
    expect(refusal(raw).field).toBe('segments[0]');
  });

  it('refuses two segments with one id', () => {
    const raw = fixtureClimbFile();
    const segment = { id: 'twice', name: 'Twice', startMetres: 100, endMetres: 900 };
    raw.segments = [segment, { ...segment }];
    expect(refusal(raw).field).toBe('segments[1].id');
  });

  it('refuses a non-finite point, naming the point and never its value', () => {
    const raw = fixtureClimbFile();
    const line = points(raw);
    line[3] = [Number.NaN, line[3]?.[1] ?? 0, 100];
    const error = refusal(raw);
    expect(error.field).toBe('points[3] latitude');
    expect(error.message).toBe('preset file: points[3] latitude must be a finite number');
    line[3] = [51.5, Number.POSITIVE_INFINITY, 100];
    expect(refusal(raw).field).toBe('points[3] longitude');
  });

  it('refuses an OSM id field, at the top or in a segment: no key the format does not name', () => {
    const raw = { ...fixtureClimbFile(), osmId: 123_456_789 };
    const error = refusal(raw);
    expect(error.field).toBe('file');
    expect(error.message).toBe('preset file: file holds a key the format does not have (osmId)');
    const inSegment = fixtureClimbFile();
    inSegment.segments = [
      { id: 'middle', name: 'Middle', startMetres: 600, endMetres: 1400, osm_way: 42 },
    ];
    expect(refusal(inSegment).field).toBe('segments[0]');
  });

  it('refuses a point too far from the one before it, and never says where either is', () => {
    const raw = fixtureClimbFile();
    const line = points(raw);
    const moved = [(line[5]?.[0] ?? 0) + 0.01, line[5]?.[1] ?? 0, 100] as const;
    line[5] = moved;
    const error = refusal(raw);
    expect(error.field).toBe('points[5]');
    // ADR 0004 D: the message names the field and the constraint, never a coordinate.
    expect(error.message).not.toContain(String(moved[0]));
    expect(error.message).not.toMatch(/\d+\.\d{3,}/);
  });

  it('refuses a loop whose ends do not meet', () => {
    const raw = fixtureClimbFile();
    raw.loop = true;
    expect(refusal(raw).field).toBe('points');
  });

  it('refuses a stated length its points do not measure', () => {
    const raw = fixtureClimbFile();
    raw.lengthMetres = (raw.lengthMetres as number) + 100;
    expect(refusal(raw).field).toBe('lengthMetres');
  });

  it('refuses a group the chooser does not have, and a loop that is not a boolean', () => {
    expect(refusal({ ...fixtureClimbFile(), group: 'gravel' }).field).toBe('group');
    expect(refusal({ ...fixtureClimbFile(), loop: 'no' }).field).toBe('loop');
  });

  it('refuses another format, another version, and an id that is not the file’s name', () => {
    expect(refusal({ ...fixtureClimbFile(), format: 'onyourleft-circuit' }).field).toBe('format');
    expect(refusal({ ...fixtureClimbFile(), version: 2 }).field).toBe('version');
    expect(refusal(fixtureClimbFile(), 'another-name').field).toBe('id');
    expect(refusal([]).field).toBe('file');
  });
});
