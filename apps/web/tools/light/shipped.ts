// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Whether a route's stored light is still its own** — #4846: what each set
 * says it was made from, and what tells that the route has changed since.
 *
 * Two checks, because the map is not in the repository:
 *
 * - {@link shippedLight}, on every test run and with no network, holds each set
 *   to the DIGESTS of the route's own files, planting among them, and to the
 *   name of the published map; and its files to their index.
 * - {@link squaresApart}, by hand (`light:bake -- <route> --stands`), gathers
 *   the scene again from the published map and holds what stands in every
 *   square to the marks in the files (`light-witness.ts`). It is what sees a
 *   change of the CODE that places or builds, which no digest does.
 *
 * Neither is needed for a ride to be right: it compares what stands as it goes
 * and draws the device's light where that is another (`stored-light.ts`). They
 * are so that a stale set is noticed by somebody, and not ridden past.
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LIGHT_BLOCK_SQUARES,
  lightBlockUrl,
  readStoredBlock,
  type LightTrees,
  type StoredBlock,
  type StoredIndex,
  type StoredSquare,
} from '../../src/game/light-file';
import { lightIndexOf } from '../../src/game/light-index';
import { PUBLISHED_BASEMAP_URL } from '../../src/map/basemap';

import { squaresOf } from './bake';
import { marksOf, type Marks } from './pack';
import type { LightScene } from './scene';

/** `apps/web`, which every path here is from. */
export const WEB = fileURLToPath(new URL('../../', import.meta.url));

/** Where the indexes are, one a set. */
export const INDEXES = 'src/game/light-data';

/** A set's index, from `apps/web`. */
export const indexPath = (route: string, trees: LightTrees): string =>
  `${INDEXES}/${route}.${trees}.json`;

/** Where a route's blocks and their notice are, from `apps/web`. */
export const blocksPath = (route: string): string => `public/light/${route}`;

/** A block's file, from `apps/web`. */
export const blockPath = (route: string, entry: StoredIndex['blocks'][number]): string =>
  `public/${lightBlockUrl(route, entry, '')}`;

/** The notice beside a route's blocks: ODbL 1.0 §4.2 and §4.3, and §4.6's offer. One text for every route's. */
export const licenceText = (): string =>
  readFileSync(join(WEB, 'public/licences/light-ODbL.txt'), 'utf8');

/** What a route's light was made from, as its index says it. */
export interface MadeFrom {
  /** The SHA-256 of the route's own file. */
  readonly line: string;
  /** The same of its planting's, or `null` for a route with none. */
  readonly planting: string | null;
  /** The published map. */
  readonly map: string;
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/** What the light of `route` would be made from now. */
export function madeFromNow(route: string, web: string = WEB): MadeFrom {
  const digest = (path: string): string | null =>
    existsSync(join(web, path)) ? sha256(readFileSync(join(web, path))) : null;
  return {
    line: digest(`src/game/presets/data/${route}.json`) ?? '',
    planting: digest(`src/game/composed/data/${route}.json`),
    map: PUBLISHED_BASEMAP_URL,
  };
}

/** One set of a route's light, and what it adds to the app. */
export interface ShippedSet {
  readonly route: string;
  readonly trees: LightTrees;
  readonly bytes: number;
}

export const bytesOf = ({ blocks }: Pick<StoredIndex, 'blocks'>): number =>
  blocks.reduce((sum, { bytes }) => sum + bytes, 0);

/** Every set under `web`, and each thing that is wrong with one, in words. */
export async function shippedLight(web: string = WEB): Promise<{
  readonly sets: readonly ShippedSet[];
  readonly wrong: readonly string[];
}> {
  const sets: ShippedSet[] = [];
  const wrong: string[] = [];
  const held = new Map<string, StoredIndex[]>();
  const named = existsSync(join(web, INDEXES)) ? readdirSync(join(web, INDEXES)) : [];
  for (const name of named.sort()) {
    const said = JSON.parse(readFileSync(join(web, INDEXES, name), 'utf8')) as {
      readonly licence?: unknown;
      readonly from?: Partial<MadeFrom>;
    };
    const index = lightIndexOf(said);
    if (index === undefined || indexPath(index.route, index.trees) !== `${INDEXES}/${name}`) {
      wrong.push(`${name}: not an index the app reads by that name`);
      continue;
    }
    const { route, trees } = index;
    held.set(route, [...(held.get(route) ?? []), index]);
    sets.push({ route, trees, bytes: bytesOf(index) });
    if (said.licence !== 'ODbL-1.0') wrong.push(`${name}: does not say it is under the ODbL`);
    const now = madeFromNow(route, web);
    if (said.from?.line !== now.line) wrong.push(`${name}: the route’s line has changed since`);
    if (said.from?.planting !== now.planting) wrong.push(`${name}: the planting has changed since`);
    if (said.from?.map !== now.map) wrong.push(`${name}: the published map is another since`);
    for (const entry of index.blocks) {
      const path = blockPath(route, entry);
      const bytes = existsSync(join(web, path)) ? readFileSync(join(web, path)) : undefined;
      if (bytes === undefined) wrong.push(`${path}: not here, and ${name} names it`);
      else if (bytes.length !== entry.bytes || !sha256(bytes).startsWith(entry.digest)) {
        wrong.push(`${path}: not the file ${name} says it is`);
      }
    }
  }
  const lit = join(web, 'public/light');
  for (const route of existsSync(lit) ? readdirSync(lit).sort() : []) {
    const indexes = held.get(route) ?? [];
    const known = new Set(
      indexes.flatMap(({ blocks }) => blocks.map((entry) => blockPath(route, entry))),
    );
    for (const name of readdirSync(join(web, blocksPath(route))).sort()) {
      const path = `${blocksPath(route)}/${name}`;
      if (name !== 'LICENCE.txt' && !known.has(path)) wrong.push(`${path}: in no index`);
    }
  }
  for (const [route, indexes] of held) {
    const notice = join(web, blocksPath(route), 'LICENCE.txt');
    if (!existsSync(notice) || readFileSync(notice, 'utf8') !== licenceText()) {
      wrong.push(`${blocksPath(route)}/LICENCE.txt: not the notice`);
    }
    const [one, other] = indexes;
    if (one === undefined || other === undefined) continue;
    const theirs = await storedMarks(other, web);
    const apart = apartIn(await storedMarks(one, web), theirs);
    if (apart > 0) {
      wrong.push(`${route}: the two sets say different things stand in ${String(apart)} squares`);
    }
  }
  return { sets, wrong };
}

type MarksByPlace = ReadonlyMap<string, Marks>;

const placeKey = (ix: number, iz: number): string => `${String(ix)},${String(iz)}`;

/** Every square of a set's files, by its place: what they say stood there. A file that is not one says nothing. */
async function storedMarks(index: StoredIndex, web: string): Promise<MarksByPlace> {
  const marks = new Map<string, Marks>();
  for (const entry of index.blocks) {
    const path = join(web, blockPath(index.route, entry));
    if (!existsSync(path)) continue;
    const block = await readStoredBlock(new Uint8Array(readFileSync(path)));
    for (const square of squaresIn(entry, block)) {
      marks.set(placeKey(square.ix, square.iz), {
        buildings: square.buildings,
        witness: square.planes.witness,
      });
    }
  }
  return marks;
}

function squaresIn(
  { bx, bz }: { readonly bx: number; readonly bz: number },
  block: StoredBlock | undefined,
): readonly StoredSquare[] {
  return Array.from({ length: LIGHT_BLOCK_SQUARES ** 2 }, (_, at) =>
    block?.at(
      bx * LIGHT_BLOCK_SQUARES + (at % LIGHT_BLOCK_SQUARES),
      bz * LIGHT_BLOCK_SQUARES + Math.floor(at / LIGHT_BLOCK_SQUARES),
    ),
  ).filter((square) => square !== undefined);
}

/** In how many places two scenes' marks differ, a square only one of them has among them. */
function apartIn(one: MarksByPlace, other: MarksByPlace): number {
  let apart = 0;
  for (const key of new Set([...one.keys(), ...other.keys()])) {
    const [here, there] = [one.get(key), other.get(key)];
    const same =
      here?.buildings === there?.buildings &&
      here?.witness.every((mark, at) => mark === there?.witness[at]) === true;
    if (!same) apart += 1;
  }
  return apart;
}

/** In how many squares something else stands in `scene` than did when the set of `index` was worked out. */
export async function squaresApart(
  scene: LightScene,
  index: StoredIndex,
  web: string = WEB,
): Promise<number> {
  const marks = marksOf(scene);
  const now = new Map(squaresOf(scene).map(([ix, iz]) => [placeKey(ix, iz), marks(ix, iz)]));
  return apartIn(now, await storedMarks(index, web));
}
