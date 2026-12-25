// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Which built-in routes have stored light, and in which files** — #4641,
 * ADR 0118. A route's light comes in two sets (`light-file.ts`
 * §`LIGHT_TREES`, #4846), and each has an index: a small JSON file, named
 * `<route>.<trees>.json`, that `light:bake` writes beside the light; the light
 * itself is `light-file.ts`' blocks, under `public/light/<route>/`.
 *
 * ⚠️ **No route has one in the repository yet.** ADR 0118 lets a route's
 * light be shipped under the ODbL, the Central Park loop's first (#4846).
 * Until then both directories are ignored by git, so
 * {@link SHIPPED} is empty, nothing here is ever a request, and every ride
 * draws the light the device works out (#4682).
 */

import { presetRouteId } from '@onyourleft/store';

import { leavesIn, lightTreesOf } from './bare-trees';
import {
  LIGHT_FILE_VERSION,
  LIGHT_TREES,
  type StoredBlockEntry,
  type StoredIndex,
} from './light-file';
import type { Nature } from './season';

/** The most blocks a route may name: far past the longest built-in route's. */
const MOST_BLOCKS = 4096;

const ROUTE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DIGEST = /^[0-9a-f]{12}$/;

const whole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** The index in `value`, or `undefined` where it is not one this version reads. */
export function lightIndexOf(value: unknown): StoredIndex | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { version, route, trees: said, sun, blocks } = value as Record<string, unknown>;
  if (version !== LIGHT_FILE_VERSION || typeof route !== 'string' || !ROUTE.test(route)) {
    return undefined;
  }
  const trees = LIGHT_TREES.find((each) => each === said);
  if (trees === undefined) return undefined;
  if (!Array.isArray(sun) || sun.length !== 3 || !sun.every((each) => Number.isFinite(each))) {
    return undefined;
  }
  if (!Array.isArray(blocks) || blocks.length > MOST_BLOCKS) return undefined;
  const entries: StoredBlockEntry[] = [];
  for (const each of blocks as unknown[]) {
    if (!Array.isArray(each)) return undefined;
    const [bx, bz, bytes, digest] = each as unknown[];
    if (!whole(bx) || !whole(bz) || !whole(bytes) || bytes <= 0) return undefined;
    if (typeof digest !== 'string' || !DIGEST.test(digest)) return undefined;
    entries.push({ bx, bz, bytes, digest });
  }
  const [x, y, z] = sun as [number, number, number];
  return { route, trees, sun: { x, y, z }, blocks: entries };
}

/** One loader for each index the build holds, by its path. */
export type StoredIndexLoaders = Readonly<Record<string, () => Promise<unknown>>>;

const SHIPPED: StoredIndexLoaders = import.meta.glob('./light-data/*.json', { import: 'default' });

/**
 * The stored light of the ride's route as its trees stand in `nature`, or
 * `undefined`: a rider's own route, a built-in route with no such set, a
 * built-in route's SEGMENT, whose frame has another origin than the whole
 * route's, and any route while its leaves are coming or going.
 *
 * The weights are the ones that bare the trees (`bare-trees.ts` §`leavesIn`),
 * and only the one set's index is read: no file of the other is named to the
 * ride at all.
 */
export async function storedIndexFor(
  routeId: string,
  nature: Nature,
  loaders: StoredIndexLoaders = SHIPPED,
): Promise<StoredIndex | undefined> {
  const trees = lightTreesOf(leavesIn(nature).bare);
  if (trees === undefined) return undefined;
  for (const [path, load] of Object.entries(loaders)) {
    const [route = '', set] = path.slice(path.lastIndexOf('/') + 1, -'.json'.length).split('.');
    if (set !== trees || presetRouteId(route) !== routeId) continue;
    const index = lightIndexOf(await load());
    return index?.route === route && index.trees === trees ? index : undefined;
  }
  return undefined;
}
