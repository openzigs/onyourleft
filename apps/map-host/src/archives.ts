// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the map host answers for**: the objects the shipped apps name, and
 * nothing else in the bucket (#5060, ADR 0124 D-2).
 *
 * ⚠️ **A name here is never removed while an installed app names it.** The
 * addresses are baked into every web bundle and every store app, and an
 * installed app does not change them (`apps/web/src/map/basemap.ts`
 * §`PUBLISHED_BASEMAP_URL`). A newer archive is added beside the old one.
 * `archives.test.ts` holds this list to the addresses in `apps/web/src` today
 * and to the ones v0.9.0 and v0.10.0 were released with, so publishing a new
 * archive without adding it here is a red test and not a map that is gone.
 */

/** The PMTiles archives. Each is many gigabytes, so only a byte range of one is ever sent. */
export const ARCHIVES: readonly string[] = [
  // `apps/web/src/map/basemap.ts` §`PUBLISHED_BASEMAP_URL`, since before v0.9.0.
  'basemap-us-oyl-20261031.pmtiles',
  // `apps/web/src/terrain/config.ts` §`PUBLISHED_TERRAIN_URL`, since before v0.9.0.
  'terrain-us-mapterhorn-20260911.pmtiles',
];

/**
 * The routing graph's releases (`apps/web/src/routing/browser-graph.ts`
 * §`PUBLISHED_ROUTING_GRAPH_URL`, since v0.10.0): a directory of small files
 * the route planner fetches whole.
 */
export const ROUTING_RELEASES: readonly string[] = ['routing/oyl-bicycle-8ccb914d362b'];

/**
 * The files of a release (`apps/web/tools/valhalla/release-objects.ts`). The
 * app reads the first two and the tiles. `graph.tar` and `NOTICE.txt` are the
 * offer the ODbL asks for, of the whole database and of its licence
 * (`docs/odbl.md`), so they stay reachable too.
 */
const RELEASE_FILES: readonly string[] = [
  'manifest.json',
  'config.json',
  'NOTICE.txt',
  'graph.tar',
];

/** A graph tile's path in a release, in the manifest's own form: `tiles/2/000/739/137.gph`. */
const GRAPH_TILE = /^tiles\/[012]\/(?:\d{3}\/){1,3}\d{3}\.gph$/;

/** An object the host answers for, and whether it may be sent whole. */
export interface ServedObject {
  readonly key: string;
  /** `false` for an archive: a request for one must name a byte range. */
  readonly whole: boolean;
}

/**
 * The object a URL's path names, or `undefined` for every path the host does
 * not answer. The path is compared as it was sent, so an encoded or a doubled
 * slash is simply not a name in the list.
 */
export function servedObject(pathname: string): ServedObject | undefined {
  const key = pathname.slice(1);
  if (ARCHIVES.includes(key)) return { key, whole: false };
  for (const release of ROUTING_RELEASES) {
    if (!key.startsWith(`${release}/`)) continue;
    const file = key.slice(release.length + 1);
    if (RELEASE_FILES.includes(file) || GRAPH_TILE.test(file)) return { key, whole: true };
  }
  return undefined;
}
