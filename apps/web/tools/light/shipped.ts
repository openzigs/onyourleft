// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Whether a route's stored light is still its own** — #4846: what each set
 * says it was made from, and what tells that the route has changed since.
 *
 * Two checks, because the map is not in the repository:
 *
 * - {@link shippedLight}, on every test run and with no network, holds each set
 *   to the DIGESTS of the route's own files, planting among them, to the name
 *   of the published map and to the route's whole length; its files to their
 *   index; and a route's two sets to each other ({@link pairWrong}).
 * - {@link squaresApart} gathers the scene again from the published map and
 *   holds what stands in every square to the marks in the files
 *   (`light-witness.ts`), and `--stands` its plants' sizes and heights to the
 *   index's digest of them (`pack.ts` §`crownsDigest`, #4907). It is what sees
 *   a change of the CODE that places or builds, which no digest does. ⚠️ No
 *   pull request runs it: `nightly.yml` does, over every set there is
 *   (`light:bake -- --stands`), so such a change is found the morning after it
 *   merges. By hand before that, after a change to what is placed or built:
 *   `light:bake -- <route> --stands`.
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
  LIGHT_TREES,
  lightBlockUrl,
  readStoredBlock,
  type LightTrees,
  type StoredBlock,
  type StoredBlockEntry,
  type StoredIndex,
  type StoredSquare,
} from '../../src/game/light-file';
import { lightIndexOf } from '../../src/game/light-index';
import { PUBLISHED_BASEMAP_URL } from '../../src/map/basemap';

import { squaresOf } from './bake';
import { marksOf, type Marks } from './pack';
import { routeOf, type LightScene } from './scene';

/** `apps/web`, which every path here is from. */
export const WEB = fileURLToPath(new URL('../../', import.meta.url));

/** Where the indexes are, one a set. */
export const INDEXES = 'src/game/light-data';

/** Where the built-in routes' own files are. */
const LINES = 'src/game/presets/data';

/** A set's index, from `apps/web`. */
export const indexPath = (route: string, trees: LightTrees): string =>
  `${INDEXES}/${route}.${trees}.json`;

/** Where a route's blocks and their notice are, from `apps/web`. */
export const blocksPath = (route: string): string => `public/light/${route}`;

/** A block's file, from `apps/web`. */
export const blockPath = (route: string, entry: StoredBlockEntry): string =>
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

/**
 * What `ASSETS.toml` gives as `inputsha256` for every file of a set: one digest
 * over all its index says the light was worked out from — the route's line, its
 * planting, the published map by name and by identity, and the plants (#4907).
 */
export function inputDigest(index: {
  readonly from: MadeFrom;
  readonly archiveIdentity: string;
  readonly crowns: string;
}): string {
  const { from, archiveIdentity, crowns } = index;
  const said = [from.line, from.planting, from.map, archiveIdentity, crowns];
  return sha256(Buffer.from(JSON.stringify(said)));
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/** What the light of `route` would be made from now. */
export function madeFromNow(route: string, web: string = WEB): MadeFrom {
  const digest = (path: string): string | null =>
    existsSync(join(web, path)) ? sha256(readFileSync(join(web, path))) : null;
  return {
    line: digest(`${LINES}/${route}.json`) ?? '',
    planting: digest(`src/game/composed/data/${route}.json`),
    map: PUBLISHED_BASEMAP_URL,
  };
}

/** The routes with a set of stored light under `web`, by the names of their indexes. */
export function litRoutes(web: string = WEB): readonly string[] {
  const named = existsSync(join(web, INDEXES)) ? readdirSync(join(web, INDEXES)) : [];
  const routes = named.flatMap((name) =>
    LIGHT_TREES.filter((trees) => name.endsWith(`.${trees}.json`)).map((trees) =>
      name.slice(0, -`.${trees}.json`.length),
    ),
  );
  return [...new Set(routes)].sort();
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
    const said = jsonIn(join(web, INDEXES, name)) as
      | {
          readonly licence?: unknown;
          readonly metres?: unknown;
          readonly from?: Partial<MadeFrom>;
          readonly crowns?: unknown;
        }
      | undefined;
    const index = lightIndexOf(said);
    if (
      said === undefined ||
      index === undefined ||
      indexPath(index.route, index.trees) !== `${INDEXES}/${name}`
    ) {
      wrong.push(`${name}: not an index the app reads by that name`);
      continue;
    }
    const { route, trees } = index;
    held.set(route, [...(held.get(route) ?? []), index]);
    sets.push({ route, trees, bytes: bytesOf(index) });
    if (said.licence !== 'ODbL-1.0') wrong.push(`${name}: does not say it is under the ODbL`);
    if (typeof said.crowns !== 'string' || !/^[0-9a-f]{64}$/.test(said.crowns)) {
      wrong.push(`${name}: does not say how big its plants were, or how high they stood`);
    }
    const now = madeFromNow(route, web);
    if (said.from?.line !== now.line) wrong.push(`${name}: the route’s line has changed since`);
    else {
      // Of the route's own file, and not of the index: a part must not say it is the whole.
      const whole = Math.round(routeOf(route, join(web, LINES)).totalDistance);
      if (said.metres !== whole) {
        const ridden = typeof said.metres === 'number' ? String(said.metres) : 'an unsaid number';
        wrong.push(`${name}: made for ${ridden} of the route’s ${String(whole)} metres`);
      }
    }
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
  const inLit = existsSync(lit) ? readdirSync(lit, { withFileTypes: true }) : [];
  for (const each of inLit.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const route = each.name;
    if (!each.isDirectory()) {
      wrong.push(`${blocksPath(route)}: not a route’s directory, and nothing else belongs here`);
      continue;
    }
    const indexes = held.get(route) ?? [];
    const known = new Set(
      indexes.flatMap(({ blocks }) => blocks.map((entry) => blockPath(route, entry))),
    );
    for (const name of readdirSync(join(web, blocksPath(route))).sort()) {
      const path = `${blocksPath(route)}/${name}`;
      const notice = name === 'LICENCE.txt' && indexes.length > 0;
      if (!notice && !known.has(path)) wrong.push(`${path}: in no index`);
    }
  }
  for (const [route, indexes] of held) {
    const notice = join(web, blocksPath(route), 'LICENCE.txt');
    if (!existsSync(notice) || readFileSync(notice, 'utf8') !== licenceText()) {
      wrong.push(`${blocksPath(route)}/LICENCE.txt: not the notice`);
    }
    const [leaf, bare] = LIGHT_TREES.map((trees) => indexes.find((each) => each.trees === trees));
    // One run writes both, so a bare set alone is one nothing here can hold to its trees.
    if (leaf === undefined) wrong.push(`${indexPath(route, 'bare')}: no leaf set beside it`);
    if (leaf === undefined || bare === undefined) continue;
    wrong.push(...(await pairWrong(leaf, bare, blocksOnDisk(route, web))));
  }
  return { sets, wrong };
}

/** The JSON in a file, or `undefined` where it is not a file of any. */
function jsonIn(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/** A block's file as it came, or `undefined` where there is none. */
export type ReadBlock = (entry: StoredBlockEntry) => Uint8Array | undefined;

const blocksOnDisk =
  (route: string, web: string): ReadBlock =>
  (entry) => {
    const path = join(web, blockPath(route, entry));
    return existsSync(path) ? readFileSync(path) : undefined;
  };

/**
 * How much less of the sky the plants must hide in the bare set than in the
 * leaf set, as a share: less than a hundredth is the grain of the light and
 * not leaves that are down. The Central Park loop's is about a half.
 */
const LEAST_OPENED = 0.01;

/**
 * What is wrong with a route's two sets beside each other, in words: that they
 * are of different scenes, or that the bare one was worked out with its trees
 * in leaf, which nothing in a ride would ever tell. A block with nothing in it
 * that sheds is one file for both sets, so SOME alike is right; all alike is
 * the same set twice. `light:bake` asks this before it writes a file, and
 * {@link shippedLight} of what is on disk.
 *
 * ⚠️ So a route on which nothing sheds has no two sets, and is refused here:
 * its bare set would be its leaf set.
 */
export async function pairWrong(
  leaf: StoredIndex,
  bare: StoredIndex,
  read: ReadBlock,
): Promise<readonly string[]> {
  const { route } = leaf;
  const wrong: string[] = [];
  const [inLeaf, whenBare] = [await storedSquares(leaf, read), await storedSquares(bare, read)];
  const apart = apartIn(marksIn(inLeaf), marksIn(whenBare));
  if (apart > 0) {
    wrong.push(`${route}: the two sets say different things stand in ${String(apart)} squares`);
  }
  const named = ({ blocks }: StoredIndex): string =>
    blocks
      .map(({ bx, bz, digest }) => `${placeKey(bx, bz)} ${digest}`)
      .sort()
      .join('\n');
  const [hidden, still] = [skyHidden(inLeaf), skyHidden(whenBare)];
  if (named(leaf) === named(bare)) {
    wrong.push(`${route}: the two sets are the same files, so one is of the other’s trees`);
  } else if (still > hidden * (1 - LEAST_OPENED)) {
    wrong.push(
      `${route}: the bare set is no more open to the sky than the leaf set ` +
        `(${String(still)} of shade under its plants, against ${String(hidden)})`,
    );
  }
  return wrong;
}

/** How much of the sky the plants hide over all of `squares`, in the files' own levels. */
function skyHidden(squares: SquaresByPlace): number {
  let sum = 0;
  for (const { planes } of squares.values()) for (const level of planes.canopy) sum += level;
  return sum;
}

type SquaresByPlace = ReadonlyMap<string, StoredSquare>;
type MarksByPlace = ReadonlyMap<string, Marks>;

const placeKey = (ix: number, iz: number): string => `${String(ix)},${String(iz)}`;

/** Every square of a set's files, by its place. A file that is not one has none. */
async function storedSquares(index: StoredIndex, read: ReadBlock): Promise<SquaresByPlace> {
  const squares = new Map<string, StoredSquare>();
  for (const entry of index.blocks) {
    const bytes = read(entry);
    if (bytes === undefined) continue;
    const block = await readStoredBlock(new Uint8Array(bytes));
    for (const square of squaresIn(entry, block)) {
      squares.set(placeKey(square.ix, square.iz), square);
    }
  }
  return squares;
}

/** What each of `squares` says stood there. */
const marksIn = (squares: SquaresByPlace): MarksByPlace =>
  new Map(
    [...squares].map(([key, { buildings, planes }]) => [
      key,
      { buildings, witness: planes.witness },
    ]),
  );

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
  return apartIn(now, marksIn(await storedSquares(index, blocksOnDisk(index.route, web))));
}
