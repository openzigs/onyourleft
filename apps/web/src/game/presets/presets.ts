// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The built-in preset routes on famous US roads, as the game rides them** —
 * #4335, ADR 0112.
 *
 * Each file under `data/` becomes one ridable route for its whole line and
 * one more for each of its trainer segments (D-3.2), every id in the
 * `preset:` namespace (`@onyourleft/store` §`presetRouteId`), which no saved
 * route's id may carry. So a preset is never a `RouteRecord`: it is not
 * saved, synced, exported or shared (D-8.3). Since #4590 (ADR 0115) it may be
 * a room's course, which names it by that id and sends none of it. The
 * files are in the app bundle, each its own chunk loaded on first
 * use through `import.meta.glob`, so the entry chunk does not grow and a ride
 * on one needs no instance and no network (D-2.3, D-8.4): the chunks are
 * emitted into `assets/`, which the service worker precaches
 * (`tools/precache/precache.ts`).
 *
 * `main.tsx` hands {@link loadBuiltInPresets} to the game as
 * `GamePort.listPresets`; a test hands a synthetic fixture preset instead
 * (`fixture-testing.ts`), so no drawn test is a Produced Work of a real road
 * (ADR 0064 D-6.4, which D-6.4 here applies).
 */

import {
  routeProfile,
  type AltitudeMetres,
  type GeographicPosition,
  type RoutePoint,
} from '@onyourleft/domain';
import { presetRouteId } from '@onyourleft/store';

import type { PresetCard } from '../StageChooser';
import {
  distancesAlong,
  parsePresetFile,
  PRESET_GROUPS,
  type PresetFile,
  type PresetPoint,
  type PresetSegment,
} from './preset-file';

/** One loader per file under `data/`, by its path. */
export type PresetLoaders = Readonly<Record<string, () => Promise<unknown>>>;

/**
 * The shipped files. Vite turns each into a chunk of its own, loaded only when
 * the game asks for the presets; `import.meta.glob` is resolved at build time,
 * so nothing here is a request.
 */
const SHIPPED: PresetLoaders = import.meta.glob('./data/*.json', { import: 'default' });

/**
 * The preset offered first, and marked as the suggested first ride, to a
 * rider with no route of their own: the Central Park loop (D-10.3, the
 * owner's ruling of 2026-12-13). Its file is `data/central-park.json`
 * (#4343).
 */
export const SUGGESTED_FIRST_PRESET = 'central-park';

/**
 * The presets the realistic world is drawn at a steady 30 frames a second on,
 * by file id: a route is one entry here — #5006. Its trainer segments with it,
 * which are the same road and the same scenery.
 *
 * The Central Park loop by the maintainer's decision of 2026-12-27, after
 * riding one stretch of it on a tablet both ways: in leaf, at full speed, it
 * drew about 52 a second with 192 gaps over 67 ms and the spacing between
 * frames changing 26 % of the time; at a steady 30, 10 gaps and 1.1 % (#4933).
 *
 * `GameView.tsx` §`heldRate` says which rides of one are held.
 */
const STEADY_PRESETS: ReadonlySet<string> = new Set(['central-park']);

function routePoint(point: PresetPoint): RoutePoint {
  return {
    position: { latitude: point[0], longitude: point[1] } as GeographicPosition,
    elevation: point[2] as AltitudeMetres,
  };
}

/** The point `metres` along the line, between the two points either side of it. */
function pointAt(
  points: readonly PresetPoint[],
  along: readonly number[],
  metres: number,
): PresetPoint {
  const after = along.findIndex((distance) => distance >= metres);
  if (after < 0) return points.at(-1) as PresetPoint;
  if (after === 0) return points[0] as PresetPoint;
  const before = after - 1;
  const from = points[before] as PresetPoint;
  const to = points[after] as PresetPoint;
  const span = (along[after] as number) - (along[before] as number);
  const t = span <= 0 ? 0 : (metres - (along[before] as number)) / span;
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ] as const;
}

/**
 * A segment's stretch of the line: the point at its start, every point of the
 * file strictly between its two distances, and the point at its end. Read off
 * the file's own points, so a segment cannot drift from its route (D-3.2).
 */
export function segmentPoints(file: PresetFile, segment: PresetSegment): readonly PresetPoint[] {
  const along = distancesAlong(file.points);
  const inside = file.points.filter((_, at) => {
    const metres = along[at] as number;
    return metres > segment.startMetres && metres < segment.endMetres;
  });
  return [
    pointAt(file.points, along, segment.startMetres),
    ...inside,
    pointAt(file.points, along, segment.endMetres),
  ];
}

/**
 * A checked file as the chooser's cards: its whole line first, keyed
 * `preset:<id>`, then each of its trainer segments, keyed
 * `preset:<id>/<segment>` and ridden from the segment's start to its end. No
 * attempts: a preset is never one of the rider's routes.
 */
export function presetCards(file: PresetFile): readonly PresetCard[] {
  const whole = presetRouteId(file.id);
  const steady = STEADY_PRESETS.has(file.id);
  return [
    {
      route: {
        id: whole,
        name: file.name,
        profile: routeProfile(file.points.map(routePoint), { loop: file.loop }),
        attempts: 0,
      },
      group: file.group,
      suggested: file.id === SUGGESTED_FIRST_PRESET,
      steady,
    },
    ...file.segments.map((segment): PresetCard => ({
      route: {
        id: presetRouteId(`${file.id}/${segment.id}`),
        name: `${file.name}: ${segment.name}`,
        profile: routeProfile(segmentPoints(file, segment).map(routePoint)),
        attempts: 0,
      },
      group: file.group,
      segmentOf: whole,
      suggested: false,
      steady,
    })),
  ];
}

/** Which preset a trainer segment's id is a segment of, and its stretch of it, or `undefined` — #4645. */
export async function presetStretch(
  routeId: string,
  loaders: PresetLoaders = SHIPPED,
): Promise<PresetSegment | undefined> {
  for (const [path, load] of Object.entries(loaders)) {
    const id = idOfPath(path);
    const whole = presetRouteId(id);
    if (!routeId.startsWith(`${whole}/`)) continue;
    return parsePresetFile(await load(), id).segments.find(
      (segment) => routeId === `${whole}/${segment.id}`,
    );
  }
  return undefined;
}

/** `./data/central-park.json` → `central-park`. */
function idOfPath(path: string): string {
  return path.replace(/^.*\//, '').replace(/\.json$/, '');
}

/**
 * The files in the chooser's order: flat or rolling first, then climbs
 * (D-10.4); in a group the suggested first ride first (D-10.3), then by name.
 */
export function chooserOrder(files: readonly PresetFile[]): readonly PresetFile[] {
  return [...files].sort(
    (a, b) =>
      PRESET_GROUPS.indexOf(a.group) - PRESET_GROUPS.indexOf(b.group) ||
      Number(b.id === SUGGESTED_FIRST_PRESET) - Number(a.id === SUGGESTED_FIRST_PRESET) ||
      a.name.localeCompare(b.name, 'en'),
  );
}

/**
 * The cards already read, by the loaders they were read from: the files are
 * part of the bundle and never change in a session, so the game screen,
 * which asks each time it opens, parses and profiles them once.
 */
const READ = new WeakMap<PresetLoaders, Promise<readonly PresetCard[]>>();

/**
 * Every preset and segment, in the chooser's order, each segment straight
 * after its whole route. A file that does not read as a preset is left out
 * and the rest are offered: `presets.test.ts` holds every shipped file to the
 * format, so one can only fail here if the bundle is damaged, and a rider then
 * loses that preset and not the others.
 *
 * Read once a session for each `loaders`, unless a file failed to load (a
 * chunk the network did not deliver): that answer is not kept, so the next
 * open tries again.
 */
export function loadBuiltInPresets(
  loaders: PresetLoaders = SHIPPED,
): Promise<readonly PresetCard[]> {
  const kept = READ.get(loaders);
  if (kept !== undefined) return kept;
  let loaded = true;
  const reading = Promise.all(
    Object.entries(loaders).map(async ([path, load]): Promise<PresetFile | undefined> => {
      let raw: unknown;
      try {
        raw = await load();
      } catch {
        loaded = false;
        return undefined;
      }
      try {
        return parsePresetFile(raw, idOfPath(path));
      } catch {
        return undefined;
      }
    }),
  ).then((read) => {
    if (!loaded) READ.delete(loaders);
    return chooserOrder(read.filter((file) => file !== undefined)).flatMap(presetCards);
  });
  READ.set(loaders, reading);
  reading.catch(() => READ.delete(loaders));
  return reading;
}
