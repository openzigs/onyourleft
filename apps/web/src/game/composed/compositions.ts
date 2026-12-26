// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Which built-in routes have a composition, and the ride's own** — #4645.
 * One file a route under `data/`, each a chunk of its own, read when a ride
 * on that route begins: a second route is a second file and no line here.
 */

import { isPresetRouteId, presetRouteId } from '@onyourleft/store';

import { presetStretch } from '../presets/presets';
import { parseComposition, type Composition } from './composition-file';

/** One loader for each file, by its path. */
export type CompositionLoaders = Readonly<Record<string, () => Promise<unknown>>>;

const SHIPPED: CompositionLoaders = import.meta.glob('./data/*.json', { import: 'default' });

/** Each route's composition, once it is read: a visit's rides of it are given the one object. */
const READ = new WeakMap<CompositionLoaders, Map<string, Promise<Composition | undefined>>>();

/**
 * The composition of the ride's route, or `undefined` for a route with none:
 * a rider's own, and a built-in route nobody has composed. A trainer
 * segment's is its whole route's, over its own stretch.
 *
 * Read once a visit, so that a route ridden again is planned from the same
 * object and need not be planned again (`late-scenery.ts` §`sceneryAgain`,
 * #4932). Only a composition is kept: after a read that fails, or a stretch
 * whose route could not be read, the next ride asks again.
 */
export function compositionFor(
  routeId: string,
  loaders: CompositionLoaders = SHIPPED,
  stretchOf: typeof presetStretch = presetStretch,
): Promise<Composition | undefined> {
  const read = READ.get(loaders) ?? new Map<string, Promise<Composition | undefined>>();
  READ.set(loaders, read);
  const kept = read.get(routeId);
  if (kept !== undefined) return kept;
  const reading = readComposition(routeId, loaders, stretchOf);
  read.set(routeId, reading);
  const forget = (): void => {
    read.delete(routeId);
  };
  reading.then((composition) => {
    if (composition === undefined) forget();
  }, forget);
  return reading;
}

async function readComposition(
  routeId: string,
  loaders: CompositionLoaders,
  stretchOf: typeof presetStretch,
): Promise<Composition | undefined> {
  if (!isPresetRouteId(routeId)) return undefined;
  for (const [path, load] of Object.entries(loaders)) {
    const route = path.slice(path.lastIndexOf('/') + 1, -'.json'.length);
    const whole = presetRouteId(route);
    if (routeId !== whole && !routeId.startsWith(`${whole}/`)) continue;
    const composition = parseComposition(await load(), route);
    if (routeId === whole) return composition;
    const stretch = await stretchOf(routeId);
    return stretch === undefined ? undefined : stretchOfComposition(composition, stretch);
  }
  return undefined;
}

/** `composition` over one stretch of its route, its distances counted from the stretch's start. */
export function stretchOfComposition(
  composition: Composition,
  { startMetres, endMetres }: { readonly startMetres: number; readonly endMetres: number },
): Composition {
  const cut = <T extends { readonly from: number; readonly to: number; readonly every: number }>(
    rows: readonly T[],
  ): readonly T[] =>
    // A row past a loop's end is on the start of it too.
    rows
      .flatMap((row) => {
        const { length } = composition;
        const again = { ...row, from: row.from - length, to: row.to - length };
        return row.to > length ? [row, again] : [row];
      })
      .flatMap((row) => {
        // Whole slots off the front, so a row keeps its spacing.
        const gone = Math.max(0, Math.ceil((startMetres - row.from) / row.every));
        const from = row.from + gone * row.every;
        const to = Math.min(row.to, endMetres);
        return to > from ? [{ ...row, from: from - startMetres, to: to - startMetres }] : [];
      });
  return {
    route: composition.route,
    length: endMetres - startMetres,
    covers: composition.covers.flatMap(([from, to]) => {
      const start = Math.max(from, startMetres);
      const end = Math.min(to, endMetres);
      return end > start ? [[start - startMetres, end - startMetres] as const] : [];
    }),
    plants: cut(composition.plants),
    furniture: cut(composition.furniture),
  };
}
