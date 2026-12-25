// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Works out a built-in route's light, and writes the files a ride reads** —
 * #4641, epic #4637. Run by hand, from the repository's root:
 *
 *     pnpm --filter @onyourleft/web run light:bake -- central-park
 *     pnpm --filter @onyourleft/web run light:bake -- central-park --metres 600
 *     pnpm --filter @onyourleft/web run light:bake -- central-park --check
 *     pnpm --filter @onyourleft/web run light:bake -- central-park --stands
 *
 * The route is any file's name under `src/game/presets/data/`. It reads the
 * route's map data from the published archive as a ride does, rides it to
 * gather what the app draws (`scene.ts`), has Blender work out the light
 * (`bake.ts`, `blender/bake_light.py`) TWICE, with the trees in leaf and with
 * them bare (#4846), and writes the files (`pack.ts`):
 *
 * - `public/light/<route>/`, one file a block of either set, and `LICENCE.txt`;
 * - `src/game/light-data/<route>.leaf.json` and `<route>.bare.json`, the
 *   indexes the app finds each set by.
 *
 * Both sets, on every run, from the one scene: so the two can never be of
 * different plantings or buildings.
 *
 * ⚠️ **Git ignores both places.** They are worked out from OpenStreetMap's
 * data. ADR 0118 lets a route's be committed under the ODbL, once its planting
 * is settled; the first to be committed takes the two lines out of
 * `.gitignore`. `check:repo` refuses them while they are there (`ASSET001`),
 * and a build made then ships them: move them away before either.
 *
 * **Run it again whenever what is planted or built changes**, the published
 * map's buildings among it. A ride notices most of that and draws the device's
 * light there instead (`light-witness.ts`, `stored-light.ts` §`StoredPlan`):
 * any mapped building near enough to shade the ground that is drawn, and the
 * plants and the houses the app places within 40 m of the rider. ⚠️ Not all:
 * a plant or such a house further off than that keeps its old shade until the
 * rider comes near, one plant of four may differ, and a building's change of
 * less than half a metre may read as none. So a stale set is to be found
 * before it is ridden: `shipped.ts` says how, on every test run and, with
 * `--stands`, against the map itself.
 *
 * `--metres` stops the ride there: a look at the first of a route in a tenth
 * of the time. `--check` writes nothing, and exits 1 if what it made is not
 * what is on disk. `--stands` neither writes nor needs Blender: it exits 1 if
 * what stands beside the route now is not what the files on disk were made
 * for. `--threads` is how many cores Blender may have (4). The Blender version
 * is the asset pipeline's pinned one, and any other is refused; `BLENDER`
 * names another place it is installed.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

import { LIGHT_FILE_VERSION, LIGHT_TREES, type LightTrees } from '../../src/game/light-file';
import { lightIndexOf } from '../../src/game/light-index';
import { ODBL_LICENCE_URL, ODBL_NOTICE, PUBLISHED_BASEMAP_URL } from '../../src/map/basemap';
import { archiveSource, corridorArchiveFrom } from '../../src/world-data/corridor-source';

import { bakeLight, blenderVersion } from './bake';
import { lightBlocks, lightSquares, type LightBlockFile } from './pack';
import { corridorOf, lightScene, routeOf, type LightScene } from './scene';
import {
  blockPath,
  blocksPath,
  indexPath,
  INDEXES,
  licenceText,
  madeFromNow,
  squaresApart,
  WEB,
  type MadeFrom,
} from './shipped';

const USAGE =
  'light:bake -- <route> [--metres <n>] [--threads <n>] [--check | --stands]   (a file under src/game/presets/data/)';

/** What was asked for, or `undefined` for a command this cannot read. */
export function lightAsked(args: readonly string[]):
  | {
      readonly route: string;
      readonly metres: number | undefined;
      readonly threads: number;
      readonly check: boolean;
      readonly stands: boolean;
    }
  | undefined {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        metres: { type: 'string' },
        threads: { type: 'string', default: '4' },
        check: { type: 'boolean', default: false },
        stands: { type: 'boolean', default: false },
      },
    });
    const [route, ...more] = positionals;
    const metres = values.metres === undefined ? undefined : Number(values.metres);
    const threads = Number(values.threads);
    if (route === undefined || !/^[a-z0-9][a-z0-9-]*$/.test(route) || more.length > 0) {
      return undefined;
    }
    if (metres !== undefined && !(metres > 0)) return undefined;
    if (!Number.isInteger(threads) || threads < 1) return undefined;
    if (values.check && values.stands) return undefined;
    return { route, metres, threads, check: values.check, stands: values.stands };
  } catch {
    return undefined;
  }
}

/** A block's entry in an index. */
const entryOf = (file: LightBlockFile) => ({
  bx: file.bx,
  bz: file.bz,
  bytes: file.bytes.length,
  digest: file.sha256.slice(0, 12),
});

/** The index of one set of a route's files, as text. */
export function indexText(
  scene: Pick<LightScene, 'route' | 'sun' | 'archiveIdentity'>,
  trees: LightTrees,
  files: readonly LightBlockFile[],
  tool: string,
  from: MadeFrom,
): string {
  const { x, y, z } = scene.sun;
  const said = {
    version: LIGHT_FILE_VERSION,
    route: scene.route,
    trees,
    licence: 'ODbL-1.0',
    licenceUrl: ODBL_LICENCE_URL,
    notice: ODBL_NOTICE,
    from,
    archiveIdentity: scene.archiveIdentity,
    tool,
    sun: [x, y, z],
    blocks: files.map(entryOf).map(({ bx, bz, bytes, digest }) => [bx, bz, bytes, digest]),
  };
  return `${JSON.stringify(said, null, 1)}\n`;
}

/** Holds what is on disk to `scene`: whether every set there is still the light of what stands. */
async function stands(scene: LightScene): Promise<boolean> {
  let [found, whole] = [0, true];
  for (const trees of LIGHT_TREES) {
    const path = join(WEB, indexPath(scene.route, trees));
    if (!existsSync(path)) continue;
    const index = lightIndexOf(JSON.parse(readFileSync(path, 'utf8')));
    if (index === undefined) throw new Error(`light: ${path} is not an index`);
    const apart = await squaresApart(scene, index);
    found += 1;
    whole &&= apart === 0;
    console.log(
      `${scene.route}, trees ${trees}: ${String(apart)} squares with something else in them`,
    );
  }
  if (found === 0) console.error(`light: ${scene.route} has no stored light here`);
  return found > 0 && whole;
}

export async function main(args: readonly string[]): Promise<number> {
  const asked = lightAsked(args);
  if (asked === undefined) {
    console.error(USAGE);
    return 2;
  }
  const { route } = asked;
  const tool = asked.stands ? '' : blenderVersion();
  const started = performance.now();
  const took = (): string => `${((performance.now() - started) / 1000).toFixed(0)} s`;
  const profile = routeOf(route);
  const archive = corridorArchiveFrom(archiveSource(PUBLISHED_BASEMAP_URL));
  const { corridor, identity } = await corridorOf(route, profile, archive);
  const scene = await lightScene(route, profile, corridor, identity, asked.metres);
  const shed = scene.crowns.filter(({ bare }) => bare < 1).length;
  console.log(
    `${route}: ${String(scene.crowns.length)} plants, ${String(shed)} of them bare in winter, ` +
      `${String(scene.boxes.length)} models and ${String(scene.prisms.length)} mapped buildings, ` +
      `gathered by ${took()}`,
  );
  if (asked.stands) return (await stands(scene)) ? 0 : 1;
  const metres = Math.min(asked.metres ?? profile.totalDistance, profile.totalDistance);
  const from = madeFromNow(route);
  // By path, so that a block with nothing in it that sheds is one file for both sets.
  const written = new Map<string, Uint8Array | string>([
    [`${blocksPath(route)}/LICENCE.txt`, licenceText()],
  ]);
  const work = mkdtempSync(join(tmpdir(), 'oyl-light-'));
  try {
    for (const trees of LIGHT_TREES) {
      const baked = bakeLight(scene, trees, join(work, trees), asked.threads);
      const files = lightBlocks(lightSquares(scene, baked));
      written.set(indexPath(route, trees), indexText(scene, trees, files, tool, from));
      for (const file of files) written.set(blockPath(route, entryOf(file)), file.bytes);
      const bytes = files.reduce((sum, file) => sum + file.bytes.length, 0);
      console.log(
        `${tool}; trees ${trees}: ${String(files.length)} files, ${String(bytes)} bytes for ` +
          `${metres.toFixed(0)} m (${((bytes / metres) * 1000).toFixed(0)} a kilometre), by ${took()}`,
      );
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  if (asked.check) {
    const differ = [...written].filter(([path, content]) => {
      const at = join(WEB, path);
      return !existsSync(at) || !readFileSync(at).equals(Buffer.from(content));
    });
    for (const [path] of differ) console.error(`differs: ${path}`);
    return differ.length === 0 ? 0 : 1;
  }
  rmSync(join(WEB, blocksPath(route)), { recursive: true, force: true });
  mkdirSync(join(WEB, blocksPath(route)), { recursive: true });
  mkdirSync(join(WEB, INDEXES), { recursive: true });
  for (const [path, content] of written) writeFileSync(join(WEB, path), content);
  return 0;
}
