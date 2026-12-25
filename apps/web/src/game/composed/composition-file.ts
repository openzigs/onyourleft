// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What is planted and set out by eye beside a built-in route** — #4645: the
 * file, and the one reader of it. One JSON file a route, under `data/`, named
 * as the route's preset is; `composed-scenery.ts` stands what it says, and
 * `compositions.ts` finds the ride's.
 *
 * ## What a file says
 *
 * Rows. A row is a stretch of the route (`from` to `to`, metres along it), a
 * side, a band beside the road (`near` to `far`, metres from the road's EDGE),
 * how far apart (`every`), what grows and how tall. A piece of furniture is a
 * row with a kind in place of a plant. A stretch in `covers` is planted by
 * the file ALONE: the generated trees, shrubs, rocks and posts are left out
 * there.
 *
 * ## ⚠️ What a file must never say
 *
 * Where a path, a lake, a building or a pitch is. The ride's own map data says
 * that, on the device, and `composed-scenery.ts` keeps every plant off them;
 * a row may ask for "only beside water", and which places those are is read
 * then. So no path, lake or building is written in a file: its places are
 * distances along the preset's line, as a trainer segment's are (ADR 0112
 * D-3.2), and what each row rests on is written in it, `rests`.
 *
 * ⚠️ That is not the same as owing the map nothing. Whoever sets the rows looks
 * at pictures of the ride, which are drawn over its map, and changes rows after
 * looking. A row put in because of what such a picture showed of the map rests
 * on `pictures`, whatever else is true of it, so that they can be counted.
 * So **a composition is published under OpenStreetMap's licence, the ODbL 1.0**,
 * by the owner's ruling of 2026-12-25 (ADR 0118, *Amendments*; `docs/odbl.md`),
 * and carries it with its credit, `licence`: a file without them is refused.
 * This program stays under its own licence.
 *
 * No coordinate is in a file, so an error may quote what it names.
 */

import type { LandClass } from '../land-class';
import { SCENERY_SPECIES } from '../scenery-plan';

export const COMPOSITION_FORMAT = 'onyourleft-composition';
export const COMPOSITION_VERSION = 1;

/**
 * The licence every composition carries, field for field: `PRESET_LICENCE`, and
 * `OSM_ATTRIBUTION` as the credit. Both are written out and held equal by a
 * test, because the files they are in load the map, and the ride chooser, which
 * reaches this one, may not (#940).
 */
export const COMPOSITION_LICENCE = Object.freeze({
  id: 'ODbL-1.0',
  url: 'https://opendatacommons.org/licenses/odbl/1-0/',
  source: 'OpenStreetMap contributors',
  sourceUrl: 'https://www.openstreetmap.org/copyright',
  notice:
    'Contains information from OpenStreetMap, which is made available here under the Open Database License (ODbL).',
  attribution: '© OpenStreetMap contributors',
});

/** The rocks a row may set, by the shape each is drawn as (`scenery-plan.ts` §`ROCK_PLAN`). */
export const COMPOSED_ROCKS: Readonly<Record<string, string>> = {
  boulder: 'boulder_01',
  'moss-slab': 'rock_moss_slab',
  'moss-block': 'rock_moss_block',
  'field-block': 'rock_field_block',
  'field-low': 'rock_field_low',
  'stone-group': 'rock_stone_group',
};

/** What a furniture row may set out: kinds `streets.ts` §`FURNITURE_KINDS` already draws. */
export const COMPOSED_FURNITURE = ['lamp-post', 'bench', 'bin'] as const;
export type ComposedFurnitureKind = (typeof COMPOSED_FURNITURE)[number];

/** The most rows, and the most slots one row may have, so a file cannot make a ride's start unbounded. */
export const MOST_ROWS = 400;
export const MOST_SLOTS = 20_000;

export type ComposedSide = 'left' | 'right' | 'both';

interface Stretch {
  /** Unique in the file: what the row's hashes are drawn from, so moving one row moves no other. */
  readonly name: string;
  readonly from: number;
  /** Past `from`; on a loop it may be past the route's end, and wraps. */
  readonly to: number;
  readonly side: ComposedSide;
  readonly every: number;
}

export interface PlantRow extends Stretch {
  readonly near: number;
  readonly far: number;
  /** Each species or rock, and its share. */
  readonly grow: Readonly<Record<string, number>>;
  /** Metres, least and most. */
  readonly tall: readonly [number, number];
  /** How far ahead of the rider the row is carried, metres. */
  readonly seen: number;
  /** How many stand together at each slot; 1 where absent. */
  readonly group: number;
  /** Only on this mapped land, where the ride has map data; anywhere something grows where absent. */
  readonly on?: readonly LandClass[];
  /** Only, or never, where mapped water lies behind the band. */
  readonly water?: 'only' | 'never';
}

export interface FurnitureRow extends Stretch {
  readonly kind: ComposedFurnitureKind;
  /** Metres from the road's edge. */
  readonly near: number;
}

/** One checked file. */
export interface Composition {
  readonly route: string;
  /** The route's length as the file has it, metres: a loop's rows wrap at it. */
  readonly length: number;
  readonly covers: readonly (readonly [number, number])[];
  readonly plants: readonly PlantRow[];
  readonly furniture: readonly FurnitureRow[];
}

/** A composition file that is not one, by the field and the constraint. */
export class CompositionFileError extends Error {
  constructor(field: string, constraint: string) {
    super(`composition file: ${field} ${constraint}`);
    this.name = 'CompositionFileError';
  }
}

type Json = Readonly<Record<string, unknown>>;

function object(
  value: unknown,
  field: string,
  needs: readonly string[],
  may: readonly string[] = [],
): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CompositionFileError(field, 'must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!needs.includes(key) && !may.includes(key)) {
      throw new CompositionFileError(field, `holds a key the format does not have (${key})`);
    }
  }
  for (const key of needs) {
    if (!(key in value)) throw new CompositionFileError(`${field}.${key}`, 'is missing');
  }
  return value as Json;
}

function number(value: unknown, field: string, least: number, most: number): number {
  if (typeof value !== 'number' || !(value >= least && value <= most)) {
    throw new CompositionFileError(
      field,
      `must be a number from ${String(least)} to ${String(most)}`,
    );
  }
  return value;
}

function list(value: unknown, field: string, most: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > most) {
    throw new CompositionFileError(field, `must be a list of at most ${String(most)}`);
  }
  return value as readonly unknown[];
}

function range(
  value: unknown,
  field: string,
  least: number,
  most: number,
): readonly [number, number] {
  const pair = list(value, field, 2);
  const low = number(pair[0], `${field}[0]`, least, most);
  return [low, number(pair[1], `${field}[1]`, low, most)];
}

const LAND: readonly LandClass[] = ['wood', 'park', 'farmland', 'other', 'unknown'];
const SPECIES: ReadonlySet<string> = new Set(SCENERY_SPECIES.map((species) => species.id));

/** The file, checked. `expected` is its name without `.json`, which must be its `route`. */
export function parseComposition(value: unknown, expected?: string): Composition {
  const file = object(value, 'file', [
    'format',
    'version',
    'route',
    'lengthMetres',
    'licence',
    'sources',
    'covers',
    'plants',
    'furniture',
  ]);
  if (file.format !== COMPOSITION_FORMAT || file.version !== COMPOSITION_VERSION) {
    throw new CompositionFileError('format', 'must be the one this version reads');
  }
  if (typeof file.route !== 'string' || (expected !== undefined && file.route !== expected)) {
    throw new CompositionFileError('route', 'must be the file’s own name');
  }
  const length = number(file.lengthMetres, 'lengthMetres', 1, 200_000);
  const licence = object(file.licence, 'licence', Object.keys(COMPOSITION_LICENCE));
  for (const [key, expects] of Object.entries(COMPOSITION_LICENCE)) {
    if (licence[key] !== expects) {
      throw new CompositionFileError(`licence.${key}`, `must be "${expects}"`);
    }
  }
  const sources = list(file.sources, 'sources', 100).map((source, at) => {
    const { id, what, url } = object(source, `sources[${String(at)}]`, [
      'id',
      'what',
      'url',
      'licence',
      'read',
    ]);
    if (typeof id !== 'string' || typeof what !== 'string' || typeof url !== 'string') {
      throw new CompositionFileError(`sources[${String(at)}]`, 'must be text');
    }
    return id;
  });
  const covers = list(file.covers, 'covers', MOST_ROWS).map((each, at) =>
    range(each, `covers[${String(at)}]`, 0, length),
  );
  const names = new Set<string>();
  const stretch = (row: Json, field: string): Stretch => {
    const { name, side } = row;
    if (typeof name !== 'string' || name.length === 0 || names.has(name)) {
      throw new CompositionFileError(`${field}.name`, 'must be text no other row has');
    }
    names.add(name);
    if (side !== 'left' && side !== 'right' && side !== 'both') {
      throw new CompositionFileError(`${field}.side`, 'must be left, right or both');
    }
    // What a row rests on. @see the header, for `pictures`
    if (![...sources, 'eye', 'pictures'].includes(row.rests as string)) {
      throw new CompositionFileError(`${field}.rests`, 'must be a source’s id, eye or pictures');
    }
    const from = number(row.from, `${field}.from`, 0, length);
    const to = number(row.to, `${field}.to`, from, from + length);
    const every = number(row.every, `${field}.every`, 1, 1000);
    if ((to - from) / every > MOST_SLOTS) {
      throw new CompositionFileError(field, `must have at most ${String(MOST_SLOTS)} slots`);
    }
    return { name, from, to, side, every };
  };
  const plants = list(file.plants, 'plants', MOST_ROWS).map((each, at): PlantRow => {
    const field = `plants[${String(at)}]`;
    const row = object(
      each,
      field,
      ['name', 'rests', 'from', 'to', 'side', 'near', 'far', 'every', 'grow', 'tall', 'seen'],
      ['group', 'on', 'water'],
    );
    const near = number(row.near, `${field}.near`, 0, 100);
    const far = number(row.far, `${field}.far`, near, 100);
    const group = row.group === undefined ? 1 : number(row.group, `${field}.group`, 1, 12);
    if (!Number.isInteger(group)) {
      throw new CompositionFileError(`${field}.group`, 'must be a whole number');
    }
    const grow = object(
      row.grow,
      `${field}.grow`,
      [],
      [...SPECIES, ...Object.keys(COMPOSED_ROCKS)],
    );
    const shares = Object.entries(grow);
    if (shares.length === 0) throw new CompositionFileError(`${field}.grow`, 'must name a plant');
    for (const [plant, share] of shares) number(share, `${field}.grow.${plant}`, 0.01, 100);
    const on = row.on === undefined ? undefined : list(row.on, `${field}.on`, LAND.length);
    if (on !== undefined && !on.every((land) => LAND.includes(land as LandClass))) {
      throw new CompositionFileError(`${field}.on`, `must be of ${LAND.join(', ')}`);
    }
    if (row.water !== undefined && row.water !== 'only' && row.water !== 'never') {
      throw new CompositionFileError(`${field}.water`, 'must be only or never');
    }
    return {
      ...stretch(row, field),
      near,
      far,
      grow: grow as Readonly<Record<string, number>>,
      tall: range(row.tall, `${field}.tall`, 0.2, 30),
      seen: number(row.seen, `${field}.seen`, 10, 400),
      group,
      ...(on === undefined ? {} : { on: on as readonly LandClass[] }),
      ...(row.water === undefined ? {} : { water: row.water }),
    };
  });
  const furniture = list(file.furniture, 'furniture', MOST_ROWS).map((each, at): FurnitureRow => {
    const field = `furniture[${String(at)}]`;
    const row = object(each, field, [
      'name',
      'rests',
      'kind',
      'from',
      'to',
      'side',
      'near',
      'every',
    ]);
    const kind = COMPOSED_FURNITURE.find((known) => known === row.kind);
    if (kind === undefined) {
      throw new CompositionFileError(
        `${field}.kind`,
        `must be of ${COMPOSED_FURNITURE.join(', ')}`,
      );
    }
    return { ...stretch(row, field), kind, near: number(row.near, `${field}.near`, 0.3, 30) };
  });
  return { route: file.route, length, covers, plants, furniture };
}
