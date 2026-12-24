// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Which built-in routes have stored light, and in which files** — #4641,
 * ADR 0118. A route's index is a small JSON file `light:bake` writes beside
 * its light; the light itself is `light-file.ts`' blocks, under
 * `public/light/<route>/`.
 *
 * ⚠️ **No route has one in the repository yet.** The light is worked out from
 * a route's map data, no accepted ADR says such a file may be shipped, and
 * ADR 0118 asks. Until it is answered both directories are ignored by git, so
 * {@link SHIPPED} is empty, nothing here is ever a request, and every ride
 * draws the light the device works out (#4682).
 */

import { presetRouteId } from '@onyourleft/store';

import { LIGHT_FILE_VERSION, type StoredBlockEntry } from './light-file';

/** What a route's index says. */
export interface StoredIndex {
  readonly route: string;
  /** The direction toward the sun the light was worked out for: the clear day's, in every season. */
  readonly sun: { readonly x: number; readonly y: number; readonly z: number };
  readonly blocks: readonly StoredBlockEntry[];
}

/** The most blocks a route may name: far past the longest built-in route's. */
const MOST_BLOCKS = 4096;

const ROUTE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DIGEST = /^[0-9a-f]{12}$/;

const whole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** The index in `value`, or `undefined` where it is not one this version reads. */
export function lightIndexOf(value: unknown): StoredIndex | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { version, route, sun, blocks } = value as Record<string, unknown>;
  if (version !== LIGHT_FILE_VERSION || typeof route !== 'string' || !ROUTE.test(route)) {
    return undefined;
  }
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
  return { route, sun: { x, y, z }, blocks: entries };
}

/** One loader for each index the build holds, by its path. */
export type StoredIndexLoaders = Readonly<Record<string, () => Promise<unknown>>>;

const SHIPPED: StoredIndexLoaders = import.meta.glob('./light-data/*.json', { import: 'default' });

/**
 * The stored light of the ride's route, or `undefined`: a rider's own route,
 * a built-in route with none, and a built-in route's SEGMENT, whose frame has
 * another origin than the whole route's.
 */
export async function storedIndexFor(
  routeId: string,
  loaders: StoredIndexLoaders = SHIPPED,
): Promise<StoredIndex | undefined> {
  for (const [path, load] of Object.entries(loaders)) {
    const route = path.slice(path.lastIndexOf('/') + 1, -'.json'.length);
    if (presetRouteId(route) !== routeId) continue;
    const index = lightIndexOf(await load());
    return index?.route === route ? index : undefined;
  }
  return undefined;
}
