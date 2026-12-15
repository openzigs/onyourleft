// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A built-in preset route's file**, and the one reader of it — #4335,
 * [ADR 0112](../../../../../docs/adr/0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md).
 *
 * Per preset, one plain JSON file under `data/` (D-2.1), in a format of its
 * own, modelled on the circuit file (`circuits/circuit-file.ts`): its points
 * (latitude, longitude, height), point to point or closing on itself within
 * `LOOP_CLOSURE_METRES` for a loop; its stable id, the route's real name
 * (D-9.2), its length and whether it is a loop; the chooser's group (D-10.4);
 * its trainer segments, each a start and an end distance along the same line
 * and never a second copy of the points (D-3.2); where its heights came from
 * (D-7.2); and the licence it is offered under, inside the file (ADR 0064
 * D-3.2, ODbL §4.2 b). **No OSM identifier, no street name, no address, no
 * owner, no route id and no device time** — and {@link parsePresetFile}
 * refuses any key it does not name, so one cannot be added by accident and
 * ship.
 *
 * The files are written by `tools/presets/author-preset.ts`, which a
 * developer runs by hand outside CI (D-7.1). This module reads them: it is
 * handed the parsed JSON and answers a checked {@link PresetFile}, or throws a
 * {@link PresetFileError} that **names the field and the constraint and never
 * the value** (ADR 0004 D, D-9.4): a preset's values are coordinates.
 */

import { distanceBetween, LOOP_CLOSURE_METRES, type GeographicPosition } from '@onyourleft/domain';

import { CIRCUIT_HEIGHTS_DATASET, CIRCUIT_LICENCE } from '../circuits/circuit-file';

/** What the file says it is. */
export const PRESET_FILE_FORMAT = 'onyourleft-preset';

/** The one version of the format there is. */
export const PRESET_FILE_VERSION = 1;

/**
 * The licence every preset file carries, field for field: the circuits' own
 * (ADR 0064 D-3.2, which D-4 applies to presets unchanged). The archive a
 * preset was drawn through is the file's own `licence.through`.
 */
export const PRESET_LICENCE = CIRCUIT_LICENCE;

/** The one height source a preset may name: USGS 3DEP, never Copernicus (D-7.2, D-7.3). */
export const PRESET_HEIGHTS_DATASET = CIRCUIT_HEIGHTS_DATASET;

/**
 * The chooser's two groups, in the order it lists them: flat or rolling
 * first, then climbs (D-10.4, the owner's ruling of 2026-12-13).
 */
export const PRESET_GROUPS = ['flat-or-rolling', 'climb'] as const;
export type PresetGroup = (typeof PRESET_GROUPS)[number];

/** The shortest and longest a preset may be: Central Park's ~10 km loop to a ~60 km road, with room. */
export const PRESET_SHORTEST_METRES = 1000;
export const PRESET_LONGEST_METRES = 200_000;

/** The shortest a trainer segment may be. */
export const PRESET_SEGMENT_SHORTEST_METRES = 500;

/** The widest gap between two points the authoring script leaves. */
export const PRESET_MOST_STEP_METRES = 50;

/** How far the stated length may be from the length the points measure. */
export const PRESET_LENGTH_TOLERANCE_METRES = 25;

/** A preset's or a segment's id: lowercase; a preset's is its file's name. */
const ID_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;

/**
 * A preset's or a segment's name: the road's name in common use (D-9.2), so
 * letters, digits, spaces and a road's punctuation ("Tunnel of Trees, M-119"),
 * and since #4336 the brackets round which way up it goes ("Mount Diablo
 * (South Gate)").
 */
const NAME_PATTERN = /^[\p{Lu}0-9][\p{L}0-9 ,.'’()-]{1,59}$/u;

/** One point: latitude and longitude in degrees, height in metres. */
export type PresetPoint = readonly [latitude: number, longitude: number, height: number];

/** A trainer segment: a named stretch of the same line, by distance along it (D-3.2). */
export interface PresetSegment {
  readonly id: string;
  readonly name: string;
  readonly startMetres: number;
  readonly endMetres: number;
}

export interface PresetFile {
  readonly format: typeof PRESET_FILE_FORMAT;
  readonly version: typeof PRESET_FILE_VERSION;
  readonly id: string;
  readonly name: string;
  readonly group: PresetGroup;
  readonly loop: boolean;
  /** Along the ground; for a loop, the last point back to the first included. */
  readonly lengthMetres: number;
  readonly heights: { readonly dataset: string; readonly resolutionMetres: number };
  readonly licence: typeof PRESET_LICENCE & { readonly through: string };
  readonly segments: readonly PresetSegment[];
  readonly points: readonly PresetPoint[];
}

/** A preset file that is not one. The message names the field and the constraint, never the value. */
export class PresetFileError extends Error {
  constructor(
    readonly field: string,
    constraint: string,
  ) {
    super(`preset file: ${field} ${constraint}`);
    this.name = 'PresetFileError';
  }
}

type Json = Readonly<Record<string, unknown>>;

function object(value: unknown, field: string, keys: readonly string[]): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new PresetFileError(field, 'must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      // The key is the file's, not a value from it: naming it is the diagnostic.
      throw new PresetFileError(
        field,
        `holds a key the format does not have (${key.slice(0, 40)})`,
      );
    }
  }
  for (const key of keys) {
    if (!(key in value)) {
      throw new PresetFileError(field === 'file' ? key : `${field}.${key}`, 'is missing');
    }
  }
  return value as Json;
}

function finite(value: unknown, field: string, lowest: number, highest: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new PresetFileError(field, 'must be a finite number');
  }
  if (value < lowest || value > highest) {
    throw new PresetFileError(field, `must be between ${String(lowest)} and ${String(highest)}`);
  }
  return value;
}

function exactly(value: unknown, field: string, expected: string | number): void {
  if (value !== expected) throw new PresetFileError(field, `must be ${JSON.stringify(expected)}`);
}

function text(value: unknown, field: string, pattern: RegExp, rule: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new PresetFileError(field, rule);
  }
  return value;
}

function position(point: PresetPoint): GeographicPosition {
  return { latitude: point[0], longitude: point[1] } as GeographicPosition;
}

/**
 * The distance along the line at each point, from `0` at the first. The last
 * entry is the open length; a loop's closing step is {@link presetLength}'s.
 */
export function distancesAlong(points: readonly PresetPoint[]): readonly number[] {
  const along: number[] = [0];
  for (let at = 1; at < points.length; at += 1) {
    along.push(
      (along[at - 1] as number) +
        distanceBetween(
          position(points[at - 1] as PresetPoint),
          position(points[at] as PresetPoint),
        ),
    );
  }
  return along;
}

/** The length of a preset's points: every step, and for a loop the last point back to the first. */
export function presetLength(points: readonly PresetPoint[], loop: boolean): number {
  const open = distancesAlong(points).at(-1) ?? 0;
  if (!loop || points.length < 2) return open;
  return (
    open +
    distanceBetween(position(points.at(-1) as PresetPoint), position(points[0] as PresetPoint))
  );
}

function segmentsOf(value: unknown, lengthMetres: number): PresetSegment[] {
  if (!Array.isArray(value)) throw new PresetFileError('segments', 'must be a list');
  const seen = new Set<string>();
  return (value as unknown[]).map((raw, at) => {
    const field = `segments[${String(at)}]`;
    const segment = object(raw, field, ['id', 'name', 'startMetres', 'endMetres']);
    const id = text(
      segment.id,
      `${field}.id`,
      ID_PATTERN,
      'must be 2 to 32 lowercase letters, digits and hyphens',
    );
    if (seen.has(id))
      throw new PresetFileError(`${field}.id`, 'must differ from every other segment’s');
    seen.add(id);
    const name = text(
      segment.name,
      `${field}.name`,
      NAME_PATTERN,
      'must be a name of 2 to 60 letters, digits, spaces and a road’s punctuation',
    );
    // A segment outside the line is refused (#4335): it starts on it, ends on
    // it, and is a stretch of it, not a point.
    const startMetres = finite(segment.startMetres, `${field}.startMetres`, 0, lengthMetres);
    const endMetres = finite(segment.endMetres, `${field}.endMetres`, 0, lengthMetres);
    if (endMetres - startMetres < PRESET_SEGMENT_SHORTEST_METRES) {
      throw new PresetFileError(
        field,
        `must end at least ${String(PRESET_SEGMENT_SHORTEST_METRES)} metres after it starts`,
      );
    }
    return { id, name, startMetres, endMetres };
  });
}

/**
 * The file, checked. `expectedId` is the file's name without `.json`, which
 * must be its `id`.
 *
 * @throws {PresetFileError} for every way the file can fail to be a preset.
 */
export function parsePresetFile(value: unknown, expectedId?: string): PresetFile {
  const file = object(value, 'file', [
    'format',
    'version',
    'id',
    'name',
    'group',
    'loop',
    'lengthMetres',
    'heights',
    'licence',
    'segments',
    'points',
  ]);
  exactly(file.format, 'format', PRESET_FILE_FORMAT);
  exactly(file.version, 'version', PRESET_FILE_VERSION);
  const id = text(
    file.id,
    'id',
    ID_PATTERN,
    'must be 2 to 32 lowercase letters, digits and hyphens',
  );
  if (expectedId !== undefined && id !== expectedId) {
    throw new PresetFileError('id', 'must be the file’s own name');
  }
  const name = text(
    file.name,
    'name',
    NAME_PATTERN,
    'must be a name of 2 to 60 letters, digits, spaces and a road’s punctuation',
  );
  if (!PRESET_GROUPS.includes(file.group as PresetGroup)) {
    throw new PresetFileError('group', `must be one of ${PRESET_GROUPS.join(', ')}`);
  }
  const group = file.group as PresetGroup;
  if (typeof file.loop !== 'boolean') throw new PresetFileError('loop', 'must be true or false');
  const loop = file.loop;

  const heights = object(file.heights, 'heights', ['dataset', 'resolutionMetres']);
  exactly(heights.dataset, 'heights.dataset', PRESET_HEIGHTS_DATASET);
  const resolutionMetres = finite(heights.resolutionMetres, 'heights.resolutionMetres', 0.1, 30);

  const licence = object(file.licence, 'licence', [...Object.keys(PRESET_LICENCE), 'through']);
  for (const [key, expected] of Object.entries(PRESET_LICENCE)) {
    exactly(licence[key], `licence.${key}`, expected);
  }
  const through = text(
    licence.through,
    'licence.through',
    /^https:\/\/[^\s]+\.pmtiles$/,
    'must be the https: URL of the archive it was drawn through',
  );

  if (!Array.isArray(file.points) || file.points.length < 2) {
    throw new PresetFileError('points', 'must be a list of at least two points');
  }
  const points: PresetPoint[] = (file.points as unknown[]).map((raw, at) => {
    const field = `points[${String(at)}]`;
    if (!Array.isArray(raw) || raw.length !== 3) {
      throw new PresetFileError(field, 'must be [latitude, longitude, height]');
    }
    return [
      finite(raw[0], `${field} latitude`, -90, 90),
      finite(raw[1], `${field} longitude`, -180, 180),
      finite(raw[2], `${field} height`, -500, 9000),
    ] as const;
  });
  for (let at = 1; at < points.length; at += 1) {
    const step = distanceBetween(
      position(points[at - 1] as PresetPoint),
      position(points[at] as PresetPoint),
    );
    if (step > PRESET_MOST_STEP_METRES) {
      throw new PresetFileError(
        `points[${String(at)}]`,
        `must be within ${String(PRESET_MOST_STEP_METRES)} metres of the point before it`,
      );
    }
  }
  if (
    loop &&
    distanceBetween(position(points.at(-1) as PresetPoint), position(points[0] as PresetPoint)) >
      LOOP_CLOSURE_METRES
  ) {
    throw new PresetFileError(
      'points',
      `must close: the last must be within ${String(LOOP_CLOSURE_METRES)} metres of the first`,
    );
  }

  const lengthMetres = finite(
    file.lengthMetres,
    'lengthMetres',
    PRESET_SHORTEST_METRES,
    PRESET_LONGEST_METRES,
  );
  if (Math.abs(presetLength(points, loop) - lengthMetres) > PRESET_LENGTH_TOLERANCE_METRES) {
    throw new PresetFileError(
      'lengthMetres',
      `must be within ${String(PRESET_LENGTH_TOLERANCE_METRES)} metres of the length its points measure`,
    );
  }
  const segments = segmentsOf(file.segments, lengthMetres);

  return {
    format: PRESET_FILE_FORMAT,
    version: PRESET_FILE_VERSION,
    id,
    name,
    group,
    loop,
    lengthMetres,
    heights: { dataset: PRESET_HEIGHTS_DATASET, resolutionMetres },
    licence: { ...PRESET_LICENCE, through },
    segments,
    points,
  };
}
